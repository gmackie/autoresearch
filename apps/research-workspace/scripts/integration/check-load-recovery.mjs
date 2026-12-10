// Bounded contention/recovery smoke, not a production throughput or cost claim.
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { build } from 'esbuild';
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from 'miniflare';
import { createBenchmarkCampaignInput } from '../../src/scientific-contract.js';
import { projectPath, tempDirectory, compatibilityDate, waitUntil } from './helpers.mjs';

const directory = await tempDirectory('autoresearch-load-recovery-');
const bundle = await build({ entryPoints: [projectPath('backend/worker.js')], bundle: true, write: false, format: 'esm', platform: 'browser', external: ['cloudflare:workers'], target: 'es2022' });
const token = crypto.randomUUID() + crypto.randomUUID();
const options = { ...convertV4MiniflareOptions({ name: 'load-recovery', modules: true, script: bundle.outputFiles[0].text, compatibilityDate, cf: false, bindings: { RESEARCH_SERVICE_TOKEN: token }, durableObjects: { WORKSPACES: { className: 'WorkspaceDO', useSQLite: true }, CAMPAIGNS: { className: 'CampaignDO', useSQLite: true }, TRIALS: { className: 'TrialDO', useSQLite: true }, DELIVERIES: { className: 'DeliveryDO', useSQLite: true } }, resourcePersistencePath: directory, log: new Log(LogLevel.ERROR), outboundService: () => new Response('External requests disabled', { status: 503 }) }), enableDevRegistry: false };
const owners = Array.from({ length: 6 }, (_, i) => `smoke-owner-${i + 1}`);
const campaigns = owners.flatMap(owner => [1, 2].map(index => ({ owner, id: `bounded-${index}` })));
let mf; const sockets = [], frames = new Map(), workspaceIds = new Map(), timings = [];
async function api(owner, path, body, selectedWorkspace) {
  const start = performance.now();
  const response = await mf.dispatchFetch(`http://localhost/api${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}`, 'x-research-actor': owner, ...(selectedWorkspace ? { 'x-research-workspace': selectedWorkspace } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const value = await response.json(); timings.push(performance.now() - start); return { status: response.status, body: value };
}
try {
  mf = new Miniflare(options);
  await Promise.all(owners.map(async owner => {
    const snapshot = await api(owner, '/workspace'); assert.equal(snapshot.status, 200); workspaceIds.set(owner, snapshot.body.workspace.id);
    const stream = await mf.dispatchFetch('http://localhost/api/workspace/stream', { headers: { authorization: `Bearer ${token}`, 'x-research-actor': owner, upgrade: 'websocket' } });
    assert.equal(stream.status, 101); const events = []; frames.set(owner, events); stream.webSocket.addEventListener('message', event => events.push(JSON.parse(event.data))); stream.webSocket.accept(); sockets.push(stream.webSocket);
  }));
  const started = performance.now();
  await Promise.all(campaigns.map(async ({ owner, id }) => {
    const definition = createBenchmarkCampaignInput({ name: `${owner} ${id}`, stop: { maxIterations: 2, budgetUsd: 1, maxMinutes: 2 }, swarm: { mode: 'parallel', agents: 2, maxInFlight: 2 } });
    const created = await api(owner, `/campaigns/${id}`, { campaign: definition }); assert.equal(created.status, 201, JSON.stringify(created.body));
    const run = await api(owner, `/campaigns/${id}/commands`, { action: 'start', idempotencyKey: 'start-once' }); assert.equal(run.status, 200);
    // The concurrent duplicate must not create another pair of trials.
    const duplicate = await api(owner, `/campaigns/${id}/commands`, { action: 'start', idempotencyKey: 'start-once' }); assert.equal(duplicate.body.command.replayed, true);
  }));
  let snapshots = [];
  await waitUntil(async () => {
    snapshots = await Promise.all(campaigns.map(({ owner, id }) => api(owner, `/campaigns/${id}`)));
    return snapshots.every(value => value.status === 200 && value.body.state.trials.length === 2 && value.body.state.trials.every(trial => ['completed', 'failed'].includes(trial.phase)));
  }, 'Bounded measured workload did not settle.', 45000);
  for (const snapshot of snapshots) {
    assert.ok(snapshot.body.state.trials.every(trial => trial.phase === 'completed' && trial.mode === 'measured' && trial.receipt.candidateDigest === trial.candidate.digest));
    assert.equal(snapshot.body.state.campaigns[0].reservedUsd, 0); assert.equal(snapshot.body.state.campaigns[0].spent, 0); assert.equal(snapshot.body.state.campaigns[0].execution.enabled, false);
  }
  const workloadMs = performance.now() - started;
  await waitUntil(() => owners.every(owner => frames.get(owner).some(frame => frame.event?.type === 'campaign.projected')), 'Workspace events did not arrive.', 10000);
  for (const owner of owners) {
    const events = frames.get(owner).filter(frame => frame.type === 'workspace.event');
    assert.ok(events.every((frame, index) => frame.event.workspaceId === workspaceIds.get(owner) && (index === 0 || frame.cursor > events[index - 1].cursor)));
  }
  assert.equal((await api(owners[1], '/workspace', undefined, workspaceIds.get(owners[0]))).status, 403);
  for (const socket of sockets) socket.close(); sockets.length = 0;
  await mf.dispose(); mf = new Miniflare(options);
  for (const { owner, id } of campaigns) {
    const restored = await api(owner, `/campaigns/${id}`); assert.equal(restored.status, 200); assert.equal(restored.body.state.trials.length, 2);
    assert.ok(restored.body.state.trials.every(trial => trial.receipt && trial.phase === 'completed'));
  }
  const sorted = [...timings].sort((a, b) => a - b), p95 = sorted[Math.ceil(sorted.length * .95) - 1];
  console.log(JSON.stringify({ ok: true, runtime: 'workerd', workload: { workspaces: owners.length, campaigns: campaigns.length, measuredTrials: campaigns.length * 2, concurrentLanesPerCampaign: 2, workspaceStreams: owners.length }, checks: ['concurrent scoped admission', 'duplicate command burst', 'complete measured receipts', 'monotonic isolated workspace feeds', 'cross-workspace denial', 'full process restart'], elapsedWorkloadMs: Math.round(workloadMs), apiSamples: timings.length, observedLocalApiP95Ms: Math.round(p95), interpretation: 'Bounded local smoke only; no production SLO, throughput, or invoice claim.', compatibilityDate, externalRequests: 'disabled' }));
} finally { sockets.forEach(socket => { try { socket.close(); } catch {} }); try { await mf?.dispose(); } finally { await rm(directory, { recursive: true, force: true }); } }
