import { DurableObject } from 'cloudflare:workers';
import { canonicalJson, createArtifact, hashArtifact } from '../src/scientific-contract.js';
import { verifyRepositoryWorkload, verifyRepositoryCandidate } from '../src/repository-contract.js';
import { planRepositoryGroup, resolveRepositoryGroup, repositoryBest } from '../src/repository-search.js';
import { explainObjectiveComparison } from '../src/research-engine.js';
import { prepareRepositoryInput, candidateForProposal, repositoryRuntimeCapabilities, repositoryEnvironment, REPOSITORY_RUNTIME_LIMITS, assertRepositoryAssignmentSize } from './repository-inputs.js';
import { projectRepositoryRun } from './repository-projection.js';
import { createRepositoryAssignment, verifyRepositoryAssignment, verifyRepositoryResult } from '../runner/protocol.js';
import { installedWorkerdProfile, evaluateRepositoryAssignment } from '../runner/profile.js';
import { createCloudflareIsolateFactory } from '../runner/cloudflare-loader.js';
import { createDeliveryIntent, MAX_DELIVERY_INTENT_BYTES } from './delivery.js';
import { internalRequest, workspaceName } from './auth.js';

const ID = /^[A-Za-z0-9_-]{1,80}$/, KEY = /^[A-Za-z0-9_.:-]{1,128}$/;
const terminal = status => ['completed', 'failed', 'cancelled'].includes(status);
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const requireValue = (condition, status, message) => { if (!condition) fail(status, message); };
export const repositoryCampaignName = (workspaceId, id) => `workspace:${workspaceId}:repository:${id}`;
export const repositoryTrialName = (workspaceId, campaignId, key) => `workspace:${workspaceId}:repository:${campaignId}:trial:${key}`;
const safeError = error => error?.status ? error.message : 'Repository operation failed; retry the same request identity.';
async function bodyOf(request) {
  requireValue(request.headers.get('content-type')?.includes('application/json'), 415, 'Use application/json.');
  const reader = request.body?.getReader(); requireValue(reader, 400, 'A JSON object is required.');
  const chunks = []; let length = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; length += value.byteLength; if (length > REPOSITORY_RUNTIME_LIMITS.requestBytes) { await reader.cancel(); fail(413, 'Repository input exceeds 3 MiB.'); } chunks.push(value); } } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let body; try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { fail(400, 'Invalid JSON.'); }
  requireValue(body && typeof body === 'object' && !Array.isArray(body), 400, 'A JSON object is required.');
  const walk = (value, depth = 0) => { requireValue(depth <= 24, 400, 'Repository input is too deeply nested.'); if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) { requireValue(!['__proto__', 'prototype', 'constructor'].includes(key), 400, 'Unsupported object key.'); walk(child, depth + 1); } };
  walk(body); return body;
}

class RepositoryStore extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.ctx = ctx; this.env = env; this.sql = ctx.storage.sql; this.sql.exec('CREATE TABLE IF NOT EXISTS repository_documents (key TEXT PRIMARY KEY,body TEXT NOT NULL)'); }
  read(key) { const row = this.sql.exec('SELECT body FROM repository_documents WHERE key=?', key).toArray()[0]; return row ? JSON.parse(row.body) : null; }
  write(key, value) { const body = JSON.stringify(value); requireValue(new TextEncoder().encode(body).byteLength <= REPOSITORY_RUNTIME_LIMITS.documentBytes, 413, 'Repository durable document exceeds the 6 MiB storage limit. Reduce the source, workload or mutation domain.'); this.sql.exec('INSERT INTO repository_documents(key,body) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body', key, body); }
  remove(key) { this.sql.exec('DELETE FROM repository_documents WHERE key=?', key); }
}

