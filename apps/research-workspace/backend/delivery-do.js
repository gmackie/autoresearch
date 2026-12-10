import { DurableObject } from 'cloudflare:workers';
import { createDeliveryIntent, DeliveryError, DELIVERY_INTENT_SCHEMA, MAX_DELIVERY_INTENT_BYTES, deliveryConfiguration, discoverDeliveryCapabilities, reconcileDelivery, submitDelivery, verifyDeliveryIntent } from './delivery.js';
import { internalRequest, workspaceName } from './auth.js';

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);
const MAX_BODY = MAX_DELIVERY_INTENT_BYTES;
const LEASE_MS = 30000;
const MAX_POLLS = 12;
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
async function bodyOf(request) {
  if (!request.headers.get('content-type')?.includes('application/json')) throw new DeliveryError('Use application/json.');
  const reader = request.body?.getReader(); if (!reader) throw new DeliveryError('A request body is required.');
  let size = 0, text = ''; const decoder = new TextDecoder('utf-8', { fatal: true });
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > MAX_BODY) { await reader.cancel(); throw new DeliveryError('Handoff request is too large.', { status: 413 }); } text += decoder.decode(value, { stream: true }); } text += decoder.decode(); }
  finally { reader.releaseLock(); }
  try { const value = JSON.parse(text); if (value && typeof value === 'object' && !Array.isArray(value)) return value; } catch { /* generic response below */ }
  throw new DeliveryError('A valid JSON object is required.');
}

