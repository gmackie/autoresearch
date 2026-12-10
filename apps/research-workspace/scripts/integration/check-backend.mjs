// Isolated source verification; does not contact the deployed research service.
import assert from 'node:assert/strict';
import { buildBackendModules, writeBackendModules } from '../build-backend.mjs';
import { tempDirectory } from './helpers.mjs';
import { rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { personalWorkspaceId, campaignName, trialName } from '../../backend/auth.js';
import { DatabaseSync } from 'node:sqlite';
import { timingSafeEqual } from 'node:crypto';
import { createDefaultGoalContract } from '../../src/goal-catalog.js';

const originalTimingSafeEqual = crypto.subtle.timingSafeEqual;
const originalDateNow = Date.now;
crypto.subtle.timingSafeEqual = (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b));
const buildDirectory=await tempDirectory('autoresearch-node-backend-');
const built=await buildBackendModules({outdir:buildDirectory,external:[],plugins:[{name:'fake-durable-base',setup(build){build.onResolve({filter:/^cloudflare:workers$/},()=>({path:'durable-base',namespace:'fake'}));build.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:'export class DurableObject { constructor(ctx,env){this.ctx=ctx;this.env=env;} }',loader:'js'}));}}]});
await writeBackendModules(built);
const {default:worker,CampaignDO,TrialDO,WorkspaceDO,DeliveryDO}=await import(pathToFileURL(built.modules[0].path).href);
const actor='isolated-backend-user',workspaceId=await personalWorkspaceId(actor);
let now = 1800000000000;
Date.now = () => now;
const contexts = [];
let failures = 0, duplicateDeliveries = 0;
class Storage {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.alarmAt = null;
    this.sql = { exec: (query, ...args) => {
      const rows = this.db.prepare(query).all(...args);
      return { toArray: () => rows, one:()=>{if(rows.length!==1)throw new Error('Expected one row');return rows[0];}, [Symbol.iterator]: () => rows[Symbol.iterator]() };
    } };
  }
  async getAlarm() { return this.alarmAt; }
  async setAlarm(value) { this.alarmAt = value; }
  async deleteAlarm() { this.alarmAt = null; }
  transactionSync(callback) {
    this.db.exec('BEGIN');
    try { const value = callback(); this.db.exec('COMMIT'); return value; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}
class Context {
  constructor() { this.storage = new Storage(); this.locked = false; this.queue = Promise.resolve(); this.pending = new Set(); this.sockets = []; contexts.push(this); }
  blockConcurrencyWhile(callback) {
    const task = this.queue.then(async () => { this.locked = true; try { return await callback(); } finally { this.locked = false; } });
    this.queue = task.catch(() => {});
    return task;
  }
  waitUntil(promise) { this.pending.add(promise); promise.finally(()=>this.pending.delete(promise)); }
  getWebSockets() { return this.sockets; }
  acceptWebSocket(socket) { this.sockets.push(socket); }
}
const env = { RESEARCH_SERVICE_TOKEN: 'a-long-synthetic-test-service-token-not-a-real-secret' };
function namespace(Class) {
  const instances = new Map();
  return {
    instances,
    getByName(name) {
      if (!instances.has(name)) {
        const ctx = new Context();
        const instance = new Class(ctx, env);
        ctx.instance = instance;
        instances.set(name, instance);
      }
      return new Proxy({ fetch: async input => {
        assert.equal(contexts.some(ctx => ctx.locked), false, 'cross-DO fetch must be outside local concurrency blocks');
        if (failures > 0) { failures--; return new Response('retry', { status: 503 }); }
        const request = typeof input === 'string' ? new Request(input) : input;
        if (duplicateDeliveries > 0 && request.method === 'POST') {
          duplicateDeliveries--;
          await instances.get(name).fetch(request.clone());
        }
        return instances.get(name).fetch(request);
      } },{get(target,key){if(key in target)return target[key];if(typeof instances.get(name)[key]==='function')return(...args)=>instances.get(name)[key](...args);}});
    },
  };
}
env.WORKSPACES = namespace(WorkspaceDO);
env.DELIVERIES = namespace(DeliveryDO);
env.CAMPAIGNS = namespace(CampaignDO);
env.TRIALS = namespace(TrialDO);
async function api(path, body, options = {}) {
  const headers = { authorization: `Bearer ${env.RESEARCH_SERVICE_TOKEN}`, 'X-Research-Actor':actor, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...options.headers };
  const response = await worker.fetch(new Request(`https://test.invalid${path}`, { method: body === undefined ? 'GET' : 'POST', headers, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) }), options.env || env);
  return { status: response.status, body: await response.json() };
}
async function drain(until) {
  let loops = 0;
  while (true) {
    await Promise.all(contexts.flatMap(ctx=>[...ctx.pending]));
    const due = contexts.filter(ctx => ctx.storage.alarmAt !== null && ctx.storage.alarmAt <= until).sort((a,b) => a.storage.alarmAt - b.storage.alarmAt)[0];
    if (!due) break;
    assert.ok(++loops < 3000, 'alarm scheduler should converge without a tight loop');
    now = Math.max(now, due.storage.alarmAt);
    due.storage.alarmAt = null;
    await due.instance.alarm();
  }
  now = until;
}
const contract = (patch = {}) => {
  const c = createDefaultGoalContract({ name: 'Synthetic runtime check', description: 'Check durable admissions and updates.' });
  c.stop = { ...c.stop, maxIterations: 3, budgetUsd: 10 };
  return { ...c, ...patch };
};
const command = (id, action, key, rest = {}) => api(`/api/campaigns/${id}/commands`, { action, idempotencyKey: key, ...rest });