/** One isolated code execution per immutable assignment. Network and bindings are absent in candidate isolates. */
export class RepositoryTrialDO extends RepositoryStore {
  async fetch(request) {
    try {
      const path = new URL(request.url).pathname;
      if (request.method === 'GET' && path === '/snapshot') { const state = this.read('state'); requireValue(state, 404, 'Repository assignment not found.'); return json({ ok: true, ...state, ...(terminal(state.status) ? this.read('result') || {} : {}) }); }
      requireValue(request.method === 'POST', 405, 'Method not allowed.'); const body = await bodyOf(request);
      if (path === '/initialize') {
        const assignment = body.assignment; await verifyRepositoryAssignment(assignment);
        requireValue(KEY.test(body.jobKey || ''), 422, 'Invalid repository job identity.');
        const profile = await installedWorkerdProfile({ entrypoint: assignment.contract.profile.entrypoint, environment: repositoryEnvironment(this.env) });
        requireValue(profile.digest === assignment.contract.profile.digest, 409, 'The installed repository evaluator differs from the pinned contract.');
        await verifyRepositoryWorkload(assignment.contract.workload, body.fixtures);
        requireValue(typeof this.env.REPOSITORY_LOADER?.get === 'function', 503, 'The isolated Worker Loader is unavailable.');
        await this.ctx.storage.setAlarm(Date.now() + 1);
        this.ctx.storage.transactionSync(() => {
          const prior = this.read('state'); if (prior) { requireValue(prior.assignmentDigest === assignment.digest && prior.jobKey === body.jobKey, 409, 'This trial already contains a different immutable assignment.'); return; }
          this.write('assignment', assignment); this.write('fixtures', body.fixtures);
          this.write('state', { jobKey: body.jobKey, assignmentId: assignment.id, assignmentDigest: assignment.digest, workspaceId: assignment.workspaceId, campaignId: assignment.campaignId, trialId: assignment.trialId, split: assignment.split, status: 'queued', phase: 'queued', createdAt: Date.now(), updatedAt: Date.now(), lease: null, error: null });
        });
        return json({ ok: true, status: this.read('state').status, assignmentDigest: assignment.digest });
      }
      if (path === '/cancel') {
        const state = this.read('state'); requireValue(state && state.assignmentDigest === body.assignmentDigest, 409, 'Cancellation must identify the admitted assignment.');
        if (!terminal(state.status)) { this.abort?.abort(); state.status = 'cancelled'; state.phase = 'cancelled'; state.lease = null; state.updatedAt = Date.now(); state.finishedAt = Date.now(); this.write('state', state); this.write('notify', true); await this.ctx.storage.setAlarm(Date.now() + 1); }
        return json({ ok: true, status: state.status });
      }
      fail(404, 'Not found.');
    } catch (error) { return json({ ok: false, error: safeError(error) }, error.status || 422); }
  }
  async notify() {
    const state = this.read('state'); if (!state || !this.env.REPOSITORY_CAMPAIGNS) return false;
    try { const response = await this.env.REPOSITORY_CAMPAIGNS.getByName(repositoryCampaignName(state.workspaceId, state.campaignId)).fetch(internalRequest('/trial-update', { jobKey: state.jobKey, assignmentDigest: state.assignmentDigest, status: state.status, phase: state.phase })); if (!response.ok) return false; this.remove('notify'); return true; } catch { return false; }
  }
  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + 60000);
    let state = this.read('state'); if (!state) { await this.ctx.storage.deleteAlarm(); return; }
    if (state.status === 'running') {
      if (state.lease?.expiresAt > Date.now()) { await this.ctx.storage.setAlarm(state.lease.expiresAt); return; }
      state.status = 'failed'; state.phase = 'interrupted'; state.error = 'The isolated execution lease ended without a durable result. No automatic duplicate execution was admitted.'; state.finishedAt = Date.now(); state.lease = null; this.write('state', state); this.write('notify', true);
    }
    if (state.status === 'queued') {
      const assignment = this.read('assignment');
      if (Date.now() >= assignment.deadline) { state.status = 'failed'; state.phase = 'expired'; state.error = 'The admitted execution deadline elapsed before work started.'; state.finishedAt = Date.now(); this.write('state', state); this.write('notify', true); }
      else {
        const token = crypto.randomUUID(); state.status = 'running'; state.phase = 'building'; state.updatedAt = Date.now(); state.lease = { token, expiresAt: Math.min(assignment.deadline, Date.now() + REPOSITORY_RUNTIME_LIMITS.maxRuntimeMs) }; this.write('state', state);
        await this.ctx.storage.setAlarm(state.lease.expiresAt); this.abort = new AbortController();
        const timer = setTimeout(() => this.abort?.abort(), Math.max(1, state.lease.expiresAt - Date.now()));
        let outcome, failure;
        try {
          const profile = await installedWorkerdProfile({ entrypoint: assignment.contract.profile.entrypoint, environment: repositoryEnvironment(this.env) });
          outcome = await evaluateRepositoryAssignment(assignment, { profile, fixtures: this.read('fixtures'), createIsolate: createCloudflareIsolateFactory(this.env, { compatibilityDate: repositoryEnvironment(this.env).compatibilityDate }), signal: this.abort.signal,
            onProgress: async progress => { const current = this.read('state'); if (current?.lease?.token !== token) throw new Error('Execution lease was fenced.'); current.phase = progress.phase; current.repeat = progress.repeat; current.warmup = progress.warmup; current.updatedAt = Date.now(); this.write('state', current); this.write('notify', true); await this.notify(); } });
          requireValue(new TextEncoder().encode(JSON.stringify(outcome)).byteLength <= REPOSITORY_RUNTIME_LIMITS.documentBytes, 413, 'Repository evaluation evidence exceeds the 6 MiB durable document limit. Reduce repetitions or candidate output before preparing a new experiment.');
          await verifyRepositoryResult(assignment, outcome.result, outcome.receipt);
        } catch (error) { failure = error; } finally { clearTimeout(timer); this.abort = null; }
        this.ctx.storage.transactionSync(() => {
          const current = this.read('state'); if (current?.lease?.token !== token || current.status !== 'running') return;
          if (current.lease.expiresAt <= Date.now()) failure = new Error('The execution lease elapsed before the verified result was durably committed.');
          current.status = outcome && !failure ? 'completed' : 'failed'; current.phase = current.status; current.updatedAt = Date.now(); current.finishedAt = Date.now(); current.lease = null;
          if (failure) current.error = String(failure.message || 'Isolated execution failed.').slice(0, 2048);
          if (outcome && !failure) this.write('result', outcome);
          this.write('state', current); this.write('notify', true);
        });
      }
    }
    const notified = await this.notify(); if (notified || !this.read('notify')) await this.ctx.storage.deleteAlarm(); else await this.ctx.storage.setAlarm(Date.now() + 2000);
  }
}

