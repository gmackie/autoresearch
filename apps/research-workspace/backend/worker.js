import { DurableObject } from 'cloudflare:workers';
import { WorkspaceDO } from './workspace.js';
import { trustedIdentity, workspaceName, campaignName, trialName, internalRequest } from './auth.js';
export { WorkspaceDO };
export { DeliveryDO } from './delivery-do.js';
export { RepositoryCampaignDO, RepositoryTrialDO } from './repository-runtime.js';
import { repositoryCampaignName } from './repository-runtime.js';
import { repositoryRuntimeCapabilities, repositoryExampleInput, prepareRepositoryInput, repositoryEnvironment, REPOSITORY_RUNTIME_LIMITS } from './repository-inputs.js';
import { importSourceAcquisition } from '../src/source-acquisition.js';
import { createBenchmarkCampaignDefinition, evaluateBenchmarkCandidate, benchmarkCapabilities } from './scientific.js';
import { DELIVERY_TARGETS, deliveryConfiguration } from './delivery.js';
import { systemLinkCapabilities } from './system-links.js';
import {repositoryCapabilities,REPOSITORY_RECIPES,REPOSITORY_STACKS,REPOSITORY_KINDS} from '../src/repository-recipes.js';
import {SEARCH_METHODS,SEARCH_POLICY_SCHEMA} from '../src/search-policy.js';
import { normalizeSystemLinks, systemLinksDigestInput, hasSystemLinks } from '../src/system-links.js';
import { hashArtifact, verifyArtifact, SCIENTIFIC_SCHEMA } from '../src/scientific-contract.js';
import { resolveRunner, prepareRunnerAssignment, runBenchmarkTrial, submitRunner, pollRunner, cancelRunner, reconcileRunnerUsage } from './runner.js';
import {
  upgradeResearchState, createResearchCampaign, admitTrial, advanceTrialRecord,
  settleTrial, setCampaignExecution, applyContractChange, isMeasuredCampaign, reconcileTrialUsage, cancelResearchTrial, explainObjectiveComparison, finalizeSearchBoundary, ENGINE_VERSION,
} from '../src/research-engine.js';

// Workspace, search and per-trial coordination are durable. Runner mode is
// explicit: fixture simulation, owned measured benchmark, or authenticated service.
const BODY_LIMIT = 512 * 1024;
const CAMPAIGN_CAPACITY = 5000;
const MEASURED_CAPACITY = 128;
const capacityFor = campaign => isMeasuredCampaign(campaign) ? MEASURED_CAPACITY : CAMPAIGN_CAPACITY;
const EVENT_RETENTION = 1024;
const REPLAY_LIMIT = 256;
const OUTBOX_BATCH = 4;
const OUTBOX_LEASE_MS = 30000;
const WATCHDOG_MS = 15000;
const ACTIVE = new Set(['proposing', 'running', 'scoring']);
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const IDENTIFIER = /^[A-Za-z0-9_-]{1,80}$/;
const KEY = /^[A-Za-z0-9_.:-]{1,128}$/;
const encoder = new TextEncoder();
const RUNTIME = Object.freeze({
  schema: 'autoresearch.runtime.v1', coordination: 'cloudflare-durable-objects',
  engineVersion: ENGINE_VERSION,
  runner: 'mixed', mode: 'durable-workspace', realEvaluations: true, availableRunners: ['synthetic','benchmark'],
  classes: ['WorkspaceDO', 'CampaignDO', 'TrialDO', 'DeliveryDO'], maxCampaignTrials: CAMPAIGN_CAPACITY, maxMeasuredCampaignTrials: MEASURED_CAPACITY,
  maxRequestBytes: BODY_LIMIT, eventRetention: EVENT_RETENTION, replayLimit: REPLAY_LIMIT,
  workspace: true, durableReviews: true, tenantScoped: true,
  note: 'Durable workspace coordination with explicit synthetic and measured runner modes.',
});

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const result = body => ({ ok: true, mode: 'durable-workspace', runtime: RUNTIME, ...body });
function errorResponse(error) {
  // Do not serialize upstream bodies, credentials, storage internals or stacks.
  return json({ ok: false, mode: 'durable-workspace', error: error instanceof HttpError ? error.message : 'Runtime operation failed; retry with the same idempotency key.' }, error instanceof HttpError ? error.status : 500);
}

async function readJson(request, limit = BODY_LIMIT) {
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) fail(413, 'Request body exceeds the configured limit.');
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) fail(415, 'Use application/json.');
  if (!request.body) fail(400, 'A JSON object is required.');
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); fail(413, 'Request body exceeds the configured limit.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { fail(400, 'Invalid JSON.'); }
  if (!isObject(body)) fail(400, 'A JSON object is required.');
  validateTree(body);
  return body;
}

function validateTree(value, depth = 0) {
  if (depth > 16) fail(400, 'JSON nesting is too deep.');
  if (typeof value === 'number' && !Number.isFinite(value)) fail(400, 'Numbers must be finite.');
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) fail(400, 'Unsupported object key.');
    validateTree(child, depth + 1);
  }
}

async function authorized(request, secret) {
  if (typeof secret !== 'string' || secret.length < 32) fail(503, 'The service credential has not been configured.');
  const header = request.headers.get('authorization') || '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (supplied.length > 4096) return false;
  // Compare equal-length digests with Workers' timing-safe Web Crypto extension.
  // Input length/format is public, not secret content.
  const [actual, expected] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(supplied)),
    crypto.subtle.digest('SHA-256', encoder.encode(secret)),
  ]);
  return crypto.subtle.timingSafeEqual(actual, expected);
}