try {
assert.equal((await api('/health', undefined, { headers: { authorization: '' } })).status, 200);
assert.equal((await api('/api/runtime', undefined, { headers: { authorization: 'Bearer wrong' } })).status, 401);
assert.equal((await api('/api/runtime', undefined, { env: { ...env, RESEARCH_SERVICE_TOKEN: '' } })).status, 503);
assert.equal((await api('/api/trials/bypass', {})).status, 404);
assert.equal((await api('/api/campaigns/check/trial-update', {})).status, 404);
assert.equal((await api('/api/runtime')).body.runtime.realEvaluations, true);
assert.equal((await api('/api/campaigns/oversized', ' '.repeat(512 * 1024 + 1))).status, 413);
assert.equal((await api('/api/campaigns/proto', '{"__proto__":{}}')).status, 400);

let response = await api('/api/campaigns/check', { campaign: contract() });
assert.equal(response.status, 201);
assert.equal(response.body.state.campaigns[0].execution.enabled, false);
assert.equal(response.body.state.campaigns[0].stop.maxIterations, 3);
assert.equal((await api('/api/campaigns/check', { campaign: contract() })).body.created, false);

response = await command('check', 'step', 'manual-1');
assert.equal(response.status, 200);
assert.equal(response.body.state.trials.length, 1, 'paused manual step admits exactly one trial');
assert.equal(response.body.state.campaigns[0].reservedUsd, 0.78);
const startAt = now;
duplicateDeliveries = 3;
failures = 2;
await drain(startAt + 15000);
response = await api('/api/campaigns/check');
assert.equal(response.body.state.trials.length, 1);
assert.equal(response.body.state.trials[0].phase, 'completed');
assert.ok(response.body.state.campaigns[0].spent > 0);
assert.equal(response.body.state.campaigns[0].reservedUsd, 0);
const charged = response.body.state.campaigns[0].spent;
response = await command('check', 'step', 'manual-1');
assert.equal(response.body.command.replayed, true);
assert.equal(response.body.state.trials.length, 1);
assert.equal(response.body.state.campaigns[0].spent, charged);
assert.equal((await command('check', 'stop', 'manual-1')).status, 409);

response = await command('check', 'configure', 'configure-1', { contract: contract({ stop: { ...contract().stop, maxIterations: 4 } }) });
assert.equal(response.status, 200);
assert.equal(response.body.state.campaigns[0].stop.maxIterations, 4);
const changed = contract(); changed.objectives[0].metric = 'changed_metric';
assert.equal((await command('check', 'configure', 'configure-bad', { contract: changed })).status, 409);
const changedAgain = contract(); changedAgain.name = 'Another name';
assert.equal((await command('check', 'configure', 'configure-1', { contract: changedAgain })).status, 409);

response = await command('check', 'start', 'start-1');
assert.equal(response.body.state.campaigns[0].execution.enabled, true);
assert.equal((await command('check', 'configure', 'configure-active', { contract: contract() })).status, 409);
await drain(now + 60000);
response = await api('/api/campaigns/check');
assert.equal(response.body.state.trials.length, 4);
assert.equal(response.body.state.campaigns[0].execution.enabled, false);
assert.equal(response.body.state.campaigns[0].execution.stopReason, 'Iteration limit reached');
assert.ok(response.body.state.trials.every(t => t.phase === 'completed'));
assert.equal(response.body.state.campaigns[0].reservedUsd, 0);

const swarmContract = contract({ stop: { ...contract().stop, maxIterations: null, budgetUsd: 2 }, swarm: { mode: 'parallel', agents: 4, maxInFlight: 4, strategy: 'hill-climb' } });
await api('/api/campaigns/swarm', { campaign: swarmContract });
response = await command('swarm', 'start', 'swarm-start');
assert.equal(response.body.state.trials.length, 2, 'atomic reservations prevent 4-way admission beyond a $2 budget');
assert.equal(response.body.state.campaigns[0].stop.maxIterations, null);
assert.equal(response.body.state.campaigns[0].reservedUsd, 1.56);
await drain(now + 60000);
response = await api('/api/campaigns/swarm');
assert.ok(response.body.state.campaigns[0].spent <= 2);
assert.equal(response.body.state.campaigns[0].execution.enabled, false);
assert.equal(response.body.state.campaigns[0].reservedUsd, 0);

await api('/api/campaigns/cancel', { campaign: contract({ swarm: { mode: 'parallel', agents: 2, maxInFlight: 2, strategy: 'hill-climb' } }) });
response = await command('cancel', 'start', 'cancel-start');
const stale = structuredClone(response.body.state.trials[0]);
response = await command('cancel', 'stop', 'cancel-now');
assert.equal(response.body.state.campaigns[0].execution.epoch, 2);
assert.equal(response.body.state.campaigns[0].reservedUsd, 0);
assert.ok(response.body.state.trials.every(t => t.phase === 'cancelled'));
await drain(now + 15000);
const cancelObject = env.CAMPAIGNS.instances.get(campaignName('cancel',workspaceId));
const late = await cancelObject.fetch(new Request('https://durable.internal/trial-update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trial: stale, version: 999 }) }));
assert.equal((await late.json()).accepted, false);
assert.equal(cancelObject.snapshot().state.campaigns[0].spent, 0);

// Reconstruct an instance around the same persisted storage, as on hibernation.
const check = env.CAMPAIGNS.instances.get(campaignName('check',workspaceId));
const restored = new CampaignDO(check.ctx, env);
assert.equal(restored.snapshot().cursor, check.snapshot().cursor);
const socket = { attachment:{actor,workspaceId}, deserializeAttachment(){return this.attachment;}, close(){}, messages: [], send(data) { this.messages.push(JSON.parse(data)); }, serializeAttachment(data) { this.attachment = data; } };
await restored.sendReplay(socket, null);
assert.equal(socket.messages[0].type, 'snapshot');
assert.equal(socket.messages[0].mode, 'durable-workspace');
socket.messages = [];
await restored.sendReplay(socket, restored.snapshot().cursor - 1);
assert.deepEqual(socket.messages.map(m => m.type), ['resume', 'event', 'ready']);
socket.messages = [];
await restored.sendReplay(socket, Number.MAX_SAFE_INTEGER);
assert.equal(socket.messages[0].reset, true);

const imported = contract();
assert.equal((await api('/api/campaigns/import', { campaign: imported, trials: [{ id:'import-1', campaign:'import', seq:1, phase:'running', cost:0 }] })).status, 409);

await api('/api/campaigns/expire', { campaign:contract({ stop:{ ...contract().stop, maxIterations:1 } }) });
await command('expire', 'start', 'start-expire');
failures = 1000;
await drain(now + 91000);
failures = 0;
const expired = await api('/api/campaigns/expire');
assert.equal(expired.body.state.trials[0].phase, 'failed');
assert.equal(expired.body.state.campaigns[0].reservedUsd, 0);
assert.equal(expired.body.state.campaigns[0].spent, 0);

// A failed transaction cannot leak a WebSocket frame or advance its cursor.
const rollbackSocket = { messages:[], send(data) { this.messages.push(data); }, serializeAttachment() {} };
check.ctx.sockets.push(rollbackSocket);
const rollbackCursor = check.snapshot().cursor;
await assert.rejects(check.mutate(() => {
  const original = check.load(), next = structuredClone(original);
  next.campaigns[0].name = 'Must roll back';
  check.persist(original, next, 'test.rollback');
  throw new Error('deliberate transaction rollback');
}));
assert.equal(check.snapshot().cursor, rollbackCursor);
assert.equal(rollbackSocket.messages.length, 0);

await api('/api/campaigns/capacity', { campaign:contract({ stop:{ ...contract().stop, maxIterations:null } }) });
const capacity = env.CAMPAIGNS.instances.get(campaignName('capacity',workspaceId));
await capacity.mutate(() => {
  const original = capacity.load(), next = structuredClone(original);
  next.trials = Array.from({ length:5000 }, (_,index) => ({ id:`capacity-${index+1}`, campaign:'capacity', seq:index+1, phase:'failed', score:null, eligible:false, cost:0 }));
  capacity.persist(original, next, 'test.capacity');
});
const atCapacity = await command('capacity', 'step', 'beyond-capacity');
assert.equal(atCapacity.body.state.trials.length, 5000);
assert.equal(atCapacity.body.state.campaigns[0].stop.maxIterations, null);
assert.match(atCapacity.body.command.reason, /Service capacity/);
console.log(JSON.stringify({ ok:true, checks:'auth, body limits, identity, manual step, idempotency, configure, fake alarms, retry/duplicate dispatch, budget reservations, swarm, optional iteration cap, cancellation fence, reconstruction and replay', campaignObjects:env.CAMPAIGNS.instances.size, trialObjects:env.TRIALS.instances.size }));

} finally {
  Date.now = originalDateNow;
  if (originalTimingSafeEqual === undefined) delete crypto.subtle.timingSafeEqual;
  else crypto.subtle.timingSafeEqual = originalTimingSafeEqual;
  for (const ctx of contexts) ctx.storage.db.close();
  await rm(buildDirectory,{recursive:true,force:true});
}