/** Repository search has its own immutable contract and namespace; retrieval history is unchanged. */
export class RepositoryCampaignDO extends RepositoryStore {
  constructor(ctx, env) { super(ctx, env); this.sql.exec('CREATE TABLE IF NOT EXISTS repository_events (cursor INTEGER PRIMARY KEY,body TEXT NOT NULL)'); this.sql.exec('CREATE TABLE IF NOT EXISTS repository_commands (key TEXT PRIMARY KEY,hash TEXT NOT NULL)'); }
  material() { const value = this.read('material'); requireValue(value, 404, 'Repository experiment not found.'); return value; }
  snapshot() { const state = this.read('state'); requireValue(state, 404, 'Repository experiment not found.'); return { ok: true, run: projectRepositoryRun(state, this.material(), this.env), cursor: state.sequence }; }
  persist(state, type, details = {}) {
    state.sequence++; state.updatedAt = Date.now(); this.write('state', state);
    const event = { schema: 'autoresearch.repository-event.v1', id: `${state.id}:${state.sequence}`, cursor: state.sequence, type, at: state.updatedAt, ...details };
    this.sql.exec('INSERT INTO repository_events(cursor,body) VALUES(?,?)', state.sequence, JSON.stringify(event)); this.sql.exec('DELETE FROM repository_events WHERE cursor<=?', state.sequence - REPOSITORY_RUNTIME_LIMITS.eventRetention);
    this.write('projection', { cursor: state.sequence }); this.write('broadcast', event);
  }
  async flush() {
    const state = this.read('state'); if (!state) return;
    if (this.read('projection') && this.env.WORKSPACES) {
      try { const run = this.snapshot().run; const response = await this.env.WORKSPACES.getByName(workspaceName(state.workspaceId)).fetch(internalRequest('/repository-project', { workspaceId: state.workspaceId, cursor: state.sequence, run: { id: run.id, name: run.name, status: run.status, sequence: run.sequence, updatedAt: run.updatedAt, createdAt: run.createdAt, summary: run.summary, statistics: run.statistics } })); if (response.ok && this.read('projection')?.cursor <= state.sequence) this.remove('projection'); } catch { /* Durable retry below. */ }
    }
    const event = this.read('broadcast');
    if (event) {
      const frame = JSON.stringify({ type: 'repository.event', event, ...this.snapshot() });
      for (const socket of this.ctx.getWebSockets()) {
        try { const access = socket.deserializeAttachment(); const response = await this.env.WORKSPACES.getByName(workspaceName(state.workspaceId)).fetch(internalRequest('/authorize', { actor: access.actor, required: 'viewer' })); if (!response.ok) { socket.send(JSON.stringify({ type: 'access.revoked' })); socket.close(1008, 'Workspace access removed'); } else socket.send(frame); } catch { try { socket.close(1011, 'Stream unavailable'); } catch {} }
      }
      if (this.read('broadcast')?.cursor === event.cursor) this.remove('broadcast');
    }
  }
  async schedule(delay = 1000) {
    const state = this.read('state');
    if (state && (state.enabled || state.jobs.some(job => !terminal(job.status)) || this.read('projection') || this.read('broadcast') || state.handoffPending || state.handoff && !['succeeded','failed','cancelled','blocked','attention'].includes(state.handoff.status))) await this.ctx.storage.setAlarm(Date.now() + delay); else await this.ctx.storage.deleteAlarm();
  }
  async fetch(request) {
    try {
      const url = new URL(request.url);
      if (request.method === 'GET') {
        if (url.pathname === '/snapshot') return json(this.snapshot());
        if (url.pathname === '/stream') return this.stream(request);
        if (url.pathname === '/events') {
          const requested = Number(url.searchParams.get('cursor') || 0); requireValue(Number.isSafeInteger(requested) && requested >= 0, 422, 'Invalid event cursor.');
          const state = this.read('state'); requireValue(state, 404, 'Repository experiment not found.');
          const earliest = Math.max(1, state.sequence - REPOSITORY_RUNTIME_LIMITS.eventRetention + 1), gap = requested < earliest - 1;
          const start = Math.min(requested, state.sequence), events = this.sql.exec('SELECT body FROM repository_events WHERE cursor>? ORDER BY cursor LIMIT 256', start).toArray().map(row => JSON.parse(row.body));
          const cursor = events.at(-1)?.cursor ?? start;
          return json({ ok: true, events, cursor, latest: state.sequence, earliest, hasMore: cursor < state.sequence, gap, reset: gap || requested > state.sequence });
        }
        const trial = /^\/trials\/([A-Za-z0-9_-]{1,80})$/.exec(url.pathname); if (trial) { const state = this.read('state'); requireValue(state && (trial[1] === 'baseline' || state.trials.some(t => t.id === trial[1])), 404, 'Repository candidate not found.'); const candidate = this.read(`candidate:${trial[1]}`); return json({ ok: true, candidate, evaluation: this.read(`evaluation:${trial[1]}:development`), validation: this.read(`evaluation:${trial[1]}:holdout`) }); }
        fail(404, 'Not found.');
      }
      requireValue(request.method === 'POST', 405, 'Method not allowed.'); const body = await bodyOf(request);
      if (url.pathname === '/initialize') return await this.initialize(body);
      if (url.pathname === '/actions') return await this.command(body);
      if (url.pathname === '/trial-update') {
        const state = this.read('state'), job = state?.jobs.find(item => item.key === body.jobKey);
        requireValue(job && job.assignmentDigest === body.assignmentDigest, 409, 'Trial update does not match an admitted assignment.');
        await this.ctx.storage.setAlarm(Date.now() + 1);
        if (!terminal(job.status) && typeof body.phase === 'string' && job.phase !== body.phase) { job.phase = body.phase.slice(0, 64); this.persist(state, 'trial.progress', { trialId: job.trialId, phase: job.phase, split: job.split }); await this.flush(); }
        return json({ ok: true });
      }
      fail(404, 'Not found.');
    } catch (error) { return json({ ok: false, error: safeError(error) }, error.status || 422); }
  }
  async initialize(body) {
    requireValue(ID.test(body.id || '') && ID.test(body.workspaceId || '') && KEY.test(body.idempotencyKey || ''), 422, 'Repository identity is invalid.');
    requireValue(typeof body.name === 'string' && body.name.trim() && body.name.length <= 160, 422, 'Give the experiment a name of at most 160 characters.');
    const requestHash = await hashArtifact({ actor: body.actor, name: body.name, input: body.input });
    const existing = this.read('state'); if (existing) { requireValue(existing.requestHash === requestHash, 409, 'This experiment identity was used for a different input.'); return json({ ...this.snapshot(), replayed: true }); }
    const profile = await installedWorkerdProfile({ ...(body.input?.entrypoint === undefined ? {} : { entrypoint: body.input.entrypoint }), environment: repositoryEnvironment(this.env) });
    const material = await prepareRepositoryInput(body.input, { profile });
    await this.ctx.storage.setAlarm(Date.now() + 1);
    this.ctx.storage.transactionSync(() => {
      const prior = this.read('state'); if (prior) { requireValue(prior.requestHash === requestHash, 409, 'This experiment identity changed during preparation.'); return; }
      const state = { schema: 'autoresearch.repository-campaign.v1', id: body.id, workspaceId: body.workspaceId, actor: body.actor, name: body.name.trim(), requestHash, createdAt: Date.now(), updatedAt: Date.now(), sequence: 0, status: 'prepared', definition: material.definition, domain: material.domain, baseline: { id: 'baseline', label: 'Pinned baseline', seq: 0, status: 'pending', eligible: false, configuration: material.domain.baseline, candidateDigest: material.baseline.digest }, trials: [], jobs: [], groupSequence: 0, enabled: false, selectedCandidateId: 'baseline', noImprovementGroups: 0, selectionLocked: false, validation: null, approval: null, handoff: null, handoffPending: false };
      this.write('material', material); this.write('candidate:baseline', material.baseline); this.persist(state, 'repository.prepared');
    });
    await this.flush(); await this.schedule(); return json(this.snapshot(), 201);
  }
  async job(state, material, candidate, { kind, split = 'development', attempt = 1 } = {}) {
    const trialId = candidate.trialId || 'baseline', jobKey = `${trialId}:${split}:${attempt}`;
    const deadline = Math.min(Date.now() + REPOSITORY_RUNTIME_LIMITS.maxAssignmentMs, kind === 'search' && state.startedAt && state.definition.stop.maxMinutes != null ? state.startedAt + state.definition.stop.maxMinutes * 60000 : Infinity);
    const assignment = await createRepositoryAssignment({ id: `${state.id}:${jobKey}`, workspaceId: state.workspaceId, campaignId: state.id, trialId, attempt, contract: material.contract, candidate, split, deadline, searchStep: candidate.searchStep });
    assertRepositoryAssignmentSize(assignment, material.fixtures, jobKey);
    return { assignment, record: { key: jobKey, trialId, kind, split, attempt, status: 'queued', phase: 'queued', dispatched: false, assignmentDigest: assignment.digest, admittedAt: Date.now() } };
  }
  async command(body) {
    requireValue(KEY.test(body.idempotencyKey || ''), 422, 'A stable idempotency key is required.');
    requireValue(Object.keys(body).every(key => ['action', 'candidateId', 'idempotencyKey', 'actor', 'workspaceId', 'role'].includes(key)), 422, 'Unknown repository command field.');
    const hash = await hashArtifact({ action: body.action, candidateId: body.candidateId || null, actor: body.actor });
    const prior = this.sql.exec('SELECT hash FROM repository_commands WHERE key=?', body.idempotencyKey).toArray()[0];
    if (prior) { requireValue(prior.hash === hash, 409, 'This command key was used for a different action.'); return json({ ...this.snapshot(), replayed: true }); }
    let state = this.read('state'); requireValue(state && state.workspaceId === body.workspaceId, 404, 'Repository experiment not found.'); const material = this.material();
    const revision = state.sequence, active = state.jobs.some(job => !terminal(job.status)); let jobs = [], intent;
    const capabilities = repositoryRuntimeCapabilities(this.env);
    if (body.action === 'baseline') {
      requireValue(capabilities.configured, 503, 'The isolated repository executor is unavailable.'); requireValue(!active && !state.selectionLocked && !(state.baseline.status === 'completed' && state.baseline.eligible), 409, 'The baseline is already active or measured.');
      const attempt = state.jobs.filter(job => job.kind === 'baseline').length + 1; requireValue(attempt <= 4, 409, 'Baseline retry capacity reached.');
      jobs = [await this.job(state, material, this.read('candidate:baseline'), { kind: 'baseline', attempt })];
    } else if (body.action === 'start') {
      requireValue(capabilities.configured && state.baseline.status === 'completed' && state.baseline.eligible, 409, 'An eligible measured baseline and a configured evaluator are required.');
      requireValue(!state.selectionLocked && !state.exhausted, 409, 'This search is locked or exhausted. Prepare a new experiment to continue.');
    } else if (body.action === 'validate') {
      requireValue(!active && !state.enabled && !state.selectionLocked, 409, 'Finish and pause the search before final validation.');
      const selected = state.trials.find(trial => trial.id === body.candidateId);
      requireValue(selected?.status === 'completed' && selected.eligible === true && !selected.selectionPending, 409, 'Select an eligible measured candidate from a resolved comparison group.');
      requireValue(explainObjectiveComparison(state.definition, selected, state.baseline).outcome === 'better', 409, 'Final validation requires an improvement over the baseline.');
      jobs = [await this.job(state, material, this.read('candidate:baseline'), { kind: 'validation-baseline', split: 'holdout' }), await this.job(state, material, this.read(`candidate:${selected.id}`), { kind: 'validation-candidate', split: 'holdout' })];
    } else if (body.action === 'approve') {
      requireValue(['admin', 'owner'].includes(body.role), 403, 'An owner or workspace admin must approve this exact repository evidence.');
      requireValue(state.validation?.status === 'passed' && body.candidateId === state.validation.candidateId, 409, 'Approve the exact candidate that passed independent final validation.');
      requireValue(!state.approval, 409, 'This exact final validation already has an approval.');
    } else if (body.action === 'handoff') {
      requireValue(state.validation?.status === 'passed' && state.approval?.validationDigest === state.validation.digest && body.candidateId === state.approval.candidateId, 409, 'The handoff must match the approved final evidence.');
      intent = this.read('handoff-intent');
      if (!intent) {
        const candidate = this.read(`candidate:${body.candidateId}`), evaluation = this.read(`evaluation:${body.candidateId}:development`);
        const reference = await createArtifact('autoresearch.repository-candidate-reference.v1', { candidateDigest: candidate.digest, contractDigest: material.contract.digest, sourceDigest: candidate.sourceDigest, snapshotDigest: candidate.snapshot.digest, treeOid: candidate.snapshot.treeOid, manifestDigest: candidate.snapshot.contentManifestDigest, parentDigest: candidate.parentDigest, patchDigest: candidate.patchDigest, changedPaths: candidate.changedPaths, trialId: candidate.trialId, artifactAccess: 'separately-authorized' });
        intent = await createDeliveryIntent({ id: `repo-${state.id}-${body.candidateId}`, workspaceId: state.workspaceId, campaignId: state.id, trialId: body.candidateId, actor: body.actor, target: 'runway', scientificContract: material.contract, candidate: reference, candidateDigest: candidate.digest, contractDigest: material.contract.digest, evidence: evaluation.result, evidenceDigest: evaluation.result.digest, authorization: state.approval, validation: state.validation });
      }
      requireValue(new TextEncoder().encode(JSON.stringify(intent)).byteLength <= MAX_DELIVERY_INTENT_BYTES, 413, 'The approved handoff exceeds the 2 MiB delivery limit. Prepare a smaller source manifest or evaluation before requesting a preview.');
    } else requireValue(['pause', 'stop'].includes(body.action), 422, 'Unknown repository action.');
    await this.ctx.storage.setAlarm(Date.now() + 1);
    this.ctx.storage.transactionSync(() => {
      state = this.read('state'); requireValue(state.sequence === revision, 409, 'The experiment advanced. Refresh before repeating this action.');
      const duplicate = this.sql.exec('SELECT hash FROM repository_commands WHERE key=?', body.idempotencyKey).toArray()[0]; if (duplicate) { requireValue(duplicate.hash === hash, 409, 'The command identity changed.'); return; }
      if (body.action === 'baseline') { state.baseline.status = 'queued'; state.baseline.error = null; state.status = 'running'; }
      if (body.action === 'start') { state.enabled = true; state.startedAt ??= Date.now(); state.stopReason = null; state.status = 'running'; }
      if (body.action === 'pause') { state.enabled = false; state.status = 'paused'; state.stopReason = 'New comparison groups are paused.'; }
      if (body.action === 'stop') { state.enabled = false; state.status = 'stopping'; state.stopReason = 'Stopped manually.'; state.cancelRequested = true; }
      if (body.action === 'validate') { state.selectionLocked = true; state.selectedCandidateId = body.candidateId; state.validation = { status: 'running', candidateId: body.candidateId, requestedAt: Date.now(), baselineJob: jobs[0].record.key, candidateJob: jobs[1].record.key }; state.status = 'validating'; }
      if (body.action === 'approve') { const selected = state.trials.find(trial => trial.id === body.candidateId); state.approval = { decision: 'approved', candidateId: selected.id, reviewId: `review-${state.id}-${selected.id}`, reviewer: body.actor, approvedAt: Date.now(), candidateDigest: selected.candidateDigest, contractDigest: material.contract.digest, evidenceDigest: selected.evidenceDigest, validationDigest: state.validation.digest, systemLinksDigest: material.contract.systemLinksDigest }; state.status = 'approved'; }
      if (body.action === 'handoff') { const existingIntent = this.read('handoff-intent'); requireValue(!existingIntent || existingIntent.digest === intent.digest, 409, 'The immutable delivery intent cannot change.'); if (!existingIntent) this.write('handoff-intent', intent); state.handoffPending = true; state.handoffAttempts = 0; state.handoffError = null; state.status = 'handoff-pending'; }
      for (const job of jobs) { state.jobs.push(job.record); this.write(`assignment:${job.record.key}`, job.assignment); }
      this.sql.exec('INSERT INTO repository_commands(key,hash) VALUES(?,?)', body.idempotencyKey, hash); this.persist(state, `repository.${body.action}`, { actor: body.actor, candidateId: body.candidateId || null });
    });
    await this.flush(); await this.schedule(1); return json(this.snapshot());
  }
  stopReason(state) {
    const stop = state.definition.stop;
    if (state.trials.length >= Math.min(stop.maxIterations ?? REPOSITORY_RUNTIME_LIMITS.maxTrials, REPOSITORY_RUNTIME_LIMITS.maxTrials)) return stop.maxIterations != null && stop.maxIterations <= REPOSITORY_RUNTIME_LIMITS.maxTrials ? 'Iteration limit reached.' : 'Stored candidate capacity reached.';
    if (stop.maxMinutes != null && state.startedAt && Date.now() - state.startedAt >= stop.maxMinutes * 60000) return 'Elapsed-time limit reached.';
    if (stop.plateauTrials != null && (state.noImprovementTrials || 0) >= stop.plateauTrials) return 'Plateau patience reached.';
    const primary = state.definition.objectives[0], best = repositoryBest(state);
    if (stop.stopOnTarget && primary.target != null && best?.id !== 'baseline' && Number.isFinite(best?.metrics?.[primary.metric]) && (primary.direction === 'minimize' ? best.metrics[primary.metric] <= primary.target : best.metrics[primary.metric] >= primary.target)) return 'Primary target reached.';
    return null;
  }
  async settle(job, value) {
    const assignment = this.read(`assignment:${job.key}`); requireValue(value.assignmentDigest === assignment.digest, 409, 'The trial returned a different assignment.');
    if (value.status === 'completed') await verifyRepositoryResult(assignment, value.result, value.receipt);
    this.ctx.storage.transactionSync(() => {
      const state = this.read('state'), current = state.jobs.find(row => row.key === job.key); if (!current || terminal(current.status)) return;
      current.status = value.status; current.phase = value.phase; current.finishedAt = value.finishedAt || Date.now();
      const record = job.kind === 'baseline' ? state.baseline : job.kind === 'search' ? state.trials.find(trial => trial.id === job.trialId) : null;
      if (record) Object.assign(record, { status: value.status, phase: value.phase, error: value.error || null, finishedAt: current.finishedAt, eligible: value.result?.eligible === true && value.status === 'completed', metrics: value.result?.metrics || {}, evidenceDigest: value.result?.digest || null, receipt: value.receipt || null, checks: value.result?.checks || {}, commandCount: value.result?.commandReceipts?.length || 0, artifactCount: value.artifacts?.length || 0 });
      if (value.status === 'completed') this.write(`evaluation:${job.trialId}:${job.split}`, { result: value.result, receipt: value.receipt, checkpoint: value.checkpoint, artifacts: value.artifacts, usage: value.usage, usageSettlement: value.usageSettlement });
      if (job.kind === 'baseline') state.status = record.eligible ? 'ready' : 'baseline-failed';
      this.persist(state, 'trial.settled', { trialId: job.trialId, split: job.split, status: value.status });
    });
  }
  async finishValidation() {
    const state = this.read('state'); if (state.validation?.status !== 'running') return;
    const baselineJob = state.jobs.find(job => job.key === state.validation.baselineJob), candidateJob = state.jobs.find(job => job.key === state.validation.candidateJob);
    if (!terminal(baselineJob.status) || !terminal(candidateJob.status)) return;
    const baseline = this.read('evaluation:baseline:holdout'), candidate = this.read(`evaluation:${state.validation.candidateId}:holdout`);
    const comparison = baseline && candidate ? explainObjectiveComparison(state.definition, { id: state.validation.candidateId, eligible: candidate.result.eligible, metrics: candidate.result.metrics }, { id: 'baseline', metrics: baseline.result.metrics }) : null;
    const passed = baselineJob.status === 'completed' && candidateJob.status === 'completed' && baseline?.result.eligible === true && candidate?.result.eligible === true && ['better', 'equal'].includes(comparison?.outcome);
    const validation = await createArtifact('autoresearch.repository-validation.v1', { candidateId: state.validation.candidateId, candidateDigest: candidate?.result.candidateDigest || null, contractDigest: this.material().contract.digest, baselineEvidenceDigest: baseline?.result.digest || null, candidateEvidenceDigest: candidate?.result.digest || null, status: passed ? 'passed' : 'failed', comparison, reason: passed ? 'The exact candidate passed independent held-out checks without regressing the ordered goals.' : 'Independent final validation failed or regressed the baseline.', finishedAt: Date.now() });
    this.ctx.storage.transactionSync(() => { const current = this.read('state'); if (current.validation?.status !== 'running') return; current.validation = validation; current.status = passed ? 'validated' : 'validation-failed'; this.persist(current, 'repository.validation-finished', { status: validation.status }); });
  }
  async admitGroup() {
    let state = this.read('state'); if (!state.enabled || state.jobs.some(job => !terminal(job.status))) return;
    const reason = this.stopReason(state); if (reason) { state.enabled = false; state.status = 'completed'; state.stopReason = reason; this.persist(state, 'search.limited', { reason }); return; }
    const remaining = Math.min(16, (state.definition.stop.maxIterations ?? REPOSITORY_RUNTIME_LIMITS.maxTrials) - state.trials.length, REPOSITORY_RUNTIME_LIMITS.maxTrials - state.trials.length);
    const planned = planRepositoryGroup(state, remaining); if (!planned.proposals.length) { state.enabled = false; state.exhausted = true; state.status = 'completed'; state.stopReason = planned.reason; this.persist(state, 'search.exhausted'); return; }
    const material = this.material(), revision = state.sequence, rows = [];
    for (const proposal of planned.proposals) { const parent = this.read(`candidate:${proposal.parentId}`); const candidate = await candidateForProposal(material, proposal, parent); const job = await this.job(state, material, candidate, { kind: 'search' }); rows.push({ proposal, candidate, job }); }
    this.ctx.storage.transactionSync(() => {
      state = this.read('state'); if (state.sequence !== revision || !state.enabled) return;
      for (const { proposal, candidate, job } of rows) { this.write(`candidate:${proposal.id}`, candidate); this.write(`assignment:${job.record.key}`, job.assignment); state.jobs.push(job.record); state.trials.push({ ...proposal, search: candidate.searchStep, label: candidate.hypothesis, status: 'queued', phase: 'queued', eligible: false, metrics: {}, candidateDigest: candidate.digest, changedPaths: candidate.changedPaths }); }
      state.groupSequence = planned.groupSequence; this.persist(state, 'search.group-admitted', { group: planned.groupSequence, candidates: rows.map(row => row.proposal.id) });
    });
  }
  async handoff() {
    let state = this.read('state'); if (!state.handoffPending && (!state.handoff || ['succeeded','failed','cancelled','blocked','attention'].includes(state.handoff.status))) return;
    const intent = this.read('handoff-intent'); if (!intent || !this.env.DELIVERIES) return;
    const stub = this.env.DELIVERIES.getByName(`workspace:${state.workspaceId}:handoff:${intent.id}`);
    try {
      const response = state.handoffPending ? await stub.fetch(internalRequest(state.handoff ? '/reconcile' : '/initialize', state.handoff ? { workspaceId: state.workspaceId, id: intent.id } : intent)) : await stub.fetch('https://durable.internal/snapshot');
      if (!response.ok) { const body = await response.json(); throw Object.assign(new Error(body.error || 'Handoff could not be admitted.'), { status: response.status }); }
      const value = await response.json();
      requireValue(value.handoff && ['id', 'workspaceId', 'campaignId', 'trialId', 'target', 'candidateDigest', 'contractDigest', 'evidenceDigest', 'validationDigest'].every(key => value.handoff[key] === intent[key]) && value.handoff.intentDigest === intent.digest, 409, 'The delivery response does not match the immutable approved intent.');
      state = this.read('state'); if (state.handoffPending || state.handoff?.cursor !== value.handoff.cursor) { state.handoff = value.handoff; state.handoffPending = false; state.handoffError = null; state.status = value.handoff.status === 'succeeded' ? 'delivered' : ['blocked', 'attention', 'failed', 'cancelled'].includes(value.handoff.status) ? value.handoff.status : 'handoff-pending'; this.persist(state, 'handoff.recorded', { status: value.handoff.status }); }
    } catch (error) { state = this.read('state'); state.handoffError = safeError(error); state.handoffAttempts = (state.handoffAttempts || 0) + 1; const definitive = error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status); if (definitive || state.handoffAttempts >= 8) { state.handoffPending = false; state.status = 'attention'; if (state.handoff) state.handoff.status = 'attention'; } this.persist(state, definitive ? 'handoff.rejected' : 'handoff.retrying'); }
  }
  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + 30000);
    try {
      let state = this.read('state'); if (!state) return;
      for (const admitted of state.jobs.filter(job => job.dispatched && !terminal(job.status)).slice(0, REPOSITORY_RUNTIME_LIMITS.maxInFlight)) {
        const stub = this.env.REPOSITORY_TRIALS.getByName(repositoryTrialName(state.workspaceId, state.id, admitted.key));
        try {
          if (state.cancelRequested) await stub.fetch(internalRequest('/cancel', { assignmentDigest: admitted.assignmentDigest }));
          const response = await stub.fetch('https://durable.internal/snapshot');
          if (response.status === 404) { const current = this.read('state'), job = current.jobs.find(item => item.key === admitted.key); job.dispatched = false; job.status = 'queued'; this.persist(current, 'trial.submit-reconcile', { trialId: job.trialId }); continue; }
          if (!response.ok) continue; const value = await response.json(); if (terminal(value.status)) await this.settle(admitted, value);
        } catch { /* Query the same durable assignment on the next alarm. */ }
      }
      state = this.read('state');
      if (state.cancelRequested) {
        for (const job of state.jobs.filter(job => !job.dispatched && !terminal(job.status))) { job.status = 'cancelled'; job.phase = 'cancelled'; const record = job.kind === 'baseline' ? state.baseline : job.kind === 'search' ? state.trials.find(trial => trial.id === job.trialId) : null; if (record) { record.status = 'cancelled'; record.eligible = false; } }
        if (!state.jobs.some(job => !terminal(job.status))) { state.cancelRequested = false; state.status = 'completed'; }
        this.persist(state, 'search.stopping');
      }
      state = this.read('state');
      if (state.trials.some(trial => trial.selectionPending) && state.trials.every(trial => terminal(trial.status))) { resolveRepositoryGroup(state, state.stopReason === 'Stopped manually.' ? { force: true, reason: state.stopReason } : {}); if (!state.enabled) state.status = 'completed'; this.persist(state, 'search.group-resolved', { candidateId: state.selectedCandidateId }); }
      await this.finishValidation(); await this.admitGroup();
      state = this.read('state');
      const running = state.jobs.filter(job => job.dispatched && !terminal(job.status)).length;
      for (const job of state.jobs.filter(job => !job.dispatched && !terminal(job.status)).slice(0, Math.max(0, state.definition.swarm.maxInFlight - running))) {
        const current = this.read('state'); if (current.cancelRequested) break;
        const row = current.jobs.find(item => item.key === job.key); row.dispatched = true; row.status = 'running'; row.phase = 'submitted'; this.persist(current, 'trial.submitted', { trialId: job.trialId, split: job.split });
        try {
          const material = this.material();
          const response = await this.env.REPOSITORY_TRIALS.getByName(repositoryTrialName(current.workspaceId, current.id, job.key)).fetch(internalRequest('/initialize', { jobKey: job.key, assignment: this.read(`assignment:${job.key}`), fixtures: material.fixtures }));
          if (!response.ok && response.status >= 400 && response.status < 500) { const error = await response.json(); await this.settle(job, { assignmentDigest: job.assignmentDigest, status: 'failed', phase: 'rejected', error: error.error || 'The immutable assignment was rejected.' }); }
        } catch { /* Submission may have been accepted; query by the immutable identity. */ }
      }
      await this.handoff(); await this.flush();
    } catch (error) {
      if (error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) {
        const state = this.read('state'); if (state) { state.enabled = false; state.status = 'attention'; state.stopReason = safeError(error); this.persist(state, 'repository.attention', { reason: state.stopReason }); await this.flush(); }
      } else throw error;
    } finally { await this.schedule(); }
  }
  stream(request) {
    const state = this.read('state'); requireValue(state, 404, 'Repository experiment not found.');
    requireValue(request.headers.get('upgrade')?.toLowerCase() === 'websocket', 426, 'A WebSocket upgrade is required.');
    const actor = request.headers.get('x-research-actor'); requireValue(actor, 401, 'An authenticated stream actor is required.');
    const cursor = Number(new URL(request.url).searchParams.get('cursor') || 0); requireValue(Number.isSafeInteger(cursor) && cursor >= 0, 422, 'Invalid stream cursor.');
    const pair = new WebSocketPair(), client = pair[0], server = pair[1]; this.ctx.acceptWebSocket(server); server.serializeAttachment({ actor, workspaceId: state.workspaceId });
    server.send(JSON.stringify({ type: 'repository.snapshot', ...this.snapshot(), reset: cursor > state.sequence || cursor < Math.max(0, state.sequence - REPOSITORY_RUNTIME_LIMITS.eventRetention) }));
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(socket, message) {
    try { const access = socket.deserializeAttachment(), state = this.read('state'); const response = await this.env.WORKSPACES.getByName(workspaceName(state.workspaceId)).fetch(internalRequest('/authorize', { actor: access.actor, required: 'viewer' })); if (!response.ok) { socket.send(JSON.stringify({ type: 'access.revoked' })); socket.close(1008, 'Workspace access removed'); return; } if (message === 'ping') socket.send(JSON.stringify({ type: 'pong' })); }
    catch { try { socket.close(1011, 'Stream unavailable'); } catch {} }
  }
  webSocketClose(socket, code, reason) { try { socket.close(code, reason); } catch {} }
  webSocketError(socket) { try { socket.close(1011, 'Stream closed'); } catch {} }
}