async function workspaceIdentity(request, env, required = 'viewer') {
  const identity = await trustedIdentity(request);
  if (identity.error) fail(identity.status, identity.error);
  if (!env.WORKSPACES) fail(503, 'Workspace storage is unavailable.');
  const stub = env.WORKSPACES.getByName(workspaceName(identity.workspaceId));
  const bootstrap = await stub.fetch(internalRequest('/bootstrap', identity));
  if (!bootstrap.ok) { const denied = await bootstrap.json(); fail(bootstrap.status, denied.error || 'Workspace access denied.'); }
  const response = await stub.fetch(internalRequest('/authorize', { actor: identity.actor, required }));
  if (!response.ok) { const denied = await response.json(); fail(response.status, denied.error || 'Workspace access denied.'); }
  return { ...identity, role: (await response.json()).role, stub };
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname === '/health' && request.method === 'GET') return json({ ok: true, service: 'autoresearch-lab-runtime', workspace: true, runners: ['synthetic','benchmark','service'] });
      if (!url.pathname.startsWith('/api/')) return json({ ok: false, error: 'Not found.' }, 404);
      if (!await authorized(request, env.RESEARCH_SERVICE_TOKEN)) return json({ ok: false, error: 'Unauthorized.' }, 401);
      const write = !['GET','HEAD'].includes(request.method);
      const identity = await workspaceIdentity(request, env, write ? 'editor' : 'viewer');
      if (url.pathname === '/api/runtime' && request.method === 'GET') {
        const service=typeof env.RESEARCH_RUNNER?.fetch==='function'&&typeof env.RESEARCH_RUNNER_TOKEN==='string'&&env.RESEARCH_RUNNER_TOKEN.length>=32;
        const proposer=typeof env.RESEARCH_PROPOSER?.fetch==='function'&&typeof env.RESEARCH_PROPOSER_TOKEN==='string'&&env.RESEARCH_PROPOSER_TOKEN.length>=32;
        const capabilities={runners:[{kind:'synthetic',configured:true},{kind:'benchmark',id:'owned-retrieval-v1',configured:true},{kind:'service',configured:service}],proposer:{configured:proposer,models:String(env.RESEARCH_PROPOSER_MODELS||'').split(',').map(x=>x.trim()).filter(Boolean)},delivery:Object.fromEntries(Object.keys(DELIVERY_TARGETS).map(target=>[target,deliveryConfiguration(target,env)])),systemLinks:systemLinkCapabilities(),datasets:{executable:true,customRunner:'benchmark',sealedSplits:true},search:{schema:SEARCH_POLICY_SCHEMA,methods:SEARCH_METHODS,executableRunners:['benchmark'],legacyDefaultsPreserved:true},repositoryPlans:repositoryCapabilities()};
        capabilities.repositoryExecution = repositoryRuntimeCapabilities(env);
        if (capabilities.repositoryExecution.configured) capabilities.runners.push({ kind: 'repository', id: 'workerd-module-v1', configured: true });
        return json(result({ workspaceId:identity.workspaceId,actor:identity.actor,role:identity.role,capabilities,runtime:{...RUNTIME,classes:capabilities.repositoryExecution.configured?[...RUNTIME.classes,'RepositoryCampaignDO','RepositoryTrialDO']:RUNTIME.classes,availableRunners:capabilities.runners.filter(r=>r.configured).map(r=>r.kind)} }));
      }
      if (url.pathname === '/api/benchmarks' && request.method === 'GET') return json(result({benchmarks:[await benchmarkCapabilities()]}));
      if (url.pathname === '/api/paradigms' && request.method === 'GET') return json(result({search:{schema:SEARCH_POLICY_SCHEMA,methods:SEARCH_METHODS},repositoryPlans:repositoryCapabilities(),recipes:REPOSITORY_RECIPES,repositoryKinds:REPOSITORY_KINDS,commandTemplates:REPOSITORY_STACKS}));
      if (url.pathname === '/api/repository/capabilities' && request.method === 'GET') return json(result({ capabilities: repositoryRuntimeCapabilities(env) }));
      if (url.pathname === '/api/repository/example' && request.method === 'GET') return json(result(await repositoryExampleInput()));
      if (url.pathname === '/api/repository/source-acquisition' && request.method === 'POST') {
        try { return json(result({ source: await importSourceAcquisition(await readJson(request, REPOSITORY_RUNTIME_LIMITS.requestBytes)), provenance: 'verified-imported-snapshot', providerAccessVerified: false })); }
        catch (error) { if (error instanceof HttpError) throw error; fail(error.status || 422, error.message || 'The complete Source snapshot could not be verified.'); }
      }
      if (url.pathname === '/api/repository/runs') {
        if (request.method === 'GET') { const response = await identity.stub.fetch(new Request('https://durable.internal/repository-runs', { headers: { 'x-research-actor': identity.actor } })); const value = await response.json(); return json({ ...value, capabilities: repositoryRuntimeCapabilities(env) }, response.status); }
        if (request.method === 'POST') {
          if (!env.REPOSITORY_CAMPAIGNS || !env.REPOSITORY_TRIALS) fail(503, 'Repository Durable Object bindings are unavailable.');
          const body = await readJson(request, REPOSITORY_RUNTIME_LIMITS.requestBytes);
          if (!KEY.test(body.idempotencyKey || '') || Object.keys(body).some(key => !['name','input','idempotencyKey'].includes(key))) fail(422, 'Use a stable command key, experiment name and input bundle.');
          if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 160) fail(422, 'Give the repository experiment a bounded name.');
          try { await prepareRepositoryInput(body.input, { environment: repositoryEnvironment(env) }); } catch (error) { fail(error.status || 422, error.message || 'Repository input verification failed.'); }
          const id = `repo-${(await hashArtifact({ actor: identity.actor, workspaceId: identity.workspaceId, key: body.idempotencyKey })).slice(7,31)}`;
          const reserve = await identity.stub.fetch(internalRequest('/reserve-repository', { id, actor: identity.actor })); if (!reserve.ok) return reserve;
          return env.REPOSITORY_CAMPAIGNS.getByName(repositoryCampaignName(identity.workspaceId,id)).fetch(internalRequest('/initialize', { ...body, id, workspaceId: identity.workspaceId, actor: identity.actor }));
        }
        fail(405, 'Method not allowed.');
      }
      const repositoryRoute = /^\/api\/repository\/runs\/([A-Za-z0-9_-]{1,80})(?:\/(actions|stream|events|trials)(?:\/([A-Za-z0-9_-]{1,80}))?)?$/.exec(url.pathname);
      if (repositoryRoute) {
        if (!env.REPOSITORY_CAMPAIGNS || !env.REPOSITORY_TRIALS) fail(503, 'Repository Durable Object bindings are unavailable.');
        const [, id, operation, candidateId] = repositoryRoute, stub = env.REPOSITORY_CAMPAIGNS.getByName(repositoryCampaignName(identity.workspaceId,id));
        if (candidateId && operation !== 'trials') fail(404, 'Not found.');
        if (request.method === 'GET' && operation !== 'actions') {
          const target = new URL(`https://durable.internal/${operation === 'trials' && candidateId ? `trials/${candidateId}` : operation || 'snapshot'}`); target.search = url.search;
          const headers = { 'x-research-actor': identity.actor }; if (operation === 'stream') headers.upgrade = request.headers.get('upgrade') || '';
          return stub.fetch(new Request(target,{headers}));
        }
        if (request.method === 'POST' && operation === 'actions') { const body = await readJson(request, 32 * 1024); return stub.fetch(internalRequest('/actions', { ...body, actor: identity.actor, workspaceId: identity.workspaceId, role: identity.role })); }
        fail(405, 'Method not allowed.');
      }
      const workspaceRoute = /^\/api\/workspace(?:\/(commands|stream|audit))?$/.exec(url.pathname);
      if (workspaceRoute) {
        const operation = workspaceRoute[1] || 'snapshot';
        const target = new URL(`https://durable.internal/${operation}`); target.search = url.search;
        const headers = new Headers({ 'x-research-actor': identity.actor });
        if (operation === 'commands' && request.method === 'POST') return identity.stub.fetch(internalRequest('/commands', await readJson(request,256*1024), {'x-research-actor':identity.actor}));
        if (request.method !== 'GET' || operation === 'commands') fail(405,'Method not allowed.');
        if (operation === 'stream') headers.set('upgrade',request.headers.get('upgrade')||'');
        return identity.stub.fetch(new Request(target,{headers}));
      }
      const handoffRoute=/^\/api\/handoffs\/([A-Za-z0-9_.:-]{1,159})(?:\/(reconcile))?$/.exec(url.pathname);
      if(handoffRoute) {
        if(!env.DELIVERIES)fail(503,'Delivery storage is unavailable.');
        const stub=env.DELIVERIES.getByName(`workspace:${identity.workspaceId}:handoff:${handoffRoute[1]}`);
        if(!handoffRoute[2]&&request.method==='GET')return stub.fetch('https://durable.internal/snapshot');
        if(handoffRoute[2]==='reconcile'&&request.method==='POST')return stub.fetch(internalRequest('/reconcile',{workspaceId:identity.workspaceId,id:handoffRoute[1]}));
        fail(405,'Method not allowed.');
      }
      const match = /^\/api\/campaigns\/([A-Za-z0-9_-]{1,80})(?:\/(commands|stream|contract|links|trials)(?:\/([A-Za-z0-9_-]{1,160}))?)?$/.exec(url.pathname);
      if (!match) fail(404, 'Not found.');
      const [, id, operation, trialId] = match;
      if (!env.CAMPAIGNS || !env.TRIALS) fail(503, 'Durable Object bindings are unavailable.');
      const stub = env.CAMPAIGNS.getByName(campaignName(id, identity.workspaceId));
      if (operation === 'stream' && request.method === 'GET') {
        if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') fail(426, 'A WebSocket upgrade is required.');
        const target = new URL('https://durable.internal/stream');
        if (url.searchParams.has('cursor')) target.searchParams.set('cursor', url.searchParams.get('cursor'));
        const headers = new Headers({upgrade:'websocket','x-research-actor':identity.actor,'x-research-workspace':identity.workspaceId});
        return stub.fetch(new Request(target, { method: 'GET', headers }));
      }
      if (!operation && request.method === 'GET') return stub.fetch('https://durable.internal/snapshot');
      if (operation === 'contract' && request.method === 'GET') return stub.fetch('https://durable.internal/contract');
      if (operation === 'links' && !trialId && request.method === 'GET') return stub.fetch('https://durable.internal/links');
      if (operation === 'trials' && trialId && request.method === 'GET') return stub.fetch(`https://durable.internal/trials/${trialId}`);
      if (!operation && request.method === 'POST') {
        const body = await readJson(request);
        return stub.fetch(internalRequest('/initialize', { ...body, id, workspaceId:identity.workspaceId, actor:identity.actor }));
      }
      if (operation === 'commands' && request.method === 'POST') return stub.fetch(internalRequest('/commands', {...await readJson(request,96*1024),actor:identity.actor,workspaceId:identity.workspaceId}));
      fail(405, 'Method not allowed.');
    } catch (error) { return errorResponse(error); }
  },
};

