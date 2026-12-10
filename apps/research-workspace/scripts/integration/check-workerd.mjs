// Isolated source verification; does not contact the deployed research service.
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { projectPath, tempDirectory, compatibilityDate, waitUntil } from './helpers.mjs';
import { build } from 'esbuild';
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from 'miniflare';
import { personalWorkspaceId, campaignName } from '../../backend/auth.js';
import { createDefaultGoalContract } from '../../src/goal-catalog.js';

const directory = await tempDirectory('autoresearch-workerd-');
const bundle = await build({ entryPoints: [projectPath('backend/worker.js')], bundle: true, write: false, format: 'esm', platform: 'browser', external: ['cloudflare:workers'], target: 'es2022' });
const token = crypto.randomUUID() + crypto.randomUUID();
const actor='isolated-workerd-user',workspaceId=await personalWorkspaceId(actor);
const options = { ...convertV4MiniflareOptions({
  name: 'autoresearch-isolated-test', modules: true, script: bundle.outputFiles[0].text,
  compatibilityDate, cf: false,
  bindings: { RESEARCH_SERVICE_TOKEN: token },
  durableObjects: { WORKSPACES: {className:'WorkspaceDO',useSQLite:true}, CAMPAIGNS: { className: 'CampaignDO', useSQLite: true }, TRIALS: { className: 'TrialDO', useSQLite: true } },
  resourcePersistencePath: directory, log: new Log(LogLevel.ERROR),
  outboundService: () => new Response('External requests disabled for isolated test.', { status: 503 }),
}), enableDevRegistry: false };
let mf;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function api(path, body, headers = {}) {
  const response = await mf.dispatchFetch(`http://localhost${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}`, 'X-Research-Actor':actor, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
function contract() {
  const c = createDefaultGoalContract({ name:'Workerd synthetic verification', description:'Verify real SQLite, alarms, hibernating connections and durable state.' });
  c.stop = { ...c.stop, maxIterations: 2, budgetUsd: 4 };
  c.swarm = { mode:'parallel', agents:2, maxInFlight:2, strategy:'hill-climb' };
  return c;
}
async function stream(cursor) {
  const response = await mf.dispatchFetch(`http://localhost/api/campaigns/real/stream${cursor === undefined ? '' : `?cursor=${cursor}`}`, { headers: { authorization:`Bearer ${token}`, 'X-Research-Actor':actor, upgrade:'websocket' } });
  assert.equal(response.status, 101);
  const socket = response.webSocket;
  const messages = [];
  socket.addEventListener('message', event => messages.push(JSON.parse(event.data)));
  socket.accept();
  return { socket, messages };
}
try {
  mf = new Miniflare(options);
  assert.equal((await api('/health', undefined, { authorization:'' })).status, 200);
  assert.equal((await api('/api/runtime', undefined, { authorization:'Bearer invalid' })).status, 401);
  assert.ok((await api('/api/runtime')).body.runtime.classes.includes('WorkspaceDO'));
  assert.equal((await api('/api/campaigns/real', { campaign:contract() })).status, 201);
  const live = await stream();
  await waitUntil(() => live.messages[0]?.type === 'snapshot', 'Initial snapshot did not arrive.');
  assert.equal(live.messages[0].type, 'snapshot');
  const started = await api('/api/campaigns/real/commands', { action:'start', idempotencyKey:'start-once' });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.state.trials.length, 2);
  await mf.unsafeEvictDurableObject('autoresearch-isolated-test', 'CampaignDO', { name:campaignName('real',workspaceId), webSockets:'hibernate' });
  const deadline = Date.now() + 45000;
  let finished;
  do {
    await sleep(500);
    finished = await api('/api/campaigns/real');
    if (finished.body.state.trials.every(t => t.phase === 'completed')) break;
  } while (Date.now() < deadline);
  assert.ok(finished.body.state.trials.every(t => t.phase === 'completed'), JSON.stringify(finished.body.state.trials.map(t => ({ phase:t.phase, percent:t.percent }))));
  assert.equal(finished.body.state.campaigns[0].reservedUsd, 0);
  assert.equal(finished.body.state.campaigns[0].execution.enabled, false);
  assert.ok(finished.body.state.campaigns[0].spent > 0 && finished.body.state.campaigns[0].spent <= 1.56);
  await waitUntil(() => live.messages.some(message => message.patch?.trials?.some(trial => trial.phase === 'completed')), 'Completed trial event did not arrive.');
  const events = live.messages.filter(message => message.type === 'event');
  assert.ok(events.length >= 4, 'hibernating socket receives subsequent committed phase events');
  assert.ok(events.every((event,index) => index === 0 || event.cursor > events[index-1].cursor));
  const replay = await stream(finished.body.cursor - 1);
  await waitUntil(() => replay.messages.some(message => message.type === 'ready'), 'Replay did not reach ready.');
  assert.deepEqual(replay.messages.map(message => message.type), ['resume','event','ready']);
  replay.socket.close(); live.socket.close();
  const repeated = await api('/api/campaigns/real/commands', { action:'start', idempotencyKey:'start-once' });
  assert.equal(repeated.body.command.replayed, true);
  assert.equal(repeated.body.state.trials.length, 2);
  // Miniflare v5 lists persisted instances by exported class, not binding name.
  const trialObjects = await mf.listDurableObjectIds('TrialDO', 'autoresearch-isolated-test');
  assert.equal(trialObjects.length, 2);
  const beforeRestart = { cursor:finished.body.cursor, spent:finished.body.state.campaigns[0].spent };
  await mf.dispose();
  mf = new Miniflare(options);
  const restored = await api('/api/campaigns/real');
  assert.equal(restored.body.cursor, beforeRestart.cursor);
  assert.equal(restored.body.state.campaigns[0].spent, beforeRestart.spent);
  assert.equal(restored.body.state.trials.length, 2);
  assert.equal((await api('/api/campaigns/cancel', { campaign:contract() })).status, 201);
  await api('/api/campaigns/cancel/commands', { action:'start', idempotencyKey:'start-cancel' });
  await api('/api/campaigns/cancel/commands', { action:'stop', idempotencyKey:'stop-cancel' });
  await sleep(300);
  const cancelled = await api('/api/campaigns/cancel');
  assert.ok(cancelled.body.state.trials.every(t => t.phase === 'cancelled'));
  assert.equal(cancelled.body.state.campaigns[0].spent, 0);
  assert.equal(cancelled.body.state.campaigns[0].reservedUsd, 0);
  console.log(JSON.stringify({ ok:true, runtime:'workerd via installed Miniflare', checks:['timingSafeEqual auth','SQLite transactions','real alarms across 2 TrialDOs','hibernation + live event order','cursor replay','command idempotency','process restart persistence','cancellation'], eventFrames:events.length, trialObjects:trialObjects.length, externalRequests:'disabled',compatibilityDate }));
} finally { try { await mf?.dispose(); } finally { await rm(directory, { recursive: true, force: true }); } }
