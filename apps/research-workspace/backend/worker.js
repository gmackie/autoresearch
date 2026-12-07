import { DurableObject } from 'cloudflare:workers';
import {
  upgradeResearchState, createResearchCampaign, admitTrial, advanceTrialRecord,
  settleTrial, setCampaignExecution, applyContractChange, ENGINE_VERSION,
} from '../src/research-engine.js';

// Coordination is durable; all proposals, agents, scores, case results and costs
// produced by this implementation are synthetic. No model or evaluator is run.
const BODY_LIMIT = 512 * 1024;
const CAMPAIGN_CAPACITY = 5000;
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
  runner: 'synthetic', mode: 'synthetic-prototype', realEvaluations: false,
  classes: ['CampaignDO', 'TrialDO'], maxCampaignTrials: CAMPAIGN_CAPACITY,
  maxRequestBytes: BODY_LIMIT, eventRetention: EVENT_RETENTION, replayLimit: REPLAY_LIMIT,
  note: 'Live Durable Object coordination; simulated research, agents, evidence and spend.',
});

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const result = body => ({ ok: true, mode: 'synthetic-prototype', runtime: RUNTIME, ...body });
function errorResponse(error) {
  // Do not serialize upstream bodies, credentials, storage internals or stacks.
  return json({ ok: false, mode: 'synthetic-prototype', error: error instanceof HttpError ? error.message : 'Runtime operation failed; retry with the same idempotency key.' }, error instanceof HttpError ? error.status : 500);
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

function internalRequest(path, body) {
  return new Request(`https://durable.internal${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
}
const campaignName = id => `campaign:${id}`;
const trialName = (campaignId, trialId) => `trial:${campaignId}:${trialId}`;

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname === '/health' && request.method === 'GET') return json({ ok: true, service: 'autoresearch-lab-runtime', runner: 'synthetic' });
      if (!url.pathname.startsWith('/api/')) return json({ ok: false, error: 'Not found.' }, 404);
      if (!await authorized(request, env.RESEARCH_SERVICE_TOKEN)) return json({ ok: false, error: 'Unauthorized.' }, 401);
      if (url.pathname === '/api/runtime' && request.method === 'GET') return json(result({}));
      const match = /^\/api\/campaigns\/([A-Za-z0-9_-]{1,80})(?:\/(commands|stream))?$/.exec(url.pathname);
      if (!match) fail(404, 'Not found.');
      const [, id, operation] = match;
      if (!env.CAMPAIGNS || !env.TRIALS) fail(503, 'Durable Object bindings are unavailable.');
      const stub = env.CAMPAIGNS.getByName(campaignName(id));
      if (operation === 'stream' && request.method === 'GET') {
        if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') fail(426, 'A WebSocket upgrade is required.');
        const target = new URL('https://durable.internal/stream');
        if (url.searchParams.has('cursor')) target.searchParams.set('cursor', url.searchParams.get('cursor'));
        // Credentials terminate here; the private binding is the internal trust boundary.
        const headers = new Headers(request.headers);
        headers.delete('authorization');
        return stub.fetch(new Request(target, { method: 'GET', headers }));
      }
      if (!operation && request.method === 'GET') return stub.fetch('https://durable.internal/snapshot');
      if (!operation && request.method === 'POST') {
        const body = await readJson(request);
        return stub.fetch(internalRequest('/initialize', { ...body, id }));
      }
      if (operation === 'commands' && request.method === 'POST') return stub.fetch(internalRequest('/commands', await readJson(request, 96 * 1024)));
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
        for (const frame of frames) this.broadcast?.(frame);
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
  if (!Array.isArray(source.objectives) || source.objectives.length > 16 || !Array.isArray(source.constraints) || source.constraints.length > 64) fail(400, 'Use 1–16 objectives and at most 64 constraints.');
  if (encoder.encode(JSON.stringify(source)).byteLength > 64 * 1024) fail(413, 'The campaign contract is too large.');
  let campaign;
  try { campaign = createResearchCampaign(source, { id: body.id, now }); }
  catch (error) { fail(422, error.message); }
  if (campaign.stop.budgetUsd > 1000000) fail(422, 'The synthetic campaign budget exceeds service capacity.');
  if (campaign.objectives.some(g => !/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(g.metric))) fail(422, 'Objective metric keys must be bounded identifiers.');
  if (campaign.constraints.some(g => !/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(g.metric) || !['<=', '>=', '<', '>', '==', '!=', 'within'].includes(g.operator) || !['string', 'number', 'boolean'].includes(typeof g.value) || (typeof g.value === 'string' && g.value.length > 2048))) fail(422, 'A constraint has an invalid metric, operator or value.');
  if (source.baseline !== undefined && (typeof source.baseline !== 'number' || !Number.isFinite(source.baseline))) fail(422, 'Baseline must be numeric.');
  if (source.baselineMetrics !== undefined && (!isObject(source.baselineMetrics) || Object.keys(source.baselineMetrics).length > 64 || Object.values(source.baselineMetrics).some(value => typeof value !== 'number' || !Number.isFinite(value)))) fail(422, 'Baseline metrics must be a bounded numeric object.');
  const trials = body.trials ?? [];
  if (!Array.isArray(trials) || trials.length > CAMPAIGN_CAPACITY) fail(422, 'Campaign trial capacity exceeded.');
  const seen = new Set(), sequences = new Set();
  for (const trial of trials) {
    if (!isObject(trial) || !/^[A-Za-z0-9_-]{1,160}$/.test(trial.id || '') || trial.campaign !== body.id || seen.has(trial.id)) fail(422, 'Imported trial identities must be unique and belong to the campaign.');
    seen.add(trial.id);
    if (!Number.isSafeInteger(trial.seq) || trial.seq < 1 || sequences.has(trial.seq)) fail(422, 'Imported trial sequences must be unique positive integers.');
    sequences.add(trial.seq);
    if (trial.phase ? !TERMINAL.has(trial.phase) : !Number.isFinite(trial.score)) fail(409, 'Pause local admissions and finish active local trials before initializing the remote campaign.');
    if (!Number.isFinite(trial.cost) || trial.cost < 0 || encoder.encode(JSON.stringify(trial)).byteLength > 64 * 1024) fail(422, 'Imported trial cost or size is invalid.');
  }
  // Only terminal fixture evidence may be imported. Server-owned admission,
  // reservation, lease and execution state is always constructed afresh.
  const metadata = ['baseline', 'baselineMetrics', 'dataset', 'cases', 'holdoutCases', 'contractId', 'datasetVersion', 'harness', 'scorers', 'holdoutDataset', 'holdoutVersion', 'owner', 'icon'];
  for (const key of metadata) if (source[key] !== undefined) campaign[key] = source[key];
  campaign.spent = Number(trials.reduce((sum, trial) => sum + trial.cost, 0).toFixed(4));
  campaign.iterations = trials.length;
  campaign.execution = { enabled: false, startedAt: null, pausedAt: now, stopReason: null, epoch: 1 };
  campaign.status = trials.length ? 'paused' : 'ready';
  campaign.reservations = {};
  campaign.requestIds = {};
  campaign.settled = Object.fromEntries(trials.map(trial => [trial.id, true]));
  return upgradeResearchState({ campaigns: [campaign], trials, events: [], eventLog: [], agents: [], annotations: {}, reviews: {} }, now);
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
      type: 'event', mode: 'synthetic-prototype', cursor,
      event: added.at(-1) || { type, at: now, campaign: campaign.id, mode: 'synthetic' },
      patch: { campaign: publicCampaign(campaign), trials: changed, ...(changed.length === 1 ? { trial: changed[0] } : {}), agents: state.agents, events: state.events, eventLogAdded: added },
    };
    this.sql.exec('INSERT INTO frames (cursor, body) VALUES (?, ?)', cursor, JSON.stringify(frame));
    this.sql.exec('DELETE FROM frames WHERE cursor <= ?', cursor - EVENT_RETENTION);
    this.pendingFrames.push(frame);
  }
  broadcast(frame) {
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(JSON.stringify(frame)); socket.serializeAttachment({ cursor: frame.cursor }); }
      catch { try { socket.close(1011, 'Reconnect to replay committed events.'); } catch { /* closed */ } }
    }
  }
  enqueueTrial(trial, campaign, kind = 'initialize') {
    // Pin only the evaluator contract and admission-time incumbent. Coordinator
    // reservation maps/frontiers must not grow every cross-object message.
    const runnerCampaign = Object.fromEntries(['id', 'name', 'scope', 'objectives', 'constraints', 'selectionStrategy', 'baseline', 'baselineMetrics', 'bestPrimary', 'bestMetrics', 'swarm', 'execution'].map(key => [key, campaign[key]]));
    this.enqueue(`${kind}:${trial.id}:${campaign.execution.epoch}`, { kind, campaign: runnerCampaign, trial, epoch: campaign.execution.epoch });
  }
  pump(input, now) {
    let state = input;
    for (const trial of input.trials.filter(t => ACTIVE.has(t.phase) && t.leaseExpiresAt <= now)) {
      state = settleTrial(state, { ...trial, phase: 'failed', percent: 100, finishedAt: now, cost: 0, eligible: false, rationale: 'Synthetic runner lease expired; no result was charged.' }, now);
      this.enqueueTrial({ ...trial, phase: 'failed', finishedAt: now }, state.campaigns[0], 'cancel');
    }
    let campaign = state.campaigns[0];
    if (!campaign.execution.enabled) return state;
    for (let i = 0; i < campaign.swarm.maxInFlight; i++) {
      let reason = state.trials.length >= CAMPAIGN_CAPACITY ? 'Service capacity reached (5,000 stored trials); create a new campaign to continue.' : null;
      let admitted;
      if (!reason) {
        const serial = (this.read('admissionSerial') || 0) + 1;
        admitted = admitTrial(state, campaign.id, { now, requestId: `runtime:${campaign.execution.epoch}:${serial}` });
        reason = admitted.reason;
        if (admitted.trial) { this.write('admissionSerial', serial); state = admitted.state; campaign = state.campaigns[0]; this.enqueueTrial(admitted.trial, campaign); continue; }
      }
      if (reason && !['Concurrency limit reached', 'All agents are occupied'].includes(reason) && !state.trials.some(t => ACTIVE.has(t.phase))) {
        state = structuredClone(state);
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
      if (request.method === 'GET' && url.pathname === '/stream') return this.stream(request);
      if (request.method !== 'POST') fail(404, 'Not found.');
      const body = await readJson(request);
      if (url.pathname === '/initialize') {
        const next = validateCampaignInput(body, Date.now());
        const created = await this.mutate(() => {
          if (this.read('state')) return false;
          this.persist(null, next, 'campaign.initialized');
          return true;
        });
        return json({ ...this.snapshot(), created }, created ? 201 : 200);
      }
      if (url.pathname === '/commands') return json(await this.command(body));
      if (url.pathname === '/trial-update') return json(await this.trialUpdate(body));
      fail(404, 'Not found.');
    } catch (error) { return errorResponse(error); }
  }
  async command(body) {
    if (!['start', 'pause', 'stop', 'step', 'configure'].includes(body.action) || typeof body.idempotencyKey !== 'string' || !KEY.test(body.idempotencyKey)) fail(422, 'Use a supported action and a 1–128 character idempotency key.');
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify({ action: body.action, contract: body.contract ?? null })));
    const requestHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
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
      let state = original, reason = null;
      if (body.action === 'configure') {
        if (original.trials.some(trial => ACTIVE.has(trial.phase))) fail(409, 'Pause admissions and let active trials finish before changing the contract.');
        const checked = validateCampaignInput({ id, campaign: body.contract }, now).campaigns[0];
        const configured = applyContractChange(original, id, checked.optimization, now);
        if (configured.forked) fail(409, 'Create a new campaign for a changed evaluation contract.');
        state = configured.state;
      } else if (body.action === 'step') {
        if (state.trials.length >= CAMPAIGN_CAPACITY) reason = 'Service capacity reached (5,000 stored trials).';
        else {
          const admission = admitTrial(state, id, { now, requestId: `command:${body.idempotencyKey}`, forceStep: true });
          state = admission.state; reason = admission.reason;
          if (admission.trial) this.enqueueTrial(admission.trial, state.campaigns[0]);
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
      const record = { action: body.action, idempotencyKey: body.idempotencyKey, requestHash, replayed: false, reason, acceptedAt: now, cursor: this.read('cursor') || 0 };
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
      const stub = this.env.TRIALS.getByName(trialName(payload.trial.campaign, payload.trial.id));
      const request = internalRequest(payload.kind === 'cancel' ? '/cancel' : '/initialize', payload);
      return stub.fetch(new Request(request, { signal }));
    });
  }
  stream(request) {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') fail(426, 'A WebSocket upgrade is required.');
    this.snapshot();
    if (this.ctx.getWebSockets().length >= 256) fail(429, 'Campaign stream connection capacity reached.');
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    this.sendReplay(server, new URL(request.url).searchParams.get('cursor'));
    return new Response(null, { status: 101, webSocket: client });
  }
  sendReplay(socket, rawCursor) {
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
    socket.serializeAttachment({ cursor: current });
  }
  webSocketMessage(socket, message) {
    try {
      if (typeof message !== 'string' || encoder.encode(message).byteLength > 2048) { socket.close(1008, 'Only small read-only stream messages are supported.'); return; }
      const body = JSON.parse(message);
      if (body.type === 'ping') socket.send(JSON.stringify({ type: 'pong', cursor: this.read('cursor') || 0, mode: 'synthetic-prototype' }));
      else if (body.type === 'resume') this.sendReplay(socket, body.cursor);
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
    if (data && ACTIVE.has(data.trial.phase)) {
      const next = [3000, 9000, 12000].map(delta => data.trial.startedAt + delta).find(at => at > (data.lastAdvancedAt || data.trial.startedAt));
      if (next) deadlines.push(next);
    }
    const valid = deadlines.filter(Number.isFinite);
    return valid.length ? Math.min(...valid) : null;
  }
  queueUpdate(data, now) {
    // Keep at most one undelivered progress snapshot. Version fencing protects
    // against an already-sent older snapshot arriving after this one.
    this.sql.exec('DELETE FROM outbox');
    this.enqueue(`update:${data.trial.leaseEpoch}:${data.version}`, { campaignId: data.trial.campaign, trial: data.trial, version: data.version }, now);
  }
  async fetch(request) {
    try {
      const path = new URL(request.url).pathname;
      if (request.method !== 'POST' || !['/initialize', '/cancel'].includes(path)) fail(404, 'Not found.');
      const body = await readJson(request);
      if (!isObject(body.trial) || !isObject(body.campaign) || body.trial.campaign !== body.campaign.id || !Number.isSafeInteger(body.epoch) || body.epoch < 1) fail(422, 'Invalid internal trial command.');
      const response = await this.mutate(() => {
        const current = this.read('trial');
        if (current && (current.trial.id !== body.trial.id || current.trial.campaign !== body.trial.campaign)) fail(409, 'Trial object identity is immutable.');
        const fence = this.read('fence') || 0;
        if (path === '/cancel') {
          if (body.epoch < fence) return result({ accepted: false, reason: 'Fenced cancellation.' });
          this.write('fence', body.epoch);
          // A tombstone also fences initialization that was delayed in transit.
          this.write('cancelledEpoch', Math.max(this.read('cancelledEpoch') || 0, body.trial.leaseEpoch));
          this.sql.exec('DELETE FROM outbox');
          if (current) this.write('trial', { ...current, trial: { ...current.trial, phase: body.trial.phase === 'failed' ? 'failed' : 'cancelled', finishedAt: Date.now(), percent: 100 } });
          return result({ accepted: true });
        }
        if (body.trial.leaseEpoch !== body.epoch || body.epoch < fence || body.epoch <= (this.read('cancelledEpoch') || 0)) return result({ accepted: false, reason: 'Fenced initialization.' });
        if (current) return result({ accepted: true, replayed: true, phase: current.trial.phase });
        if (!ACTIVE.has(body.trial.phase) || !Number.isFinite(body.trial.startedAt) || !Number.isFinite(body.trial.leaseExpiresAt)) fail(422, 'Invalid admitted trial.');
        const data = { trial: body.trial, campaign: body.campaign, version: 1, lastAdvancedAt: body.trial.startedAt };
        this.write('fence', body.epoch);
        this.write('trial', data);
        this.queueUpdate(data, Date.now());
        return result({ accepted: true, replayed: false, phase: data.trial.phase });
      });
      return json(response);
    } catch (error) { return errorResponse(error); }
  }
  async alarm() {
    await this.mutate(() => {
      const data = this.read('trial');
      if (!data || !ACTIVE.has(data.trial.phase)) return;
      const now = Date.now();
      const next = advanceTrialRecord(data.trial, data.campaign, now);
      if (JSON.stringify(next) === JSON.stringify(data.trial)) return;
      data.trial = next;
      data.version += 1;
      data.lastAdvancedAt = now;
      this.write('trial', data);
      this.queueUpdate(data, now);
    });
    await this.flushOutbox((payload, signal) => {
      const stub = this.env.CAMPAIGNS.getByName(campaignName(payload.campaignId));
      return stub.fetch(new Request(internalRequest('/trial-update', { trial: payload.trial, version: payload.version }), { signal }));
    });
  }
}