/** Small, reconstructible helpers shared by the two independently stored classes. */
class StoredObject extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS documents (key TEXT PRIMARY KEY, body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, due INTEGER NOT NULL, body TEXT NOT NULL)');
  }
  read(key) { const row = this.sql.exec('SELECT body FROM documents WHERE key = ?', key).toArray()[0]; return row ? JSON.parse(row.body) : null; }
  write(key, value) { this.sql.exec('INSERT INTO documents (key, body) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body', key, JSON.stringify(value)); }
  enqueue(id, payload, now = Date.now()) {
    const entry = { id, payload, attempts: 0, due: now, token: null };
    this.sql.exec('INSERT INTO outbox (id, due, body) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING', id, now, JSON.stringify(entry));
  }
  firstOutboxDue() { return this.sql.exec('SELECT MIN(due) AS due FROM outbox').toArray()[0]?.due ?? null; }
  outboxCount() { return this.sql.exec('SELECT COUNT(*) AS count FROM outbox').toArray()[0]?.count ?? 0; }
  outbox(id) { const row = this.sql.exec('SELECT body FROM outbox WHERE id = ?', id).toArray()[0]; return row ? JSON.parse(row.body) : null; }
  saveOutbox(entry) { this.sql.exec('UPDATE outbox SET due = ?, body = ? WHERE id = ?', entry.due, JSON.stringify(entry), entry.id); }

  async mutate(work) {
    let returned, caught;
    // No cross-object calls occur in this block. The prearmed watchdog closes
    // the crash window between an outbox commit and scheduling its next alarm.
    await this.ctx.blockConcurrencyWhile(async () => {
      try {
        const prior = await this.ctx.storage.getAlarm();
        const watchdog = Date.now() + WATCHDOG_MS;
        if (prior === null || prior > watchdog) await this.ctx.storage.setAlarm(watchdog);
        const frames = [];
        this.pendingFrames = frames;
        try { returned = this.ctx.storage.transactionSync(work); }
        finally { this.pendingFrames = null; }
        // Publish only after a successful transaction; no frame escapes a
        // rollback. Output gates hold sends until the writes are confirmed.
        for (const frame of frames) { const delivery = this.broadcast?.(frame); if (delivery?.then) this.ctx.waitUntil(delivery); }
        const due = this.nextDue();
        if (due === null) await this.ctx.storage.deleteAlarm();
        else await this.ctx.storage.setAlarm(Math.max(Date.now() + 25, due));
      } catch (error) { caught = error; }
    });
    if (caught) throw caught;
    return returned;
  }

  async flushOutbox(deliver) {
    for (let i = 0; i < OUTBOX_BATCH; i++) {
      const claimed = await this.mutate(() => {
        const row = this.sql.exec('SELECT body FROM outbox WHERE due <= ? ORDER BY due, id LIMIT 1', Date.now()).toArray()[0];
        if (!row) return null;
        const entry = JSON.parse(row.body);
        entry.token = crypto.randomUUID();
        entry.due = Date.now() + OUTBOX_LEASE_MS;
        entry.attempts += 1;
        this.saveOutbox(entry);
        return entry;
      });
      if (!claimed) break;
      let succeeded = false;
      try {
        // Calls are sequential, bounded by batch and timeout; retries use the
        // same logical identity and are safe after a lost response.
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        try { const response = await deliver(claimed.payload, controller.signal); succeeded = response.ok; await response.body?.cancel(); }
        finally { clearTimeout(timeout); }
      } catch { /* The durable entry remains the source of retry work. */ }
      await this.mutate(() => {
        const current = this.outbox(claimed.id);
        if (!current || current.token !== claimed.token) return;
        if (succeeded) this.sql.exec('DELETE FROM outbox WHERE id = ?', claimed.id);
        else {
          current.token = null;
          current.due = Date.now() + Math.min(60000, 1000 * 2 ** Math.min(6, current.attempts));
          this.saveOutbox(current);
        }
      });
    }
  }
}

function validateCampaignInput(body, now) {
  if (!IDENTIFIER.test(body.id || '') || !isObject(body.campaign)) fail(400, 'A valid campaign object and identifier are required.');
  if (body.campaign.id && body.campaign.id !== body.id) fail(400, 'Campaign identifier does not match the route.');
  const source = body.campaign;
  if (isMeasuredCampaign(source) && (body.trials?.length || 0)) fail(422,'Measured campaigns cannot import client-supplied trial evidence.');
  if (!Array.isArray(source.objectives) || source.objectives.length > 16 || !Array.isArray(source.constraints) || source.constraints.length > 64) fail(400, 'Use 1–16 objectives and at most 64 constraints.');
  if (encoder.encode(JSON.stringify(source)).byteLength > 64 * 1024) fail(413, 'The campaign contract is too large.');
  let campaign;
  try { campaign = createResearchCampaign(source, { id: body.id, now }); }
  catch (error) { fail(422, error.message); }
  if (campaign.stop.budgetUsd > 1000000) fail(422, 'The synthetic campaign budget exceeds service capacity.');
  if (campaign.objectives.some(g => !/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(g.metric))) fail(422, 'Objective metric keys must be bounded identifiers.');
  if (campaign.constraints.some(g => !/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(g.metric) || !['<=', '>=', '<', '>', '==', '!=', 'within'].includes(g.operator) || !['string', 'number', 'boolean'].includes(typeof g.value) || (typeof g.value === 'string' && g.value.length > 2048))) fail(422, 'A constraint has an invalid metric, operator or value.');
  if (source.baseline !== undefined && (typeof source.baseline !== 'number' || !Number.isFinite(source.baseline))) fail(422, 'Baseline must be numeric.');
  if (source.baselineMetrics !== undefined && (!isObject(source.baselineMetrics) || Object.keys(source.baselineMetrics).length > 64 || Object.values(source.baselineMetrics).some(value => !(typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value))))) fail(422, 'Baseline metrics must contain bounded finite measurements.');
  let trials = body.trials ?? [];
  if (!Array.isArray(trials) || trials.length > CAMPAIGN_CAPACITY) fail(422, 'Campaign trial capacity exceeded.');
  const seen = new Set(), sequences = new Set();
  for (const trial of trials) {
    if (!isObject(trial) || !/^[A-Za-z0-9_-]{1,160}$/.test(trial.id || '') || trial.campaign !== body.id || seen.has(trial.id)) fail(422, 'Imported trial identities must be unique and belong to the campaign.');
    seen.add(trial.id);
    if (!Number.isSafeInteger(trial.seq) || trial.seq < 1 || trial.seq > CAMPAIGN_CAPACITY || sequences.has(trial.seq)) fail(422, 'Imported trial sequences must be unique positive integers.');
    sequences.add(trial.seq);
    if (trial.phase ? !TERMINAL.has(trial.phase) : !Number.isFinite(trial.score)) fail(409, 'Pause local admissions and finish active local trials before initializing the remote campaign.');
    if (!Number.isFinite(trial.cost) || trial.cost < 0 || encoder.encode(JSON.stringify(trial)).byteLength > 64 * 1024) fail(422, 'Imported trial cost or size is invalid.');
  }
  // Canonical IDs prevent imported fixture records from colliding with a
  // different campaign's review/evidence keys, even before projection arrives.
  const importedIds=new Map(trials.map(t=>[t.id,`${body.id}-try-${String(t.seq).padStart(4,'0')}`]));
  trials=trials.map(t=>{
    const {receipt,scientificEvidence,holdoutEvidence,candidate,candidateArtifact,parentCandidate,checkpoint,usageSettlement,artifacts,digest,schema,...fixture}=t;
    return {...fixture,id:importedIds.get(t.id),...(t.id!==importedIds.get(t.id)?{importedSourceId:t.id}:{}),parent:importedIds.get(t.parent)||t.parent||'baseline',mode:'synthetic',synthetic:true,runnerKind:'synthetic',holdoutMode:'synthetic'};
  });
  // Only terminal fixture evidence may be imported. Server-owned admission,
  // reservation, lease and execution state is always constructed afresh.
  const metadata = ['baseline', 'baselineMetrics', 'dataset', 'cases', 'holdoutCases', 'contractId', 'datasetVersion', 'harness', 'scorers', 'holdoutDataset', 'holdoutVersion', 'owner', 'icon', 'runner', 'scientificContract', 'scientificContractDigest', 'baselineArtifact', 'datasetId'];
  for (const key of metadata) if (source[key] !== undefined) campaign[key] = source[key];
  if(!isMeasuredCampaign(source)){delete campaign.scientificContract;delete campaign.scientificContractDigest;delete campaign.baselineArtifact;campaign.runner={kind:'synthetic'};}
  campaign.workspaceId = body.workspaceId || null;
  campaign.spent = Number(trials.reduce((sum, trial) => sum + trial.cost, 0).toFixed(4));
  campaign.iterations = trials.length;
  campaign.execution = { enabled: false, startedAt: null, pausedAt: now, stopReason: null, epoch: 1 };
  campaign.status = trials.length ? 'paused' : 'ready';
  campaign.reservations = {};
  campaign.requestIds = {};
  campaign.settled = Object.fromEntries(trials.map(trial => [trial.id, true]));
  return { ...upgradeResearchState({ campaigns: [campaign], trials, events: [], eventLog: [], agents: [], annotations: {}, reviews: {} }, now), workspaceId: body.workspaceId || null };
}