/** One durable operation per approved handoff; only private bindings invoke it. */
export class DeliveryDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.ctx = ctx; this.env = env; this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS delivery_documents (key TEXT PRIMARY KEY,body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS delivery_events (cursor INTEGER PRIMARY KEY,body TEXT NOT NULL)');
  }
  read(key) { const row = this.sql.exec('SELECT body FROM delivery_documents WHERE key=?', key).toArray()[0]; return row ? JSON.parse(row.body) : null; }
  write(key, value) { this.sql.exec('INSERT INTO delivery_documents(key,body) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body', key, JSON.stringify(value)); }
  publicState(state = this.read('state')) {
    if (!state) throw new DeliveryError('Handoff not found.', { status: 404 });
    return { id: state.intent.id, workspaceId: state.intent.workspaceId, campaignId: state.intent.campaignId, trialId: state.intent.trialId, actor: state.intent.actor, target: state.intent.target, action: state.intent.action, candidateDigest: state.intent.candidateDigest, contractDigest: state.intent.contractDigest, evidenceDigest: state.intent.evidenceDigest, ...(state.intent.validationDigest ? { validationDigest: state.intent.validationDigest } : {}), intentDigest: state.intent.digest, ...(state.intent.systemLinks ? { systemLinks: state.intent.systemLinks, systemLinksDigest: state.intent.systemLinksDigest } : {}), reviewId: state.intent.authorization.reviewId, status: state.status, reason: state.reason || null, receipt: state.receipt || null, dispatchAttempted: state.dispatchAttempted, pollAttempts: state.pollAttempts, createdAt: state.createdAt, updatedAt: state.updatedAt, cursor: state.cursor, productionDeployAuthorized: false };
  }
  snapshot() { const state = this.read('state'); return { ok: true, handoff: this.publicState(state), cursor: state.cursor, events: this.sql.exec('SELECT body FROM delivery_events ORDER BY cursor DESC LIMIT 40').toArray().map(row => JSON.parse(row.body)) }; }
  persist(state, type, now = Date.now()) {
    state.updatedAt = now; state.cursor = (state.cursor || 0) + 1; this.write('state', state);
    const handoff = this.publicState(state), event = { schema: 'autoresearch.delivery-event.v1', type, at: now, cursor: state.cursor, workspaceId: state.intent.workspaceId, id: state.intent.id, status: state.status, reason: state.reason || null };
    this.sql.exec('INSERT INTO delivery_events(cursor,body) VALUES(?,?)', state.cursor, JSON.stringify(event));
    this.sql.exec('DELETE FROM delivery_events WHERE cursor <= ?', state.cursor - 128);
    // A single replaceable projection is sufficient because it carries full state.
    this.write('projection', { workspaceId: state.intent.workspaceId, id: state.intent.id, cursor: state.cursor, handoff, due: now, attempts: 0 });
  }
  async schedule() {
    const state = this.read('state'), projection = this.read('projection');
    const due = [projection?.due, state?.lease?.expiresAt, state?.nextAt].filter(Number.isFinite);
    if (due.length) await this.ctx.storage.setAlarm(Math.max(Date.now() + 1, Math.min(...due))); else await this.ctx.storage.deleteAlarm();
  }
  async fetch(request) {
    try {
      const path = new URL(request.url).pathname;
      if (request.method === 'GET' && path === '/snapshot') return reply(this.snapshot());
      if (request.method !== 'POST') throw new DeliveryError('Not found.', { status: 404 });
      const body = await bodyOf(request);
      if (path === '/initialize') {
        // Workspace's durable outbox may replay a pre-existing v1 intent after an
        // upgrade. Verify it as recorded; new raw requests use current pin gates.
        let intent;
        if (body.schema === DELIVERY_INTENT_SCHEMA) { await verifyDeliveryIntent(body); intent = body; }
        else intent = await createDeliveryIntent(body);
        // Arm recovery before committing work; a crash after commit must not strand it.
        await this.ctx.storage.setAlarm(Date.now() + LEASE_MS);
        const result = this.ctx.storage.transactionSync(() => {
          const existing = this.read('state');
          if (existing) { if (existing.intent.digest !== intent.digest) throw new DeliveryError('This handoff ID already refers to a different approved intent.', { status: 409 }); return { created: false }; }
          const availability = deliveryConfiguration(intent.target, this.env), now = Date.now();
          this.persist({ intent, status: availability.configured ? 'queued' : 'blocked', reason: availability.missing, createdAt: now, updatedAt: now, cursor: 0, dispatchAttempted: false, pollAttempts: 0, capabilities: null, receipt: null, lease: null, nextAt: availability.configured ? now : null }, 'handoff.created', now);
          return { created: true };
        });
        await this.schedule(); return reply({ ...this.snapshot(), ...result }, result.created ? 201 : 200);
      }
      if (path === '/reconcile') {
        await this.ctx.storage.setAlarm(Date.now() + LEASE_MS);
        this.ctx.storage.transactionSync(() => {
          const state = this.read('state'); if (!state) throw new DeliveryError('Handoff not found.', { status: 404 });
          if (body.workspaceId && body.workspaceId !== state.intent.workspaceId || body.id && body.id !== state.intent.id) throw new DeliveryError('Handoff identity mismatch.', { status: 409 });
          if (TERMINAL.has(state.status)) return;
          state.pollAttempts = 0; state.reason = null; state.nextAt = Date.now();
          // Recovery never turns an attempted submission back into a new submit.
          if (!state.lease) state.status = state.dispatchAttempted ? 'unknown' : 'queued';
          this.persist(state, 'handoff.reconcile-requested');
        });
        await this.schedule(); return reply(this.snapshot());
      }
      throw new DeliveryError('Not found.', { status: 404 });
    } catch (error) { return reply({ ok: false, error: error instanceof DeliveryError ? error.message : 'Handoff operation failed.' }, error instanceof DeliveryError ? error.status : 500); }
  }
  async project() {
    const entry = this.read('projection'); if (!entry || entry.due > Date.now()) return;
    try {
      if (!this.env.WORKSPACES) throw new Error('Workspace projection binding is unavailable.');
      const response = await this.env.WORKSPACES.getByName(workspaceName(entry.workspaceId)).fetch(internalRequest('/handoff-project', entry));
      if (!response.ok) throw new Error('Projection not accepted.');
      this.ctx.storage.transactionSync(() => { if (this.read('projection')?.cursor === entry.cursor) this.sql.exec('DELETE FROM delivery_documents WHERE key=?', 'projection'); });
    } catch {
      this.ctx.storage.transactionSync(() => { const current = this.read('projection'); if (current?.cursor === entry.cursor) this.write('projection', { ...current, attempts: current.attempts + 1, due: Date.now() + Math.min(60000, 1000 * 2 ** Math.min(6, current.attempts)) }); });
    }
  }
  claim() {
    return this.ctx.storage.transactionSync(() => {
      const state = this.read('state'), now = Date.now(); if (!state || TERMINAL.has(state.status)) return null;
      if (state.lease?.expiresAt > now || !state.lease && (!Number.isFinite(state.nextAt) || state.nextAt > now)) return null;
      const availability = deliveryConfiguration(state.intent.target, this.env);
      if (!availability.configured) { state.status = 'blocked'; state.reason = availability.missing; state.lease = null; state.nextAt = null; this.persist(state, 'handoff.blocked', now); return null; }
      const operation = state.dispatchAttempted ? 'status' : state.capabilities ? 'submit' : 'capabilities';
      state.lease = { token: crypto.randomUUID(), expiresAt: now + LEASE_MS, operation }; state.nextAt = null;
      state.status = operation === 'capabilities' ? 'checking' : operation === 'submit' ? 'submitting' : 'reconciling';
      if (operation === 'submit') state.dispatchAttempted = true;
      if (operation === 'status') state.pollAttempts++;
      this.persist(state, `handoff.${state.status}`, now); return structuredClone(state);
    });
  }
  async alarm() {
    // Keep a watchdog scheduled before a lease or a projection can be persisted.
    // Normal completion replaces it with the earliest remaining due item.
    await this.ctx.storage.setAlarm(Date.now() + LEASE_MS);
    try {
      const claimed = this.claim();
      if (claimed) {
        let response, error;
        try { response = claimed.lease.operation === 'capabilities' ? await discoverDeliveryCapabilities(claimed.intent, this.env) : claimed.lease.operation === 'submit' ? await submitDelivery(claimed.intent, this.env, claimed.capabilities) : await reconcileDelivery(claimed.intent, this.env); }
        catch (caught) { error = caught; }
        this.ctx.storage.transactionSync(() => {
          const state = this.read('state'); if (state?.lease?.token !== claimed.lease.token) return;
          state.lease = null;
          if (error) {
            state.reason = error instanceof DeliveryError ? error.message : 'Handoff response could not be verified.';
            const needsStatus = state.dispatchAttempted && state.pollAttempts < MAX_POLLS;
            state.status = needsStatus ? 'unknown' : state.dispatchAttempted ? 'attention' : 'blocked';
            state.nextAt = needsStatus ? Date.now() + Math.min(60000, 1000 * 2 ** state.pollAttempts) : null;
          } else if (claimed.lease.operation === 'capabilities') {
            state.capabilities = response; state.status = 'ready'; state.reason = null; state.nextAt = Date.now() + 1;
          } else {
            state.receipt = response.receipt || state.receipt; state.reason = null;
            if (response.status === 'not-found') { state.status = 'attention'; state.reason = 'Target reports this intent was not found. No automatic resubmission was made; inspect the target before issuing a new authorized request.'; state.nextAt = null; }
            else if (TERMINAL.has(response.status)) { state.status = response.status; state.nextAt = null; }
            else if (state.pollAttempts >= MAX_POLLS) { state.status = 'attention'; state.reason = 'Target has not produced a terminal receipt. Request reconciliation to continue checking.'; state.nextAt = null; }
            else { state.status = response.status === 'unknown' ? 'unknown' : 'running'; state.nextAt = Date.now() + 2000; }
          }
          this.persist(state, `handoff.${state.status}`);
        });
      }
      await this.project();
    } finally { await this.schedule(); }
  }
}
