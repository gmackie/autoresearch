// Protocol and proxy contract tests. The API fixture is not an execution runner.
// Actual trial persistence/execution is covered by the workerd integration suite.
import assert from 'node:assert/strict';
import { handleMcp, taskForTrial } from '../worker/mcp.js';
import { createHandler } from '../worker/index.js';
import { MCP_VERSION, RESEARCH_TOOLS } from '../worker/mcp-catalog.js';

const tests = [];
const test = (name, run) => tests.push({ name, run });
const origin = 'https://research.test';
const tasksExtension = { extensions: { 'io.modelcontextprotocol/tasks': {} } };
const metadata = (capabilities = {}) => ({
  'io.modelcontextprotocol/protocolVersion': MCP_VERSION,
  'io.modelcontextprotocol/clientInfo': { name: 'research-protocol-tests', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': capabilities,
});
let nextId = 1;
function message(method, params = {}, capabilities = {}) { return { jsonrpc: '2.0', id: nextId++, method, params: { _meta: metadata(capabilities), ...params } }; }
function request(body, extraHeaders = {}) {
  const name = body.method.startsWith('tasks/') ? body.params?.taskId : body.method === 'tools/call' ? body.params?.name : undefined;
  return new Request(`${origin}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', 'mcp-protocol-version': MCP_VERSION, 'mcp-method': body.method, ...(name ? { 'mcp-name': name } : {}), ...extraHeaders }, body: JSON.stringify(body) });
}
function fixtureApi() {
  const calls = [], commands = new Map(), trials = new Map();
  const state = { campaigns: [{ id: 'experiment', name: 'Protocol fixture', runner: { kind: 'benchmark' } }], trials: [], reviews: {} };
  const api = async (path, body) => {
    calls.push({ path, body });
    if (path === '/workspace') return { ok: true, workspace: { id: 'workspace', role: 'owner' }, state };
    if (path === '/runtime') return { ok: true, runner: 'mixed', workspace: true };
    if (path.startsWith('/repository/')) return { ok: true, admissionOnly: path.endsWith('/actions'), run: { id: 'repo-run', status: 'prepared' }, path, body };
    if (path === '/paradigms') return { ok:true, search:{methods:[{id:'greedy'},{id:'best-of-n'}]}, repositoryPlans:{status:'runner-required',supportsExecution:false}, recipes:[{id:'frontend-performance',kind:'frontend'}] };
    if (path === '/workspace/audit') return { ok: true, events: [{ id: 'audit-1' }] };
    if (path === '/workspace/commands') return { ok: true, command: body };
    if (path === '/campaigns/experiment' && body === undefined) return { ok: true, state };
    if (path === '/campaigns/experiment' && body) return { ok: true, created: true, state };
    if (path === '/campaigns/experiment/contract') return { ok: true, contract: { digest: 'fixture-contract' } };
    if (path === '/campaigns/experiment/links') return { ok: true, campaignId: 'experiment', systemLinks: { kanbanger: { workspaceId: 'workspace', projectId: 'project' }, source: { repositoryId: 'repo', revision: 'a'.repeat(40) } }, referenceVerification: 'unverified', deploymentObservation: null };
    const trial = /^\/campaigns\/experiment\/trials\/([A-Za-z0-9_-]+)$/.exec(path);
    if (trial) { if (!trials.has(trial[1])) throw Object.assign(new Error('Trial not found.'), { status: 404 }); return { ok: true, trial: trials.get(trial[1]) }; }
    if (path === '/campaigns/experiment/commands') {
      if (body.action === 'step') {
        if (!commands.has(body.idempotencyKey)) {
          const id = `trial-${commands.size + 1}`;
          trials.set(id, { id, campaign: 'experiment', phase: 'proposing', startedAt: 1000, requestId: `command:${body.idempotencyKey}` });
          commands.set(body.idempotencyKey, id);
        }
        state.trials = [...trials.values()];
        return { ok: true, command: { trialId: commands.get(body.idempotencyKey) }, state };
      }
      if (body.action === 'cancel-trial') { const current = trials.get(body.trialId); if (current?.phase !== 'completed') Object.assign(current, { phase: 'cancelled', finishedAt: 2000 }); }
      return { ok: true, command: body, state };
    }
    throw Object.assign(new Error('Resource not found.'), { status: 404 });
  };
  return { api, calls, trials, commands, state };
}
async function rpc(body, fixture, headers = {}, openStream = async () => { throw new Error('No stream requested.'); }) {
  return (await handleMcp(body, request(body, headers), { api: fixture.api, openStream })).json();
}

test('modern discovery and tool schemas describe executable capabilities', async () => {
  const fixture = fixtureApi();
  const discovery = await rpc(message('server/discover'), fixture);
  assert.equal(discovery.result.resultType, 'complete');
  assert.ok(discovery.result.supportedVersions.includes(MCP_VERSION));
  assert.deepEqual(discovery.result.capabilities.extensions['io.modelcontextprotocol/tasks'], {});
  assert.equal(discovery.result._meta?.['io.modelcontextprotocol/serverInfo']?.name, 'autoresearch');
  const listed = await rpc(message('tools/list'), fixture);
  assert.equal(listed.result.tools.length, RESEARCH_TOOLS.length);
  assert.ok(listed.result.tools.every(tool => tool.inputSchema.additionalProperties === false));
  assert.equal(listed.result.tools.find(tool => tool.name === 'research_run_trial').annotations.readOnlyHint, false);
  assert.equal(fixture.calls.length, 0);
});

test('tools reject invalid arguments before any mutation', async () => {
  const fixture = fixtureApi();
  const invalid = await rpc(message('tools/call', { name: 'research_run_trial', arguments: { campaignId: '../escape', idempotencyKey: 'key' } }), fixture);
  assert.equal(invalid.error.code, -32602);
  const missing = await rpc(message('tools/call', { name: 'research_run_trial', arguments: { campaignId: 'experiment' } }), fixture);
  assert.equal(missing.error.code, -32602);
  const unknown = await rpc(message('tools/call', { name: 'research_workspace', arguments: { actor: 'forged' } }), fixture);
  assert.equal(unknown.error.code, -32602);
  assert.equal(fixture.calls.length, 0);
});

test('repository paradigm discovery is read-only and exposes evaluator readiness',async()=>{
 const fixture=fixtureApi();
 const read=await rpc(message('tools/call',{name:'research_get_paradigms',arguments:{}}),fixture);
 assert.equal(read.result.structuredContent.repositoryPlans.supportsExecution,false);
 assert.equal(read.result.structuredContent.recipes[0].kind,'frontend');
 assert.deepEqual(fixture.calls,[{path:'/paradigms',body:undefined}]);
 const forged=await rpc(message('tools/call',{name:'research_get_paradigms',arguments:{actor:'another-user'}}),fixture);
 assert.equal(forged.error.code,-32602);assert.equal(fixture.calls.length,1);
});

test('repository tools dispatch explicit preparation, source verification and durable reads', async () => {
  const fixture = fixtureApi();
  const cases = [
    ['research_repository_capabilities', {}, '/repository/capabilities'],
    ['research_repository_example', {}, '/repository/example'],
    ['research_repository_source_snapshot', { input: { acquisition: {}, rawCommit: {}, files: [] } }, '/repository/source-acquisition'],
    ['research_repository_list', {}, '/repository/runs'],
    ['research_repository_create', { name: 'Protocol fixture', input: { definition: {}, source: {} }, idempotencyKey: 'prepare-once' }, '/repository/runs'],
    ['research_repository_get', { runId: 'repo-run' }, '/repository/runs/repo-run'],
    ['research_repository_evidence', { runId: 'repo-run', candidateId: 'candidate-1' }, '/repository/runs/repo-run/trials/candidate-1'],
    ['research_repository_events', { runId: 'repo-run', cursor: 256 }, '/repository/runs/repo-run/events?cursor=256'],
  ];
  for (const [name, args, path] of cases) {
    const response = await rpc(message('tools/call', { name, arguments: args }), fixture);
    assert.equal(response.result.isError, false); assert.equal(fixture.calls.at(-1).path, path);
  }
  assert.deepEqual(fixture.calls[2].body, cases[2][1].input);
  assert.deepEqual(fixture.calls[4].body, cases[4][1]);
  assert.equal(fixture.calls.filter(call => call.path.endsWith('/actions')).length, 0);
});

test('repository actions return admission and require exact candidate identities', async () => {
  const fixture = fixtureApi();
  for (const action of ['baseline', 'start', 'pause', 'stop', 'validate', 'approve', 'handoff']) {
    const args = { runId: 'repo-run', action, idempotencyKey: `intent-${action}`, ...(['validate', 'approve', 'handoff'].includes(action) ? { candidateId: 'candidate-1' } : {}) };
    const response = await rpc(message('tools/call', { name: 'research_repository_action', arguments: args }, tasksExtension), fixture);
    assert.equal(response.result.resultType, 'complete'); assert.equal(response.result.structuredContent.admissionOnly, true);
    assert.equal(response.result.taskId, undefined); assert.equal(fixture.calls.at(-1).body.action, action);
    assert.equal(fixture.calls.at(-1).body.idempotencyKey, args.idempotencyKey);
  }
  const count = fixture.calls.length;
  for (const args of [
    { runId: 'repo-run', action: 'validate', idempotencyKey: 'missing-candidate' },
    { runId: '../escape', action: 'start', idempotencyKey: 'bad-path' },
    { runId: 'repo-run', action: 'start', actor: 'forged', idempotencyKey: 'bad-actor' },
  ]) assert.equal((await rpc(message('tools/call', { name: 'research_repository_action', arguments: args }), fixture)).error.code, -32602);
  assert.equal((await rpc(message('tools/call', { name: 'research_repository_events', arguments: { runId: 'repo-run', cursor: -1 } }), fixture)).error.code, -32602);
  assert.equal(fixture.calls.length, count);
});

test('repository resources use authorized scoped paths and reject traversal', async () => {
  const fixture = fixtureApi();
  for (const [uri, path] of [
    ['research://repositories', '/repository/runs'],
    ['research://repository/repo-run', '/repository/runs/repo-run'],
    ['research://repository-trial/repo-run/candidate-1', '/repository/runs/repo-run/trials/candidate-1'],
  ]) {
    const response = await rpc(message('resources/read', { uri }), fixture);
    assert.equal(JSON.parse(response.result.contents[0].text).path, path);
  }
  const count = fixture.calls.length;
  const rejected = await rpc(message('resources/read', { uri: 'research://repository-trial/repo-run/../private' }), fixture);
  assert.equal(rejected.error.code, -32602); assert.equal(fixture.calls.length, count);
});

test('tool reads and resources use the same authoritative API', async () => {
  const fixture = fixtureApi();
  const tool = await rpc(message('tools/call', { name: 'research_get_contract', arguments: { campaignId: 'experiment' } }), fixture);
  assert.equal(tool.result.structuredContent.contract.digest, 'fixture-contract');
  const resource = await rpc(message('resources/read', { uri: 'research://contract/experiment' }), fixture);
  assert.deepEqual(JSON.parse(resource.result.contents[0].text), tool.result.structuredContent);
  const list = await rpc(message('resources/list'), fixture);
  assert.deepEqual(list.result.resources.map(row => row.uri), ['research://workspace', 'research://repositories', 'research://campaign/experiment']);
  const rejected = await rpc(message('resources/read', { uri: 'https://untrusted.test/private' }), fixture);
  assert.equal(rejected.error.code, -32602);
});

test('linked context uses authorized read paths and Runway remains distinct from legacy Flightdeck', async () => {
  const fixture = fixtureApi();
  const tool = await rpc(message('tools/call', { name: 'research_get_system_links', arguments: { campaignId: 'experiment' } }), fixture);
  assert.equal(tool.result.structuredContent.referenceVerification, 'unverified');
  assert.equal(tool.result.structuredContent.deploymentObservation, null);
  const resource = await rpc(message('resources/read', { uri: 'research://links/experiment' }), fixture);
  assert.deepEqual(JSON.parse(resource.result.contents[0].text), tool.result.structuredContent);
  const created = await rpc(message('tools/call', { name: 'research_request_handoff', arguments: { campaignId: 'experiment', trialId: 'candidate', target: 'runway', idempotencyKey: 'runway-request' } }), fixture);
  assert.equal(created.result.structuredContent.command.record.target, 'runway');
  const legacy = await rpc(message('tools/call', { name: 'research_request_handoff', arguments: { campaignId: 'experiment', trialId: 'candidate', target: 'flightdeck', idempotencyKey: 'legacy-request' } }), fixture);
  assert.equal(legacy.result.structuredContent.command.record.target, 'flightdeck');
  const forged = await rpc(message('tools/call', { name: 'research_get_system_links', arguments: { campaignId: 'experiment', actor: 'someone-else' } }), fixture);
  assert.equal(forged.error.code, -32602);
});

test('non-task clients get a receipt and stable retry identity', async () => {
  const fixture = fixtureApi(), params = { name: 'research_run_trial', arguments: { campaignId: 'experiment', idempotencyKey: 'persisted-intent' } };
  const first = await rpc(message('tools/call', params), fixture);
  const repeated = await rpc(message('tools/call', params), fixture);
  assert.equal(first.result.resultType, 'complete');
  assert.equal(first.result.structuredContent.taskId, repeated.result.structuredContent.taskId);
  assert.equal(fixture.commands.size, 1);
  assert.ok(fixture.calls.filter(call => call.body?.action === 'step').every(call => call.body.idempotencyKey === 'persisted-intent'));
});

test('task handles exist before response and capability is required on every request', async () => {
  const fixture = fixtureApi();
  const created = await rpc(message('tools/call', { name: 'research_run_trial', arguments: { campaignId: 'experiment', idempotencyKey: 'task-intent' } }, tasksExtension), fixture);
  assert.equal(created.result.resultType, 'task');
  assert.equal(created.result.status, 'working');
  assert.ok(fixture.calls.some(call => call.path === '/campaigns/experiment/trials/trial-1'));
  const id = created.result.taskId;
  assert.equal((await rpc(message('tasks/get', { taskId: id }), fixture)).error.code, -32021);
  assert.equal((await rpc(message('tasks/cancel', { taskId: id }), fixture)).error.code, -32021);
  const current = await rpc(message('tasks/get', { taskId: id }, tasksExtension), fixture);
  assert.equal(current.result.taskId, id);
  assert.equal(current.result.resultType, 'complete');
  const complete = { ...fixture.trials.get('trial-1'), phase: 'completed', finishedAt: 3000, metrics: { task_quality: 90 } }; fixture.trials.set('trial-1', complete);
  const finished = await rpc(message('tasks/get', { taskId: id }, tasksExtension), fixture);
  assert.equal(finished.result.status, 'completed');
  assert.equal(finished.result.result.structuredContent.trial.metrics.task_quality, 90);
});

test('task cancellation targets one trial and reuses a deterministic key', async () => {
  const fixture = fixtureApi();
  const created = await rpc(message('tools/call', { name: 'research_run_trial', arguments: { campaignId: 'experiment', idempotencyKey: 'cancel-intent' } }, tasksExtension), fixture);
  const taskId = created.result.taskId;
  const cancelled = await rpc(message('tasks/cancel', { taskId }, tasksExtension), fixture);
  assert.equal(cancelled.result.resultType, 'complete');
  await rpc(message('tasks/cancel', { taskId }, tasksExtension), fixture);
  const commands = fixture.calls.filter(call => call.body?.action === 'cancel-trial');
  assert.equal(commands.length, 2);
  assert.equal(commands[0].body.trialId, 'trial-1');
  assert.equal(commands[0].body.idempotencyKey, commands[1].body.idempotencyKey);
  assert.ok(!fixture.calls.some(call => call.body?.action === 'stop'));
  const final = await rpc(message('tasks/get', { taskId }, tasksExtension), fixture);
  assert.equal(final.result.status, 'cancelled');
  assert.equal(final.result.result, undefined);
});

test('task updates are empty acknowledgements and nonexistent tasks are invalid params', async () => {
  const fixture = fixtureApi();
  const created = await rpc(message('tools/call', { name: 'research_run_trial', arguments: { campaignId: 'experiment', idempotencyKey: 'update-intent' } }, tasksExtension), fixture);
  const update = await rpc(message('tasks/update', { taskId: created.result.taskId, inputResponses: {} }, tasksExtension), fixture);
  assert.deepEqual(update.result, { resultType: 'complete' });
  assert.equal((await rpc(message('tasks/get', { taskId: 'trial.experiment.missing' }, tasksExtension), fixture)).error.code, -32602);
  assert.equal((await rpc(message('tasks/get', { taskId: 'invalid' }, tasksExtension), fixture)).error.code, -32602);
  assert.equal((await rpc(message('tasks/result', { taskId: created.result.taskId }, tasksExtension), fixture)).error.code, -32601);
});

test('version and routing mismatch errors are explicit', async () => {
  const fixture = fixtureApi();
  const body = message('tools/list');
  assert.equal((await rpc(body, fixture, { 'mcp-method': 'tools/call' })).error.code, -32020);
  assert.equal((await rpc(body, fixture, { 'mcp-protocol-version': '2025-11-25' })).error.code, -32020);
  const unsupported = message('tools/list'); unsupported.params._meta['io.modelcontextprotocol/protocolVersion'] = '1900-01-01';
  const result = await rpc(unsupported, fixture, { 'mcp-protocol-version': '1900-01-01' });
  assert.equal(result.error.code, -32022); assert.ok(result.error.data.supported.includes(MCP_VERSION)); assert.equal(result.error.data.requested, '1900-01-01');
});

test('task subscriptions reject missing capability through JSON-RPC', async () => {
  const fixture = fixtureApi();
  const response = await rpc(message('subscriptions/listen', { notifications: { taskIds: ['trial.experiment.trial-1'] } }), fixture);
  assert.equal(response.error.code, -32021);
});

test('SSE subscriptions authorize resources and emit actual task projections', async () => {
  const fixture = fixtureApi();
  fixture.trials.set('trial-1', { id: 'trial-1', campaign: 'experiment', phase: 'running', startedAt: 1000 });
  class Socket extends EventTarget { accept() { this.accepted = true; } close() { this.closed = true; this.dispatchEvent(new Event('close')); } }
  const socket = new Socket();
  const body = message('subscriptions/listen', { notifications: { resourceSubscriptions: ['research://workspace'], taskIds: ['trial.experiment.trial-1'] } }, tasksExtension);
  const response = await handleMcp(body, request(body), { api: fixture.api, openStream: async () => ({ webSocket: socket }) });
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  const reader = response.body.getReader();
  try {
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /notifications\/subscriptions\/acknowledged/);
    assert.ok(socket.accepted);
    fixture.trials.set('trial-1', { id: 'trial-1', campaign: 'experiment', phase: 'completed', startedAt: 1000, finishedAt: 2000 });
    socket.dispatchEvent(new Event('message'));
    let output = '';
    for (let i = 0; i < 3 && !output.includes('notifications/tasks'); i++) output += new TextDecoder().decode((await reader.read()).value);
    assert.match(output, /notifications\/resources\/updated/);
    assert.match(output, /notifications\/tasks/);
    assert.match(output, /"status":"completed"/);
  } finally { await reader.cancel(); }
  assert.ok(socket.closed);
});

test('subscription authorization fails before opening and revocation stops delivery', async () => {
  let opened = 0;
  const denied = { api: async () => { throw Object.assign(new Error('Workspace access denied.'), { status: 403 }); } };
  const subscription = message('subscriptions/listen', { notifications: { resourceSubscriptions: ['research://workspace'] } });
  const rejected = await rpc(subscription, denied, {}, async () => { opened++; return {}; });
  assert.ok(rejected.error); assert.equal(opened, 0);
  const fixture = fixtureApi(); let authorized = true;
  class Socket extends EventTarget { accept() {} close() { this.closed = true; this.dispatchEvent(new Event('close')); } }
  const socket = new Socket();
  const response = await handleMcp(subscription, request(subscription), { api: async (...args) => { if (!authorized) throw Object.assign(new Error('Access revoked.'), { status: 403 }); return fixture.api(...args); }, openStream: async () => ({ webSocket: socket }) });
  const reader = response.body.getReader();
  try {
    assert.match(new TextDecoder().decode((await reader.read()).value), /acknowledged/);
    authorized = false; socket.dispatchEvent(new Event('message'));
    const next = await reader.read(); assert.equal(next.done, true); assert.ok(socket.closed);
  } finally { await reader.cancel(); }
});

test('Site proxy injects verified identity and strips caller assertions', async () => {
  const handler = createHandler({}), env = { RESEARCH_BACKEND_ORIGIN: 'https://backend.test', RESEARCH_SERVICE_TOKEN: 'test-credential-not-a-real-secret-0000000' };
  const originalFetch = globalThis.fetch, forwarded = [];
  globalThis.fetch = async (url, init) => { forwarded.push({ url: String(url), ...init }); return Response.json({ ok: true, workspace: { id: 'shared-workspace' }, state: { campaigns: [] } }); };
  try {
    const body = message('tools/call', { name: 'research_workspace', arguments: {} });
    const authenticated = request(body, { 'oai-authenticated-user-id': 'verified-user', 'x-research-actor': 'forged-user', 'x-research-workspace': 'shared-workspace', authorization: 'Bearer caller-secret', cookie: 'caller-cookie', 'x-forwarded-for': 'forged' });
    const response = await handler.fetch(authenticated, env);
    assert.equal(response.status, 200);
    const sent = forwarded[0];
    assert.equal(sent.url, 'https://backend.test/api/workspace');
    assert.equal(sent.headers.get('x-research-actor'), 'verified-user');
    assert.equal(sent.headers.get('x-research-workspace'), 'shared-workspace');
    assert.equal(sent.headers.get('authorization'), `Bearer ${env.RESEARCH_SERVICE_TOKEN}`);
    assert.equal(sent.headers.get('cookie'), null); assert.equal(sent.headers.get('x-forwarded-for'), null); assert.equal(sent.headers.get('oai-authenticated-user-id'), null);
    assert.equal(sent.redirect, 'manual');
    assert.equal((await handler.fetch(request(body, { 'x-research-actor': 'forged' }), env)).status, 401);
    assert.equal((await handler.fetch(request(body, { 'oai-authenticated-user-id': 'verified-user', origin: 'https://attacker.test' }), env)).status, 403);
    assert.equal((await handler.fetch(request(body, { 'oai-authenticated-user-id': 'verified-user', 'x-research-workspace': '../escape' }), env)).status, 400);
    assert.equal(forwarded.length, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('tool-level authorization failure is not reported as successful execution', async () => {
  const fixture = { api: async () => { throw Object.assign(new Error('Actor cannot write this workspace.'), { status: 403 }); } };
  const response = await rpc(message('tools/call', { name: 'research_control_search', arguments: { campaignId: 'experiment', action: 'start', idempotencyKey: 'readonly' } }), fixture);
  assert.equal(response.result.resultType, 'complete'); assert.equal(response.result.isError, true);
  assert.match(response.result.structuredContent.error, /cannot write/);
});

test('repository MCP event cursors stay on the fixed authenticated upstream', async () => {
  const handler = createHandler({}), env = { RESEARCH_BACKEND_ORIGIN: 'https://backend.test', RESEARCH_SERVICE_TOKEN: 'test-credential-not-a-real-secret-0000000' };
  const originalFetch = globalThis.fetch, forwarded = [];
  globalThis.fetch = async (url, init) => { forwarded.push({ url: String(url), ...init }); return Response.json({ ok: true, events: [], cursor: 256, latest: 300, hasMore: true }); };
  try {
    const body = message('tools/call', { name: 'research_repository_events', arguments: { runId: 'repo-run', cursor: 256 } });
    const response = await handler.fetch(request(body, { 'oai-authenticated-user-id': 'verified-user' }), env);
    assert.equal(response.status, 200); assert.equal((await response.json()).result.structuredContent.hasMore, true);
    assert.equal(forwarded[0].url, 'https://backend.test/api/repository/runs/repo-run/events?cursor=256');
    assert.equal(forwarded[0].headers.get('x-research-actor'), 'verified-user'); assert.equal(forwarded[0].redirect, 'manual');
    const bad = message('tools/call', { name: 'research_repository_events', arguments: { runId: 'repo-run', cursor: '256&url=https://untrusted.test' } });
    assert.equal((await (await handler.fetch(request(bad, { 'oai-authenticated-user-id': 'verified-user' }), env)).json()).error.code, -32602);
    assert.equal(forwarded.length, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('terminal tool failures use completed task plus isError as allowed by the extension', async () => {
  const task = taskForTrial('experiment', { id: 'trial-failed', phase: 'failed', startedAt: 1000, finishedAt: 2000 });
  assert.equal(task.status, 'completed'); assert.equal(task.result.isError, true);
});

let failed = 0;
for (const { name, run } of tests) { try { await run(); console.log(`PASS ${name}`); } catch (error) { failed++; console.error(`FAIL ${name}: ${error.message}`); } }
if (failed) process.exitCode = 1;
console.log(`MCP protocol: ${tests.length - failed}/${tests.length} scenarios passed; API fixtures only, no execution claims.`);