function publicCampaign(campaign) {
  const { requestIds, reservations, settled, ...visible } = campaign;
  return visible;
}

export class CampaignDO extends StoredObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql.exec('CREATE TABLE IF NOT EXISTS trials (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS frames (cursor INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS commands (key TEXT PRIMARY KEY, action TEXT NOT NULL, body TEXT NOT NULL)');
  }
  load() {
    const state = this.read('state');
    if (!state) return null;
    state.trials = this.sql.exec('SELECT body FROM trials ORDER BY seq').toArray().map(row => JSON.parse(row.body));
    return state;
  }
  snapshot() {
    const state = this.load();
    if (!state) fail(404, 'Campaign not found.');
    return result({ cursor: this.read('cursor') || 0, state: { ...state, campaigns: state.campaigns.map(publicCampaign) }, pendingDeliveries: this.outboxCount() });
  }
  persist(previous, state, type, now = Date.now()) {
    const old = new Map((previous?.trials || []).map(t => [t.id, JSON.stringify(t)]));
    const changed = [];
    for (const trial of state.trials) {
      const body = JSON.stringify(trial);
      if (old.get(trial.id) !== body) {
        this.sql.exec('INSERT INTO trials (id, seq, body) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, body = excluded.body', trial.id, trial.seq, body);
        changed.push(trial);
      }
    }
    const { trials, ...metadata } = state;
    this.write('state', metadata);
    const cursor = (this.read('cursor') || 0) + 1;
    this.write('cursor', cursor);
    const campaign = state.campaigns[0];
    const added = (state.eventLog || []).filter(e => e.sequence > (previous?.campaigns[0]?.sequence || 0));
    const frame = {
      type: 'event', mode: isMeasuredCampaign(campaign)?'measured':'synthetic-prototype', cursor,
      event: added.at(-1) || { type, at: now, campaign: campaign.id, mode: isMeasuredCampaign(campaign)?'measured':'synthetic' },
      patch: { campaign: publicCampaign(campaign), trials: changed, ...(changed.length === 1 ? { trial: changed[0] } : {}), agents: state.agents, events: state.events, eventLogAdded: added },
    };
    this.sql.exec('INSERT INTO frames (cursor, body) VALUES (?, ?)', cursor, JSON.stringify(frame));
    this.sql.exec('DELETE FROM frames WHERE cursor <= ?', cursor - EVENT_RETENTION);
    this.pendingFrames.push(frame);
    if (state.workspaceId) {
      const latest = state.trials.filter(t => !ACTIVE.has(t.phase)).slice(-25);
      const projected = [...latest,...state.trials.filter(t => ACTIVE.has(t.phase))].map(t => { const {caseScores,observations,baselineObservations,scientificEvidence,holdoutEvidence,artifacts,receipt,...summary}=t; return summary; });
      this.enqueue(`project:${cursor}`,{kind:'project',workspaceId:state.workspaceId,campaign:publicCampaign(campaign),trials:projected,agents:state.agents,events:(state.events||[]).slice(0,8),cursor},now);
    }
  }
  async socketAuthorized(socket) {
    const attachment = socket.deserializeAttachment();
    const workspaceId = this.read('state')?.workspaceId;
    if (!workspaceId || !attachment?.actor || attachment.workspaceId !== workspaceId || !this.env.WORKSPACES) return false;
    const response = await this.env.WORKSPACES.getByName(workspaceName(workspaceId)).fetch(internalRequest('/authorize',{actor:attachment.actor,required:'viewer'}));
    await response.body?.cancel(); return response.ok;
  }
  async broadcast(frame) {
    await Promise.all(this.ctx.getWebSockets().map(async socket => {
      try {
        if (!await this.socketAuthorized(socket)) { socket.send(JSON.stringify({type:'access.revoked'})); socket.close(1008,'Workspace access unavailable.'); return; }
        const attachment=socket.deserializeAttachment();
        if ((attachment?.cursor || 0) >= frame.cursor) return;
        socket.send(JSON.stringify(frame)); socket.serializeAttachment({...attachment,cursor:frame.cursor});
      } catch { try { socket.close(1011, 'Reconnect to replay committed events.'); } catch {} }
    }));
  }
  enqueueTrial(trial, campaign, kind = 'initialize') {
    // Pin only the evaluator contract and admission-time incumbent. Coordinator
    // reservation maps/frontiers must not grow every cross-object message.
    const runnerCampaign = Object.fromEntries(['id', 'name', 'scope', 'objectives', 'constraints', 'selectionStrategy', 'search', 'repository', 'baseline', 'baselineMetrics', 'bestPrimary', 'bestMetrics', 'swarm', 'execution', 'runner', 'scientificContract', 'scientificContractDigest', 'baselineArtifact', 'bestCandidateArtifact', 'systemLinks'].map(key => [key, campaign[key]]));
    this.enqueue(`${kind}:${trial.id}:${campaign.execution.epoch}`, { kind, campaign: runnerCampaign, trial, epoch: campaign.execution.epoch, workspaceId: this.read('state')?.workspaceId || null, ...(kind==='initialize'&&this.read('dataset')?{dataset:this.read('dataset')}: {}) });
  }
  pump(input, now) {
    let state = input;
    for (const trial of input.trials.filter(t => ACTIVE.has(t.phase) && t.leaseExpiresAt <= now)) {
      const c=state.campaigns[0],measured=isMeasuredCampaign(c),known=!measured||c.runner?.kind==='benchmark';
      state = settleTrial(state, { ...trial, phase: 'failed', percent: 100, finishedAt: now, cost: 0, eligible: false, rationale: measured?'Runner lease expired; any unresolved external charge remains reserved.':'Synthetic runner lease expired; no result was charged.',...(measured?{usageSettlement:{status:known?'reconciled':'unknown',chargedUsd:known?0:null,scope:'external-runner-charges',platformCompute:'unpriced'}}:{}) }, now);
      this.enqueueTrial({ ...trial, phase: 'failed', finishedAt: now }, state.campaigns[0], 'cancel');
    }
    let campaign = state.campaigns[0];
    if (!campaign.execution.enabled) return state;
    for (let i = 0; i < campaign.swarm.maxInFlight; i++) {
      let reason = state.trials.length >= capacityFor(campaign) ? `Service capacity reached (${capacityFor(campaign)} stored ${isMeasuredCampaign(campaign)?'measured':'synthetic'} trials); create a new campaign to continue.` : null;
      let admitted;
      if (!reason) {
        const serial = (this.read('admissionSerial') || 0) + 1;
        admitted = admitTrial(state, campaign.id, { now, requestId: `runtime:${campaign.execution.epoch}:${serial}`,maxStoredTrials:capacityFor(campaign) });
        reason = admitted.reason;
        state = admitted.state;
        if (admitted.trial) { this.write('admissionSerial', serial); state = admitted.state; campaign = state.campaigns[0]; this.enqueueTrial(admitted.trial, campaign); continue; }
      }
      if (reason && !['Concurrency limit reached', 'All agents are occupied'].includes(reason) && !state.trials.some(t => ACTIVE.has(t.phase))) {
        state = structuredClone(finalizeSearchBoundary(state,campaign.id,now,reason));
        campaign = state.campaigns[0];
        campaign.execution.enabled = false;
        campaign.execution.stopReason = reason;
        campaign.status = 'completed';
      }
      break;
    }
    return state;
  }
  nextDue() {
    const deadlines = [this.firstOutboxDue()];
    const state = this.load();
    if (state) {
      for (const trial of state.trials) if (ACTIVE.has(trial.phase) && Number.isFinite(trial.leaseExpiresAt)) deadlines.push(trial.leaseExpiresAt);
      const campaign = state.campaigns[0];
      if (campaign.execution.enabled && campaign.stop.maxMinutes != null && campaign.execution.startedAt) {
        const deadline = campaign.execution.startedAt + campaign.stop.maxMinutes * 60000;
        if (deadline > Date.now()) deadlines.push(deadline);
      }
    }
    const valid = deadlines.filter(Number.isFinite);
    return valid.length ? Math.min(...valid) : null;
  }
  async fetch(request) {
    try {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/snapshot') return json(this.snapshot());
      if (request.method === 'GET' && url.pathname === '/contract') { const c=this.load()?.campaigns[0]; if(!c)fail(404,'Campaign not found.'); return json(result({contract:c.scientificContract||null,baselineArtifact:c.baselineArtifact||null,mode:isMeasuredCampaign(c)?'measured':'synthetic'})); }
      if (request.method === 'GET' && url.pathname === '/links') {
        const c=this.load()?.campaigns[0];if(!c)fail(404,'Campaign not found.');
        const systemLinks=normalizeSystemLinks(c.systemLinks),linked=hasSystemLinks(systemLinks);
        return json(result({campaignId:c.id,systemLinks,systemLinksDigest:linked?await hashArtifact(systemLinksDigestInput(systemLinks)):null,contractDigest:c.scientificContract?.digest||null,contractBound:!!c.scientificContract?.systemLinksDigest,referenceVerification:linked?'unverified':'not-linked',deploymentObservation:null,capabilities:systemLinkCapabilities()}));
      }
      const trialPath=/^\/trials\/([A-Za-z0-9_-]{1,160})$/.exec(url.pathname);
      if (request.method === 'GET' && trialPath) { const trial=this.load()?.trials.find(t=>t.id===trialPath[1]);if(!trial)fail(404,'Trial not found.');return json(result({trial})); }
      if (request.method === 'GET' && url.pathname === '/stream') return await this.stream(request);
      if (request.method !== 'POST') fail(404, 'Not found.');
      const body = await readJson(request);
      if (url.pathname === '/initialize') {
        let lineage = null, parentDigest = null;
        if (body.campaign?.parentCampaignId != null) {
          const parentId = body.campaign.parentCampaignId;
          if (typeof parentId !== 'string' || !IDENTIFIER.test(parentId) || parentId === body.id) fail(422, 'Choose a different valid parent experiment.');
          if (!body.workspaceId) fail(422, 'A workspace is required to fork an experiment.');
          // Resolve ancestry through the same tenant namespace as this creation.
          // A browser-supplied parent version or digest is never authoritative.
          const response = await this.env.CAMPAIGNS.getByName(campaignName(parentId, body.workspaceId)).fetch('https://durable.internal/snapshot');
          if (!response.ok) fail(response.status === 404 ? 404 : 503, 'Parent experiment is unavailable in this workspace.');
          const parentState = (await response.json()).state;
          const parent = parentState?.campaigns?.find(campaign => campaign.id === parentId);
          if (!parent || parentState.workspaceId !== body.workspaceId) fail(404, 'Parent experiment is unavailable in this workspace.');
          const parentVersion = Number.isSafeInteger(parent.contractVersion) && parent.contractVersion > 0 ? parent.contractVersion : 1;
          if (!Number.isSafeInteger(parentVersion + 1)) fail(409, 'Parent experiment version cannot be incremented.');
          if (isMeasuredCampaign(body.campaign)) {
            try { await verifyArtifact(parent.scientificContract, SCIENTIFIC_SCHEMA); }
            catch { fail(422, 'Measured forks require a parent with a pinned scientific contract.'); }
            parentDigest = parent.scientificContract.digest;
          }
          lineage = { parentCampaignId: parentId, parentContractId: parent.scientificContract?.digest || parent.contractId, contractVersion: parentVersion + 1 };
        }
        const hasRepositoryPlan=[body.campaign,body.campaign?.optimization,body.campaign?.optimizationContract].some(value=>value?.repository!=null);
        if(body.campaign?.runner?.kind==='repository-plan'||hasRepositoryPlan&&body.campaign?.runner?.kind!=='synthetic')fail(422,'Repository plans require a compatible code evaluator, which is not installed. Save this definition as a draft; only an explicit synthetic mode may simulate a repository plan.');
        let dataset;
        if(body.campaign?.datasetId) {
          if(body.campaign.runner?.kind!=='benchmark')fail(422,'Workspace datasets currently execute with the owned benchmark runner.');
          if(typeof body.campaign.datasetId!=='string'||body.campaign.datasetId.length>160)fail(422,'Invalid dataset identifier.');
          const response=await this.env.WORKSPACES.getByName(workspaceName(body.workspaceId)).fetch(internalRequest('/dataset-record',{id:body.campaign.datasetId}));
          if(!response.ok)fail(response.status,'Dataset not found in this workspace.');
          const saved=(await response.json()).record;if(!saved.executable||!saved.definition)fail(422,'Dataset is not validated for execution.');dataset=saved.definition;
        }
        if(isMeasuredCampaign(body.campaign)) {
          try {
            const requested=body.campaign.runner;
            resolveRunner(body.campaign,this.env);
            // Every supported measured adapter executes the owned retrieval
            // schema. Neither a client-supplied baseline nor its claimed digest
            // can substitute for independent server evaluation of that baseline.
            const definition=await createBenchmarkCampaignDefinition(body.campaign,{dataset,version:lineage?.contractVersion||1,parentDigest});
            if(requested.kind==='service')definition.runner={kind:'service',id:typeof requested.id==='string'&&KEY.test(requested.id)?requested.id:'retrieval-service-v1',reservationUsd:requested.reservationUsd};
            if(requested.seed!==undefined){if(!Number.isSafeInteger(requested.seed)||requested.seed<0||requested.seed>2147483647)fail(422,'Runner seed must be a bounded nonnegative integer.');definition.runner.seed=requested.seed;}
            body.campaign=definition;
          } catch(error){fail(422,error.message);}
        }
        const next = validateCampaignInput(body, Date.now());
        const createdCampaign = next.campaigns[0];
        if (lineage) Object.assign(createdCampaign, lineage);
        if (isMeasuredCampaign(createdCampaign)) createdCampaign.contractId = createdCampaign.scientificContract.digest;
        else if (lineage) createdCampaign.contractId = `demo-${body.id}-contract-v${lineage.contractVersion}`;
        if(body.workspaceId) {
          const reserved=await this.env.WORKSPACES.getByName(workspaceName(body.workspaceId)).fetch(internalRequest('/reserve-campaign',{id:body.id,actor:body.actor}));
          if(!reserved.ok){const rejected=await reserved.json();fail(reserved.status,rejected.error||'Workspace capacity is unavailable.');}
        }
        const created = await this.mutate(() => {
          if (this.read('state')) return false;
          if(dataset)this.write('dataset',dataset);
          this.persist(null, next, 'campaign.initialized');
          return true;
        });
        return json({ ...this.snapshot(), created }, created ? 201 : 200);
      }
      if (url.pathname === '/commands') return json(await this.command(body));
      if (url.pathname === '/trial-update') return json(await this.trialUpdate(body));
      if (url.pathname === '/usage-update') { const updated=await this.mutate(()=>{const prior=this.load();if(!prior)fail(404,'Campaign not found.');let next;try{next=reconcileTrialUsage(prior,body.receipt);}catch(error){fail(409,error.message);}if(next!==prior)this.persist(prior,next,'usage.reconciled');return result({accepted:true});});return json(updated); }
      fail(404, 'Not found.');
    } catch (error) { return errorResponse(error); }
  }
  async command(body) {
    if (!['start', 'pause', 'stop', 'step', 'configure', 'holdout', 'cancel-trial', 'reconcile-usage'].includes(body.action) || typeof body.idempotencyKey !== 'string' || !KEY.test(body.idempotencyKey)) fail(422, 'Use a supported action and a 1–128 character idempotency key.');
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify({ action: body.action, contract: body.contract ?? null, trialId:body.trialId??null, actor:body.actor??null })));
    const requestHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    let heldout;
    if(body.action==='holdout') {
      const prior=this.sql.exec('SELECT body FROM commands WHERE key = ?',body.idempotencyKey).toArray()[0];
      if(prior) {const record=JSON.parse(prior.body);if(record.requestHash!==requestHash)fail(409,'This idempotency key was already used for a different command.');return {...this.snapshot(),command:{...record,replayed:true}};}
      const state=this.load(),campaign=state?.campaigns[0],trial=state?.trials.find(t=>t.id===body.trialId);
      if(!trial||trial.phase!=='completed'||!trial.eligible||!trial.candidate||trial.selectionPending)fail(409,'Select an eligible completed measured candidate after its comparison group has resolved.');
      if(campaign.runner?.kind!=='benchmark')fail(422,'Sealed evaluation is available for the owned benchmark.');
      if(campaign.execution.enabled||state.trials.some(t=>ACTIVE.has(t.phase)))fail(409,'Pause the search and let active trials finish before releasing holdout evidence.');
      if(campaign.holdoutTrialId&&campaign.holdoutTrialId!==trial.id)fail(409,'This campaign already released its holdout for another candidate.');
      try{heldout=await evaluateBenchmarkCandidate({contract:campaign.scientificContract,candidate:trial.candidate,split:'holdout',authorizeHoldout:true,dataset:this.read('dataset')||undefined});}catch(error){fail(422,error.message);}
      heldout={evidence:heldout,trialId:trial.id,candidateDigest:trial.candidate.digest,contractDigest:campaign.scientificContract.digest};
    }
    const command = await this.mutate(() => {
      const duplicate = this.sql.exec('SELECT action, body FROM commands WHERE key = ?', body.idempotencyKey).toArray()[0];
      if (duplicate) {
        const record = JSON.parse(duplicate.body);
        if (duplicate.action !== body.action || record.requestHash !== requestHash) fail(409, 'This idempotency key was already used for a different command.');
        return { ...record, replayed: true };
      }
      const original = this.load();
      if (!original) fail(404, 'Campaign not found.');
      const now = Date.now(), id = original.campaigns[0].id;
      let state = original, reason = null, admittedTrialId = null;
      if(['start','step'].includes(body.action)&&original.campaigns[0].holdoutTrialId)fail(409,'Holdout evidence has been released. Fork a new experiment before continuing search.');
      if(['start','step'].includes(body.action))try{resolveRunner(original.campaigns[0],this.env);}catch(error){fail(422,error.message);}
      if (body.action === 'configure') {
        if (original.trials.some(trial => ACTIVE.has(trial.phase))) fail(409, 'Pause admissions and let active trials finish before changing the contract.');
        const checked = validateCampaignInput({ id, campaign: {...body.contract,systemLinks:body.contract?.systemLinks===undefined?original.campaigns[0].systemLinks:body.contract.systemLinks,search:body.contract?.search===undefined?original.campaigns[0].search:body.contract.search,repository:body.contract?.repository===undefined?original.campaigns[0].repository:body.contract.repository} }, now).campaigns[0];
        if(isMeasuredCampaign(original.campaigns[0])) {
          const before=original.campaigns[0],identity=c=>JSON.stringify([c.scope,c.objectives,c.constraints,c.selectionStrategy,c.search||null,c.repository||null,systemLinksDigestInput(c.systemLinks)]);
          if(identity(before)!==identity(checked)||body.contract.scientificContractDigest&&body.contract.scientificContractDigest!==before.scientificContract?.digest||body.contract.runner&&JSON.stringify(body.contract.runner)!==JSON.stringify(before.runner)||body.contract.datasetId!==undefined&&body.contract.datasetId!==before.datasetId)fail(409,'Create a new experiment to change a measured scientific contract. Limits and agent concurrency may be updated independently.');
        }
        const configured = applyContractChange(original, id, checked.optimization, now);
        if (configured.forked) fail(409, 'Create a new campaign for a changed evaluation contract.');
        state = configured.state;
      } else if(body.action==='holdout') {
        const trial=original.trials.find(t=>t.id===body.trialId),campaign=original.campaigns[0];
        if(!trial||trial.candidate?.digest!==heldout.candidateDigest||campaign.scientificContract?.digest!==heldout.contractDigest||campaign.execution.enabled||original.trials.some(t=>ACTIVE.has(t.phase)))fail(409,'Campaign changed during held-out evaluation.');
        if(campaign.holdoutTrialId&&campaign.holdoutTrialId!==trial.id)fail(409,'Holdout already released for another candidate.');
        state=structuredClone(original);const nextTrial=state.trials.find(t=>t.id===trial.id);
        const comparison=explainObjectiveComparison(campaign,{metrics:heldout.evidence.metrics,eligible:heldout.evidence.eligible},{id:'heldout-baseline',metrics:heldout.evidence.baselineMetrics});
        const passed=heldout.evidence.eligible&&['better','equal'].includes(comparison.outcome);
        Object.assign(nextTrial,{holdout:passed?'passed':'failed',holdoutScore:heldout.evidence.metrics[campaign.objectives[0].metric],holdoutBaseline:heldout.evidence.baselineMetrics[campaign.objectives[0].metric],holdoutEvidence:heldout.evidence,holdoutComparison:comparison});
        state.campaigns[0].holdoutTrialId=trial.id;state.campaigns[0].holdoutReleasedAt=now;
      } else if(body.action==='reconcile-usage') {
        const trial=original.trials.find(t=>t.id===body.trialId);if(!trial)fail(404,'Trial not found.');if(original.campaigns[0].runner?.kind!=='service')fail(422,'Only external runner usage needs reconciliation.');this.enqueueTrial(trial,original.campaigns[0],'reconcile');
      } else if(body.action==='cancel-trial') {
        const trial=original.trials.find(t=>t.id===body.trialId);if(!trial)fail(404,'Trial not found.');
        state=cancelResearchTrial(original,id,trial.id,now);
        if(state!==original){this.sql.exec('DELETE FROM outbox WHERE id = ?',`initialize:${trial.id}:${trial.leaseEpoch}`);this.enqueueTrial(state.trials.find(t=>t.id===trial.id),state.campaigns[0],'cancel');}
      } else if (body.action === 'step') {
        if (state.trials.length >= capacityFor(state.campaigns[0])) {reason = `Service capacity reached (${capacityFor(state.campaigns[0])} stored trials).`;state=finalizeSearchBoundary(state,id,now,reason);}
        else {
          const admission = admitTrial(state, id, { now, requestId: `command:${body.idempotencyKey}`, forceStep: true,maxStoredTrials:capacityFor(state.campaigns[0]) });
          state = admission.state; reason = admission.reason;
          if (admission.trial) { admittedTrialId=admission.trial.id; this.enqueueTrial(admission.trial, state.campaigns[0]); }
        }
      } else {
        state = setCampaignExecution(state, id, body.action, now);
        if (body.action === 'stop') {
          for (const trial of original.trials.filter(t => ACTIVE.has(t.phase))) {
            this.sql.exec('DELETE FROM outbox WHERE id = ?', `initialize:${trial.id}:${trial.leaseEpoch}`);
            this.enqueueTrial(state.trials.find(t => t.id === trial.id), state.campaigns[0], 'cancel');
          }
        }
        if (body.action === 'start') state = this.pump(state, now);
      }
      if (state !== original) this.persist(original, state, `command.${body.action}`, now);
      const record = { action: body.action, idempotencyKey: body.idempotencyKey, requestHash, replayed: false, reason, trialId:admittedTrialId||body.trialId||null, acceptedAt: now, cursor: this.read('cursor') || 0 };
      this.sql.exec('INSERT INTO commands (key, action, body) VALUES (?, ?, ?)', body.idempotencyKey, body.action, JSON.stringify(record));
      return record;
    });
    return { ...this.snapshot(), command };
  }
  async trialUpdate(body) {
    const incoming = body.trial;
    if (!isObject(incoming) || !Number.isSafeInteger(body.version) || body.version < 1) fail(422, 'Invalid trial update.');
    return this.mutate(() => {
      const original = this.load();
      if (!original) fail(404, 'Campaign not found.');
      const campaign = original.campaigns[0];
      const old = original.trials.find(t => t.id === incoming.id);
      const versionKey = `trial-version:${incoming.id}:${incoming.leaseEpoch}`;
      if (!old || old.campaign !== incoming.campaign || incoming.leaseEpoch !== old.leaseEpoch || incoming.leaseEpoch !== campaign.execution.epoch || TERMINAL.has(old.phase) || body.version <= (this.read(versionKey) || 0)) return result({ accepted: false, reason: 'Stale, duplicate or fenced update.' });
      const ranks = { proposing: 0, running: 1, scoring: 2, completed: 3, failed: 3, cancelled: 3 };
      const validCost = ACTIVE.has(incoming.phase) ? incoming.cost === null || incoming.cost === 0 : Number.isFinite(incoming.cost) && incoming.cost >= 0 && incoming.cost <= old.reservedCost;
      if (!(incoming.phase in ranks) || ranks[incoming.phase] < ranks[old.phase] || incoming.startedAt !== old.startedAt || incoming.agentId !== old.agentId || incoming.parent !== old.parent || !validCost) fail(422, 'The trial update violates its immutable lease or reservation.');
      let state = settleTrial(original, incoming, Date.now());
      if (state === original) fail(409, 'The update did not satisfy the shared settlement contract.');
      this.write(versionKey, body.version);
      state = this.pump(state, Date.now());
      if (state !== original) this.persist(original, state, `trial.${incoming.phase}`);
      return result({ accepted: true, cursor: this.read('cursor') || 0 });
    });
  }
  async alarm() {
    await this.mutate(() => {
      const original = this.load();
      if (!original) return;
      const state = this.pump(original, Date.now());
      if (state !== original) this.persist(original, state, 'campaign.scheduled');
    });
    await this.flushOutbox((payload, signal) => {
      if(payload.kind==='project')return this.env.WORKSPACES.getByName(workspaceName(payload.workspaceId)).fetch(new Request(internalRequest('/project',payload),{signal}));
      const stub = this.env.TRIALS.getByName(trialName(payload.trial.campaign, payload.trial.id, payload.workspaceId));
      const request = internalRequest(payload.kind === 'cancel' ? '/cancel' : payload.kind==='reconcile'?'/reconcile':'/initialize', payload);
      return stub.fetch(new Request(request, { signal }));
    });
  }
  async stream(request) {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') fail(426, 'A WebSocket upgrade is required.');
    this.snapshot();
    if (this.ctx.getWebSockets().length >= 256) fail(429, 'Campaign stream connection capacity reached.');
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({actor:request.headers.get('x-research-actor'),workspaceId:request.headers.get('x-research-workspace'),cursor:0});
    await this.sendReplay(server, new URL(request.url).searchParams.get('cursor'));
    return new Response(null, { status: 101, webSocket: client });
  }
  async sendReplay(socket, rawCursor) {
    if (!await this.socketAuthorized(socket)) { socket.send(JSON.stringify({type:'access.revoked'})); socket.close(1008,'Workspace access unavailable.'); return; }
    const current = this.read('cursor') || 0;
    const after = typeof rawCursor === 'number' ? rawCursor : rawCursor !== null && /^\d+$/.test(rawCursor) ? Number(rawCursor) : null;
    const first = this.sql.exec('SELECT MIN(cursor) AS first FROM frames').toArray()[0]?.first ?? current + 1;
    const valid = Number.isSafeInteger(after) && after >= 0 && after <= current && after >= first - 1 && current - after <= REPLAY_LIMIT;
    if (!valid) socket.send(JSON.stringify({ type: 'snapshot', reset: rawCursor !== null, ...this.snapshot() }));
    else {
      socket.send(JSON.stringify({ type: 'resume', mode: 'synthetic-prototype', cursor: after, latestCursor: current }));
      for (const row of this.sql.exec('SELECT body FROM frames WHERE cursor > ? ORDER BY cursor LIMIT ?', after, REPLAY_LIMIT)) socket.send(row.body);
      socket.send(JSON.stringify({ type: 'ready', mode: 'synthetic-prototype', cursor: current }));
    }
    socket.serializeAttachment({ ...socket.deserializeAttachment(), cursor: current });
  }
  async webSocketMessage(socket, message) {
    try {
      if (!await this.socketAuthorized(socket)) { socket.send(JSON.stringify({type:'access.revoked'})); socket.close(1008,'Workspace access unavailable.'); return; }
      if (typeof message !== 'string' || encoder.encode(message).byteLength > 2048) { socket.close(1008, 'Only small read-only stream messages are supported.'); return; }
      const body = JSON.parse(message);
      if (body.type === 'ping') socket.send(JSON.stringify({ type: 'pong', cursor: this.read('cursor') || 0, mode: 'synthetic-prototype' }));
      else if (body.type === 'resume') await this.sendReplay(socket, body.cursor);
      else socket.close(1008, 'Use HTTP commands for mutations.');
    } catch { socket.close(1008, 'Invalid stream message.'); }
  }
  webSocketClose(socket, code, reason) { try { if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) socket.close(code, reason); else socket.close(); } catch { /* already closed */ } }
  webSocketError(socket) { try { socket.close(1011, 'Reconnect to restore the stream.'); } catch { /* already closed */ } }
}

export class TrialDO extends StoredObject {
  nextDue() {
    const data = this.read('trial');
    const deadlines = [this.firstOutboxDue()];
    if (data && isMeasuredCampaign(data.campaign)) {
      if (ACTIVE.has(data.trial.phase) || data.runnerState?.needsCancel || data.runnerState?.needsUsage) deadlines.push(data.runnerState?.leaseUntil || data.runnerState?.nextPollAt || Date.now());
    } else if (data && ACTIVE.has(data.trial.phase)) {
      const next = [3000, 9000, 12000].map(delta => data.trial.startedAt + delta).find(at => at > (data.lastAdvancedAt || data.trial.startedAt));
      if (next) deadlines.push(next);
    }
    const valid = deadlines.filter(Number.isFinite);
    return valid.length ? Math.min(...valid) : null;
  }
  queueUpdate(data, now) {
    // Supersede only state callbacks; accounting receipts must survive progress.
    for(const row of this.sql.exec('SELECT id FROM outbox').toArray())if(row.id.startsWith('update:'))this.sql.exec('DELETE FROM outbox WHERE id = ?',row.id);
    this.enqueue(`update:${data.trial.leaseEpoch}:${data.version}`, { kind:'update',campaignId:data.trial.campaign,trial:data.trial,version:data.version,workspaceId:data.workspaceId||null }, now);
  }
  async fetch(request) {
    try {
      const path = new URL(request.url).pathname;
      if (request.method !== 'POST' || !['/initialize', '/cancel', '/reconcile'].includes(path)) fail(404, 'Not found.');
      const body = await readJson(request);
      if (!isObject(body.trial) || !isObject(body.campaign) || body.trial.campaign !== body.campaign.id || !Number.isSafeInteger(body.epoch) || body.epoch < 1) fail(422, 'Invalid internal trial command.');
      let assignment;
      if(path==='/initialize'&&isMeasuredCampaign(body.campaign)&&!this.read('trial')) {
        try { resolveRunner(body.campaign,this.env); assignment=await prepareRunnerAssignment({campaign:{...body.campaign,workspaceId:body.workspaceId},trial:body.trial}); }
        catch(error){fail(422,error.message);}
      }
      const response = await this.mutate(() => {
        const current = this.read('trial');
        if (current && (current.trial.id !== body.trial.id || current.trial.campaign !== body.trial.campaign || current.workspaceId !== (body.workspaceId||null))) fail(409, 'Trial object identity is immutable.');
        const fence = this.read('fence') || 0;
        if(path==='/reconcile') {
          if(!current?.assignment||current.campaign.runner?.kind!=='service')fail(409,'No service assignment can be reconciled.');
          current.runnerState={...current.runnerState,needsUsage:TERMINAL.has(current.trial.phase),nextPollAt:Date.now(),leaseUntil:null,token:null};this.write('trial',current);return result({accepted:true});
        }
        if (path === '/cancel') {
          if (body.epoch < fence) return result({ accepted: false, reason: 'Fenced cancellation.' });
          this.write('fence', body.epoch);
          this.write('cancelledEpoch', Math.max(this.read('cancelledEpoch') || 0, body.trial.leaseEpoch));
          for(const row of this.sql.exec('SELECT id FROM outbox').toArray())if(row.id.startsWith('update:'))this.sql.exec('DELETE FROM outbox WHERE id = ?',row.id);
          if(current) {
            const service=current.campaign.runner?.kind==='service';
            current.trial={...current.trial,phase:body.trial.phase==='failed'?'failed':'cancelled',status:body.trial.phase==='failed'?'failed':'cancelled',finishedAt:Date.now(),percent:100};
            current.runnerState={...current.runnerState,needsCancel:service,needsUsage:service,nextPollAt:Date.now(),leaseUntil:null,token:null};
            this.write('trial',current);
          }
          return result({ accepted: true });
        }
        if (body.trial.leaseEpoch !== body.epoch || body.epoch < fence || body.epoch <= (this.read('cancelledEpoch') || 0)) return result({ accepted: false, reason: 'Fenced initialization.' });
        if (current) return result({ accepted: true, replayed: true, phase: current.trial.phase });
        if (!ACTIVE.has(body.trial.phase) || !Number.isFinite(body.trial.startedAt) || !Number.isFinite(body.trial.leaseExpiresAt)) fail(422, 'Invalid admitted trial.');
        const data = { trial:body.trial,campaign:body.campaign,version:1,lastAdvancedAt:body.trial.startedAt,workspaceId:body.workspaceId||null,
          ...(body.dataset?{dataset:body.dataset}:{}),...(assignment?{assignment,runnerState:{status:'pending',nextPollAt:Date.now(),attempted:false,handle:null,attempts:0}}:{}) };
        this.write('fence',body.epoch);this.write('trial',data);this.queueUpdate(data,Date.now());
        return result({accepted:true,replayed:false,phase:data.trial.phase});
      });
      return json(response);
    } catch (error) { return errorResponse(error); }
  }
  async measuredTick() {
    const claimed=await this.mutate(()=>{
      const data=this.read('trial');if(!data?.assignment)return null;
      const active=ACTIVE.has(data.trial.phase),run=data.runnerState||{};
      if(!active&&!run.needsCancel&&!run.needsUsage)return null;
      const now=Date.now();if((run.leaseUntil||run.nextPollAt||0)>now)return null;
      const operation=run.needsCancel?'cancel':!active&&run.needsUsage?'usage':data.campaign.runner.kind==='benchmark'?'benchmark':run.attempted?'status':'submit';
      data.runnerState={...run,token:crypto.randomUUID(),leaseUntil:now+30000,attempts:(run.attempts||0)+1,attempted:run.attempted||operation==='submit'};
      if(active&&data.trial.phase==='proposing') {data.trial={...data.trial,phase:'running',status:'running',percent:35,heartbeat:now};data.version++;this.queueUpdate(data,now);}
      this.write('trial',data);return{...data,operation};
    });
    if(!claimed)return;
    let response,error,usage;
    try {
      if(claimed.operation==='benchmark')response={status:'completed',trial:await runBenchmarkTrial({campaign:claimed.campaign,trial:claimed.trial,assignment:claimed.assignment,dataset:claimed.dataset})};
      else if(claimed.operation==='submit')response=await submitRunner(claimed.assignment,this.env);
      else if(claimed.operation==='status')response=await pollRunner(claimed.runnerState.handle,claimed.assignment,this.env);
      else if(claimed.operation==='cancel')response=await cancelRunner(claimed.runnerState.handle,claimed.assignment,this.env);
      else usage=await reconcileRunnerUsage(claimed.runnerState.handle,claimed.assignment,this.env);
    } catch(caught){error=caught;}
    await this.mutate(()=>{
      const current=this.read('trial');if(!current||current.runnerState?.token!==claimed.runnerState.token)return;
      const now=Date.now(),run=current.runnerState;run.token=null;run.leaseUntil=null;
      run.nextPollAt=now+Math.min(300000,error?1000*2**Math.min(8,run.attempts):2000);
      if(error) {
        run.lastError=error instanceof Error?error.message.slice(0,400):'Runner operation failed.';
        if(claimed.operation==='benchmark'&&ACTIVE.has(current.trial.phase)) {
          current.trial={...current.trial,phase:'failed',status:'failed',percent:100,finishedAt:now,heartbeat:now,cost:0,eligible:false,mode:'measured',rationale:run.lastError,usageSettlement:{status:'reconciled',chargedUsd:0,final:true,scope:'external-runner-charges',platformCompute:'unpriced'}};current.version++;this.queueUpdate(current,now);
        } else if(ACTIVE.has(current.trial.phase)) {current.trial={...current.trial,runnerStatus:'unknown',runnerError:run.lastError};current.version++;this.queueUpdate(current,now);}
        this.write('trial',current);return;
      }
      run.lastError=null;
      if(usage) {
        this.enqueue(`usage:${usage.receiptId}`,{kind:'usage',receipt:usage,campaignId:current.trial.campaign,workspaceId:current.workspaceId},now);
        run.needsUsage=!usage.final;this.write('trial',current);return;
      }
      if(response.handle)run.handle=response.handle;
      run.status=response.status;
      if(claimed.operation==='cancel') {run.needsCancel=false;run.needsUsage=true;this.write('trial',current);return;}
      if(!ACTIVE.has(current.trial.phase)||current.trial.leaseEpoch<=(this.read('cancelledEpoch')||0)){this.write('trial',current);return;}
      if(response.status==='completed') {
        if(response.trial)current.trial=response.trial;
        else {
          const measured=response.result,charge=response.receipt.usage.chargedUsd,final=response.receipt.usage.final;
          current.trial={...current.trial,...measured,candidate:current.assignment.candidate,receipt:response.receipt,phase:'completed',status:'completed',percent:100,finishedAt:now,heartbeat:now,mode:'measured',synthetic:false,score:measured.metrics[current.campaign.objectives[0].metric],cost:charge??0,revision:current.assignment.candidateDigest,holdout:measured.eligible?'pending':'blocked',scientificEvidence:{digest:measured.digest,contractDigest:current.assignment.contractDigest,candidateDigest:current.assignment.candidateDigest,split:'development',observations:measured.observations,analysis:measured.analysis,artifacts:measured.artifacts,actualRuns:1},usageSettlement:{status:final?'reconciled':'unknown',chargedUsd:charge,final,scope:'external-runner-charges',platformCompute:'unpriced'}};
          run.needsUsage=!final;
        }
      } else if(['failed','cancelled'].includes(response.status)) {
        current.trial={...current.trial,phase:response.status,status:response.status,percent:100,finishedAt:now,heartbeat:now,cost:0,eligible:false,mode:'measured',rationale:'The external runner did not produce a complete verified evaluation.',usageSettlement:{status:'unknown',chargedUsd:null,final:false,scope:'external-runner-charges',platformCompute:'unpriced'}};run.needsUsage=true;
      } else current.trial={...current.trial,phase:'running',status:'running',heartbeat:now,percent:50,runnerStatus:response.status};
      current.version++;this.write('trial',current);this.queueUpdate(current,now);
    });
  }
  async alarm() {
    const data=this.read('trial');
    if(data&&isMeasuredCampaign(data.campaign))await this.measuredTick();
    else await this.mutate(()=>{
      const current=this.read('trial');if(!current||!ACTIVE.has(current.trial.phase))return;
      const now=Date.now(),next=advanceTrialRecord(current.trial,current.campaign,now);
      if(JSON.stringify(next)===JSON.stringify(current.trial))return;
      current.trial=next;current.version++;current.lastAdvancedAt=now;this.write('trial',current);this.queueUpdate(current,now);
    });
    await this.flushOutbox((payload,signal)=>{
      const stub=this.env.CAMPAIGNS.getByName(campaignName(payload.campaignId,payload.workspaceId));
      return stub.fetch(new Request(internalRequest(payload.kind==='usage'?'/usage-update':'/trial-update',payload.kind==='usage'?{receipt:payload.receipt}:{trial:payload.trial,version:payload.version}),{signal}));
    });
  }
}
