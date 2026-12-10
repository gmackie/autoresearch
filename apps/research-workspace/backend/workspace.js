import { DurableObject } from 'cloudflare:workers';
import { importBenchmarkDataset } from './scientific.js';
import { createDeliveryIntent } from './delivery.js';
import { canonicalJson } from '../src/scientific-contract.js';
import { normalizeSystemLinks, systemLinksDigestInput } from '../src/system-links.js';
import {normalizeRepositoryPlan} from '../src/repository-recipes.js';
import {normalizeSearchPolicy} from '../src/search-policy.js';
import { campaignName, internalRequest, validSubject, WORKSPACE_ID } from './auth.js';

const KEY = /^[A-Za-z0-9_.:-]{1,128}$/;
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const LEVEL = { viewer: 1, editor: 2, admin: 3, owner: 4 };
const encoder = new TextEncoder();
const MAX_RECORDS = 2000;
const RETAIN_FRAMES = 2048;
const REPLAY_LIMIT = 256;
const clone = value => structuredClone(value);
const publicDataset = record => { const {definition,...visible}=record;return visible; };
class RequestError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new RequestError(status, message); };
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
const text = (value, max, label, required = true) => { if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(422, `${label} is required and must be at most ${max} characters.`); return value.trim(); };
const safeId = value => { if (!ID.test(value || '')) fail(422, 'A bounded record identifier is required.'); return value; };
const canonical = value => value && typeof value === 'object' ? Array.isArray(value) ? value.map(canonical) : Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
async function hash(value) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(canonical(value)))))].map(x => x.toString(16).padStart(2, '0')).join(''); }
function validateJson(value, depth = 0) {
  if (depth > 20) fail(422, 'Record nesting exceeds the limit.');
  if (typeof value === 'number' && !Number.isFinite(value)) fail(422, 'Record numbers must be finite.');
  if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { if (['__proto__', 'constructor', 'prototype'].includes(key)) fail(422, 'Unsupported record key.'); validateJson(item, depth + 1); }
}

export class WorkspaceDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.ctx = ctx; this.env = env; this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_meta (key TEXT PRIMARY KEY, body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_members (subject TEXT PRIMARY KEY, role TEXT NOT NULL, created_at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_records (kind TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(kind,id))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_campaign_claims (id TEXT PRIMARY KEY, actor TEXT NOT NULL, created_at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_campaigns (id TEXT PRIMARY KEY, cursor INTEGER NOT NULL, body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_commands (key TEXT PRIMARY KEY, hash TEXT NOT NULL, body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_audit (cursor INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_outbox (id TEXT PRIMARY KEY, body TEXT NOT NULL, due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_frames (cursor INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_repository_runs (id TEXT PRIMARY KEY,cursor INTEGER NOT NULL,body TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS workspace_repository_claims (id TEXT PRIMARY KEY,actor TEXT NOT NULL,created_at INTEGER NOT NULL)');
  }
  read(key) { const row = this.sql.exec('SELECT body FROM workspace_meta WHERE key = ?', key).toArray()[0]; return row ? JSON.parse(row.body) : null; }
  write(key, body) { this.sql.exec('INSERT INTO workspace_meta (key, body) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body', key, JSON.stringify(body)); }
  role(actor, required = 'viewer') {
    if (!validSubject(actor)) fail(401, 'Authenticated actor is required.');
    const row = this.sql.exec('SELECT role FROM workspace_members WHERE subject = ?', actor).toArray()[0];
    if (!row || LEVEL[row.role] < LEVEL[required]) fail(403, 'This actor is not authorized for the workspace operation.');
    return row.role;
  }
  authorize(actor, required = 'viewer') { return { ok: true, role: this.role(actor, required), workspaceId: this.read('workspace')?.id }; }
  bootstrap(identity) {
    const prior = this.read('workspace');
    if (prior) { if (prior.id !== identity.workspaceId) fail(409, 'Workspace identity is immutable.'); return; }
    if (!identity.personal || !validSubject(identity.actor) || !WORKSPACE_ID.test(identity.workspaceId)) fail(403, 'Only the verified personal workspace may be initialized.');
    this.ctx.storage.transactionSync(() => {
      if (this.read('workspace')) return;
      const now = Date.now();
      this.write('workspace', { id: identity.workspaceId, name: 'Research workspace', owner: identity.actor, createdAt: now, schema: 'autoresearch.workspace.v1' });
      this.sql.exec('INSERT INTO workspace_members (subject,role,created_at) VALUES (?,?,?)', identity.actor, 'owner', now);
      this.append('workspace.created', { actor: identity.actor, record: { id: identity.workspaceId } });
    });
  }
  records(kind) { return this.sql.exec('SELECT body FROM workspace_records WHERE kind = ? ORDER BY updated_at DESC, id', kind).toArray().map(r => JSON.parse(r.body)); }
  record(kind, id) { const r = this.sql.exec('SELECT body FROM workspace_records WHERE kind = ? AND id = ?', kind, id).toArray()[0]; return r ? JSON.parse(r.body) : null; }
  put(kind, id, value, expectedRevision) {
    const prior = this.record(kind, id);
    if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision !== (prior?.revision || 0))) fail(409, 'The record changed. Reload it before saving.');
    if (!prior && this.sql.exec('SELECT COUNT(*) AS count FROM workspace_records').one().count >= MAX_RECORDS) fail(409, 'Workspace record capacity reached.');
    const result = { ...value, id, revision: (prior?.revision || 0) + 1, updatedAt: Date.now() };
    this.sql.exec('INSERT INTO workspace_records (kind,id,revision,body,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET revision = excluded.revision, body = excluded.body, updated_at = excluded.updated_at', kind, id, result.revision, JSON.stringify(result), result.updatedAt);
    return result;
  }
  append(type, details = {}) {
    const cursor = (this.read('cursor') || 0) + 1;
    this.write('cursor', cursor);
    const event = { schema: 'autoresearch.workspace-event.v1', id: `workspace-event-${cursor}`, workspaceId: this.read('workspace').id, cursor, type, at: Date.now(), ...details };
    this.sql.exec('INSERT INTO workspace_audit (cursor,body) VALUES (?,?)', cursor, JSON.stringify(type==='campaign.projected'?{...event,projection:undefined}:event));
    this.sql.exec('INSERT INTO workspace_frames (cursor,body) VALUES (?,?)', cursor, JSON.stringify({ type: 'workspace.event', cursor, event }));
    this.sql.exec('DELETE FROM workspace_frames WHERE cursor <= ?', cursor - RETAIN_FRAMES);
    this.pendingFrames?.push({ type: 'workspace.event', cursor, event });
    return event;
  }
  snapshot(actor) {
    const role = this.role(actor);
    const workspace = this.read('workspace');
    const projections = this.sql.exec('SELECT body FROM workspace_campaigns ORDER BY id').toArray().map(row => JSON.parse(row.body));
    const reviewRows = this.records('review'), requests = this.records('review-request');
    const state = {
      campaigns: projections.map(p => ({ ...p.campaign, runtime: 'durable-objects' })),
      trials: projections.flatMap(p => p.trials || []), agents: projections.flatMap(p => p.agents || []),
      events: projections.flatMap(p => p.events || []).sort((a,b) => b.at-a.at).slice(0,120), eventLog: [],
      reviews: Object.fromEntries(reviewRows.map(r => [r.trialId, r])), reviewRequests: Object.fromEntries(requests.map(r => [r.trialId, r])),
      annotations: Object.fromEntries(this.records('annotation').map(r => [r.id, r])), datasets: this.records('dataset').map(publicDataset), drafts: this.records('draft'), handoffs: this.records('handoff'),
      workspaceAuthoritative: true, partialTrialHistory: true,
    };
    const members = LEVEL[role] >= LEVEL.admin ? this.sql.exec('SELECT subject,role,created_at FROM workspace_members ORDER BY created_at').toArray() : [{ subject: actor, role }];
    return { ok: true, schema: 'autoresearch.workspace-snapshot.v1', workspace: { ...workspace, role, members }, state, cursor: this.read('cursor') || 0 };
  }
  async fetch(request) {
    try {
      const url = new URL(request.url), actor = request.headers.get('x-research-actor');
      if (request.method === 'GET' && url.pathname === '/snapshot') return json(this.snapshot(actor));
      if (request.method === 'GET' && url.pathname === '/repository-runs') { this.role(actor); return json({ ok: true, runs: this.sql.exec('SELECT body FROM workspace_repository_runs ORDER BY cursor DESC,id').toArray().map(row => JSON.parse(row.body)) }); }
      if (request.method === 'GET' && url.pathname === '/stream') return this.stream(request, actor);
      if (request.method === 'GET' && url.pathname === '/audit') {
        this.role(actor); const raw = Number(url.searchParams.get('after') || 0); if (!Number.isSafeInteger(raw) || raw < 0) fail(422, 'Invalid audit cursor.');
        const rows = this.sql.exec('SELECT body FROM workspace_audit WHERE cursor > ? ORDER BY cursor LIMIT 100', raw).toArray().map(r => JSON.parse(r.body));
        return json({ ok: true, events: rows, cursor: rows.at(-1)?.cursor || raw, hasMore: rows.length === 100 });
      }
      if (request.method !== 'POST') fail(404, 'Not found.');
      const body = await request.json(); validateJson(body);
      if (encoder.encode(JSON.stringify(body)).byteLength > 512 * 1024) fail(413, 'Workspace message is too large.');
      if (url.pathname === '/bootstrap') { this.bootstrap(body); return json(this.authorize(body.actor)); }
      if (url.pathname === '/authorize') return json(this.authorize(body.actor, body.required || 'viewer'));
      if (url.pathname === '/reserve-repository') {
        this.role(body.actor, 'editor'); safeId(body.id);
        this.ctx.storage.transactionSync(() => {
          if (this.sql.exec('SELECT id FROM workspace_repository_claims WHERE id=?', body.id).toArray().length) return;
          if (this.sql.exec('SELECT COUNT(*) AS count FROM workspace_repository_claims').one().count >= 200) fail(409, 'Workspace repository experiment capacity reached.');
          this.sql.exec('INSERT INTO workspace_repository_claims(id,actor,created_at) VALUES(?,?,?)', body.id, body.actor, Date.now());
        }); return json({ ok: true });
      }
      if (url.pathname === '/repository-project') {
        if (body.workspaceId !== this.read('workspace')?.id || !ID.test(body.run?.id || '') || !Number.isSafeInteger(body.cursor) || body.cursor < 1) fail(422, 'Invalid repository projection.');
        let projectedEvent;
        const accepted = this.ctx.storage.transactionSync(() => {
          const prior = this.sql.exec('SELECT cursor FROM workspace_repository_runs WHERE id=?', body.run.id).toArray()[0];
          if (prior && prior.cursor >= body.cursor) return false;
          if (!prior && this.sql.exec('SELECT COUNT(*) AS count FROM workspace_repository_runs').one().count >= 200) fail(409, 'Workspace repository experiment capacity reached.');
          this.sql.exec('INSERT INTO workspace_repository_runs(id,cursor,body) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET cursor=excluded.cursor,body=excluded.body', body.run.id, body.cursor, JSON.stringify(body.run));
          projectedEvent = this.append('repository.projected', { runId: body.run.id, runSequence: body.cursor });
          return true;
        }); if(projectedEvent)this.broadcast({ type: 'workspace.event', cursor: projectedEvent.cursor, event: projectedEvent }); return json({ ok: true, accepted });
      }
      if(url.pathname==='/reserve-campaign') {
        this.role(body.actor,'editor');safeId(body.id);
        const reservation=this.ctx.storage.transactionSync(()=>{
          if(this.sql.exec('SELECT id FROM workspace_campaign_claims WHERE id = ?',body.id).toArray().length)return{ok:true,reserved:true,replayed:true};
          const total=this.sql.exec('SELECT COUNT(*) AS count FROM (SELECT id FROM workspace_campaign_claims UNION SELECT id FROM workspace_campaigns)').one().count;
          const indexed=this.sql.exec('SELECT id FROM workspace_campaigns WHERE id = ?',body.id).toArray().length;
          if(!indexed&&total>=500)fail(409,'Workspace campaign capacity reached.');
          this.sql.exec('INSERT INTO workspace_campaign_claims (id,actor,created_at) VALUES (?,?,?)',body.id,body.actor,Date.now());return{ok:true,reserved:true,replayed:false};
        });return json(reservation);
      }
      if (url.pathname === '/dataset-record') { const record=this.record('dataset',body.id);if(!record)fail(404,'Dataset not found in this workspace.');return json({ok:true,record}); }
      if (url.pathname === '/project') return json(this.project(body));
      if (url.pathname === '/handoff-project') return json(this.projectHandoff(body));
      if (url.pathname === '/commands') return json(await this.command(actor, body));
      fail(404, 'Not found.');
    } catch (error) { return json({ ok: false, error: error instanceof RequestError ? error.message : 'Workspace operation failed. Retry with the same idempotency key.' }, error instanceof RequestError ? error.status : 500); }
  }
  project(body) {
    if (body.workspaceId !== this.read('workspace')?.id || !ID.test(body.campaign?.id || '') || !Number.isSafeInteger(body.cursor) || body.cursor < 1) fail(422, 'Invalid campaign projection.');
    const frames = []; this.pendingFrames = frames; let committed=false;
    try {
      const result=this.ctx.storage.transactionSync(() => {
        const previous = this.sql.exec('SELECT cursor FROM workspace_campaigns WHERE id = ?', body.campaign.id).toArray()[0];
        if (previous && previous.cursor >= body.cursor) return { ok: true, accepted: false, replayed: true };
        if (!previous && this.sql.exec('SELECT COUNT(*) AS count FROM workspace_campaigns').one().count >= 500) fail(409, 'Workspace campaign capacity reached.');
        this.sql.exec('INSERT INTO workspace_campaigns (id,cursor,body) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET cursor = excluded.cursor, body = excluded.body', body.campaign.id, body.cursor, JSON.stringify(body));
        this.append('campaign.projected', { campaignId: body.campaign.id, campaignCursor: body.cursor, projection: body });
        return { ok: true, accepted: true, cursor: this.read('cursor') };
      });
      committed=true;return result;
    } finally { this.pendingFrames = null; if(committed)for (const frame of frames) this.broadcast(frame); }
  }
  async candidate(actor, record) {
    this.role(actor, 'editor'); safeId(record.campaignId); safeId(record.trialId);
    const response = await this.env.CAMPAIGNS.getByName(campaignName(record.campaignId, this.read('workspace').id)).fetch('https://durable.internal/snapshot');
    if (!response.ok) fail(response.status, 'Campaign is unavailable.');
    const state = (await response.json()).state;
    const trial = state.trials.find(t => t.id === record.trialId);
    if (!trial || trial.phase !== 'completed') fail(409, 'Only a completed candidate can be reviewed.');
    return { trial, campaign: state.campaigns[0] };
  }
  async command(actor, body) {
    const action = body.action, record = body.record || {};
    const admin = action?.startsWith('member.') || action === 'workspace.rename';
    this.role(actor, admin ? 'admin' : 'editor');
    if (!KEY.test(body.idempotencyKey || '')) fail(422, 'A bounded idempotency key is required.');
    if (encoder.encode(JSON.stringify(record)).byteLength > 192 * 1024) fail(413, 'Workspace record is too large.');
    const requestHash = await hash({ actor, action, record });
    const prior = this.sql.exec('SELECT hash,body FROM workspace_commands WHERE key = ?', body.idempotencyKey).toArray()[0];
    if (prior) { if (prior.hash !== requestHash) fail(409, 'This idempotency key was used for a different command.'); return { ...this.snapshot(actor), command: { ...JSON.parse(prior.body), replayed: true } }; }
    let importedDataset;
    if(action==='dataset.save')try{importedDataset=await importBenchmarkDataset(record.manifest);}catch(error){fail(422,error.message);}
    let draftDefinition = record.definition;
    if(action==='draft.save' && record.definition && typeof record.definition === 'object' && !Array.isArray(record.definition)) {
      try {
        const normalizeContainer = value => ({...value,...(value?.systemLinks===undefined?{}:{systemLinks:normalizeSystemLinks(value.systemLinks)}),...(value?.repository===undefined?{}:{repository:normalizeRepositoryPlan(value.repository)}),...(value?.search===undefined?{}:{search:normalizeSearchPolicy(value.search)})});
        draftDefinition = { ...normalizeContainer(record.definition) };
        for(const key of ['optimization','optimizationContract'])if(draftDefinition[key] && typeof draftDefinition[key] === 'object' && !Array.isArray(draftDefinition[key]))draftDefinition[key]=normalizeContainer(draftDefinition[key]);
      }
      catch(error) { fail(422,error.message); }
    }
    let evidence;
    if (['review.record','review.request','handoff.request'].includes(action)) {
      evidence = await this.candidate(actor, record);
      if(evidence.trial.selectionPending)fail(409,'Complete or explicitly stop the comparison group before reviewing or handing off this candidate.');
    }
    let deliveryIntent;
    if(action==='handoff.request') {
      if(['systemLinks','systemLinksDigest','scientificContract'].some(key=>Object.hasOwn(record,key)))fail(422,'Handoff system links come from the pinned campaign, not the request body.');
      if(!this.env.DELIVERIES)fail(503,'Delivery storage is unavailable.');
      const review=this.record('review',record.trialId),{trial,campaign}=evidence;
      if(!review||review.decision!=='approved')fail(409,'Approve the exact candidate before requesting a handoff.');
      if(!['benchmark','service'].includes(campaign.runner?.kind)||trial.mode!=='measured'||!trial.receipt||trial.eligible!==true||trial.holdout!=='passed')fail(409,'Delivery requires a measured candidate, authenticated execution receipt and passed held-out evaluation.');
      const candidateDigest=trial.candidate?.digest,contractDigest=campaign.scientificContract?.digest,evidenceDigest=trial.scientificEvidence?.digest||trial.digest;
      for(const [key,value]of Object.entries({candidateDigest,contractDigest,evidenceDigest})){if(review[key]!==value||record[key]&&record[key]!==value)fail(409,'The handoff differs from the approved evidence.');}
      try { if(canonicalJson(systemLinksDigestInput(campaign.systemLinks))!==canonicalJson(systemLinksDigestInput(campaign.scientificContract?.systemLinks)))fail(409,'Campaign system links differ from the approved scientific contract.'); }
      catch(error) { if(error instanceof RequestError)throw error;fail(422,error.message); }
      if(trial.scientificEvidence?.contractDigest!==contractDigest||trial.scientificEvidence?.candidateDigest!==candidateDigest)fail(409,'Candidate evidence differs from the approved scientific contract.');
      const id=`handoff-${body.idempotencyKey}`;
      const input={id,workspaceId:this.read('workspace').id,actor,campaignId:record.campaignId,trialId:record.trialId,target:record.target,candidateDigest,contractDigest,evidenceDigest,scientificContract:campaign.scientificContract,candidate:trial.candidate,evidence:{digest:evidenceDigest,contractDigest,candidateDigest},authorization:{reviewId:review.id,reviewer:review.actor,decision:'approved',candidateDigest,contractDigest,evidenceDigest,approvedAt:review.at}};
      try{deliveryIntent=await createDeliveryIntent(input);}catch(error){fail(422,error.message);}
      const alarm=await this.ctx.storage.getAlarm();if(alarm===null||alarm>Date.now()+15000)await this.ctx.storage.setAlarm(Date.now()+15000);
    }
    const frames = []; this.pendingFrames = frames;
    let command;
    try {
      command = this.ctx.storage.transactionSync(() => {
        this.role(actor, admin ? 'admin' : 'editor');
        const duplicate = this.sql.exec('SELECT hash,body FROM workspace_commands WHERE key = ?', body.idempotencyKey).toArray()[0];
        if (duplicate) { if (duplicate.hash !== requestHash) fail(409, 'This idempotency key was used for a different command.'); return { ...JSON.parse(duplicate.body), replayed: true }; }
        const now = Date.now(); let changed;
        if (action === 'workspace.rename') { changed = { ...this.read('workspace'), name: text(record.name,120,'Workspace name') }; this.write('workspace', changed); }
        else if (action === 'member.set' || action === 'member.remove') {
          if (!validSubject(record.subject)) fail(422, 'A valid member subject is required.');
          if (record.subject === this.read('workspace').owner) fail(409, 'The workspace owner cannot be removed or demoted.');
          if (action === 'member.set') {
            if (!['viewer','editor','admin'].includes(record.role)) fail(422, 'Use viewer, editor, or admin.');
            if (!this.sql.exec('SELECT role FROM workspace_members WHERE subject = ?',record.subject).toArray().length && this.sql.exec('SELECT COUNT(*) AS count FROM workspace_members').one().count >= 100) fail(409,'Workspace member capacity reached.');
            this.sql.exec('INSERT INTO workspace_members (subject,role,created_at) VALUES (?,?,?) ON CONFLICT(subject) DO UPDATE SET role = excluded.role', record.subject,record.role,now);
          } else this.sql.exec('DELETE FROM workspace_members WHERE subject = ?',record.subject);
          changed = { subject: record.subject, role: action === 'member.remove' ? null : record.role };
        } else if (action === 'draft.save') {
          safeId(record.id); text(record.name,160,'Draft name'); if (!record.definition || typeof record.definition !== 'object' || Array.isArray(record.definition)) fail(422,'A draft definition is required.');
          changed=this.put('draft',record.id,{name:record.name,definition:draftDefinition,actor},record.expectedRevision);
        } else if (action === 'dataset.save') {
          safeId(record.id); text(record.name,160,'Dataset name');
          if (!record.manifest || typeof record.manifest !== 'object' || Array.isArray(record.manifest)) fail(422,'A dataset manifest is required.');
          changed=publicDataset(this.put('dataset',record.id,{name:record.name,description:text(record.description||'',4000,'Description',false),manifest:importedDataset.manifest,definition:importedDataset.dataset,executable:true,actor},record.expectedRevision));
        } else if (action === 'annotation.save') {
          safeId(record.id); safeId(record.campaignId); if(record.trialId)safeId(record.trialId);
          if (!this.sql.exec('SELECT id FROM workspace_campaigns WHERE id = ?',record.campaignId).toArray().length) fail(404,'Campaign not found in this workspace.');
          changed=this.put('annotation',record.id,{campaignId:record.campaignId,trialId:record.trialId||null,text:text(record.text,8000,'Annotation'),actor},record.expectedRevision);
        } else if(action==='handoff.request') {
          const review=this.record('review',record.trialId);
          if(review?.decision!=='approved'||review.at!==deliveryIntent.authorization.approvedAt||review.candidateDigest!==deliveryIntent.candidateDigest||review.contractDigest!==deliveryIntent.contractDigest||review.evidenceDigest!==deliveryIntent.evidenceDigest)fail(409,'The approval changed while preparing the handoff.');
          changed=this.put('handoff',deliveryIntent.id,{workspaceId:deliveryIntent.workspaceId,campaignId:deliveryIntent.campaignId,trialId:deliveryIntent.trialId,target:deliveryIntent.target,candidateDigest:deliveryIntent.candidateDigest,contractDigest:deliveryIntent.contractDigest,evidenceDigest:deliveryIntent.evidenceDigest,intentDigest:deliveryIntent.digest,...(deliveryIntent.systemLinks?{systemLinks:deliveryIntent.systemLinks,systemLinksDigest:deliveryIntent.systemLinksDigest}:{}),status:'queued',actor,sourceCursor:0});
          this.sql.exec('INSERT INTO workspace_outbox (id,body,due,attempts) VALUES (?,?,?,0)',deliveryIntent.id,JSON.stringify(deliveryIntent),now);
        } else if (action === 'review.request' || action === 'review.record') {
          const {trial,campaign}=evidence;
          if (action === 'review.record' && !['approved','rejected'].includes(record.decision)) fail(422,'Choose approved or rejected.');
          if (action === 'review.record' && record.decision === 'approved' && (trial.eligible === false || trial.critical || trial.holdout !== 'passed')) fail(409,'Approval requires eligibility, no critical failures, and a passed held-out evaluation.');
          const digest=trial.candidate?.digest||trial.candidateArtifact?.digest||trial.revision;
          const value={campaignId:record.campaignId,trialId:record.trialId,candidateDigest:digest,contractDigest:campaign.scientificContract?.digest||campaign.contractId,evidenceDigest:trial.scientificEvidence?.digest||trial.digest||null,...(campaign.scientificContract?.systemLinksDigest?{systemLinksDigest:campaign.scientificContract.systemLinksDigest}:{}),actor,at:now};
          if(action==='review.request')changed=this.put('review-request',record.trialId,value);
          else { changed=this.put('review',record.trialId,{...value,decision:record.decision,note:text(record.note,8000,'Decision note')}); this.sql.exec('DELETE FROM workspace_records WHERE kind = ? AND id = ?','review-request',record.trialId); }
        } else fail(422,'Unsupported workspace action.');
        this.append(action,{actor,record:changed});
        const accepted={action,idempotencyKey:body.idempotencyKey,acceptedAt:now,cursor:this.read('cursor'),record:changed,replayed:false};
        this.sql.exec('INSERT INTO workspace_commands (key,hash,body) VALUES (?,?,?)',body.idempotencyKey,requestHash,JSON.stringify(accepted));
        return accepted;
      });
    } finally { this.pendingFrames=null; }
    for(const frame of frames)this.broadcast(frame);
    if(deliveryIntent)await this.ctx.storage.setAlarm(Date.now()+1);
    if(action==='member.remove')for(const socket of this.ctx.getWebSockets()){if(socket.deserializeAttachment()?.actor===record.subject)try{socket.send(JSON.stringify({type:'access.revoked'}));socket.close(1008,'Workspace access removed.');}catch{}}
    return {...this.snapshot(actor),command};
  }
  projectHandoff(body) {
    if(body.workspaceId!==this.read('workspace')?.id||!ID.test(body.id||'')||!Number.isSafeInteger(body.cursor)||body.cursor<1||body.handoff?.id!==body.id)fail(422,'Invalid handoff projection.');
    const frames=[];this.pendingFrames=frames;let committed=false;
    try{const result=this.ctx.storage.transactionSync(()=>{
      const prior=this.record('handoff',body.id);if(!prior)fail(404,'Handoff intent is not registered in the workspace.');
      if((prior.sourceCursor||0)>=body.cursor)return{ok:true,accepted:false,replayed:true};
      for(const key of ['workspaceId','campaignId','trialId','target','candidateDigest','contractDigest','evidenceDigest','systemLinksDigest'])if(prior[key]!==body.handoff[key])fail(409,'Handoff projection changed approved artifacts or system links.');
      if(prior.intentDigest&&prior.intentDigest!==body.handoff.intentDigest)fail(409,'Handoff projection changed the approved intent.');
      if(canonicalJson(prior.systemLinks||null)!==canonicalJson(body.handoff.systemLinks||null))fail(409,'Handoff projection changed pinned system links.');
      const record=this.put('handoff',body.id,{...body.handoff,sourceCursor:body.cursor});this.append('handoff.projected',{record});return{ok:true,accepted:true};
    });committed=true;return result;}finally{this.pendingFrames=null;if(committed)for(const frame of frames)this.broadcast(frame);}
  }
  async alarm() {
    // A durable lease is committed before crossing to DeliveryDO. Lost replies
    // reinitialize the same immutable handoff identity, never a new operation.
    await this.ctx.storage.setAlarm(Date.now()+15000);
    try {
      for(let i=0;i<4;i++) {
        const item=this.ctx.storage.transactionSync(()=>{
          const row=this.sql.exec('SELECT id,body,due,attempts FROM workspace_outbox WHERE due <= ? ORDER BY due LIMIT 1',Date.now()).toArray()[0];if(!row)return null;
          this.sql.exec('UPDATE workspace_outbox SET due = ?, attempts = attempts + 1 WHERE id = ?',Date.now()+30000,row.id);return row;
        });
        if(!item)break;
        let succeeded=false;
        try {
          const intent=JSON.parse(item.body),review=this.record('review',intent.trialId);
          if(review?.decision!=='approved'||review.id!==intent.authorization.reviewId||review.at!==intent.authorization.approvedAt||review.candidateDigest!==intent.candidateDigest||review.contractDigest!==intent.contractDigest||review.evidenceDigest!==intent.evidenceDigest) {
            this.ctx.storage.transactionSync(()=>{this.sql.exec('DELETE FROM workspace_outbox WHERE id = ?',item.id);const old=this.record('handoff',item.id);this.put('handoff',item.id,{...old,status:'cancelled',reason:'The approval changed before dispatch.'});this.append('handoff.cancelled',{id:item.id});});
            continue;
          }
          const response=await this.env.DELIVERIES.getByName(`workspace:${intent.workspaceId}:handoff:${intent.id}`).fetch(internalRequest('/initialize',intent));succeeded=response.ok;await response.body?.cancel();
        } catch {}
        this.ctx.storage.transactionSync(()=>{if(succeeded)this.sql.exec('DELETE FROM workspace_outbox WHERE id = ?',item.id);else this.sql.exec('UPDATE workspace_outbox SET due = ? WHERE id = ?',Date.now()+Math.min(60000,1000*2**Math.min(6,item.attempts)),item.id);});
      }
    } finally {
      const due=this.sql.exec('SELECT MIN(due) AS due FROM workspace_outbox').one().due;
      if(due===null)await this.ctx.storage.deleteAlarm();else await this.ctx.storage.setAlarm(Math.max(Date.now()+25,due));
    }
  }
  broadcast(frame) { for(const socket of this.ctx.getWebSockets()){try{const a=socket.deserializeAttachment();this.role(a?.actor);socket.send(JSON.stringify(frame));socket.serializeAttachment({...a,cursor:frame.cursor});}catch{try{socket.send(JSON.stringify({type:'access.revoked'}));socket.close(1008,'Workspace access unavailable.');}catch{}}} }
  stream(request,actor) {
    this.role(actor); if(request.headers.get('upgrade')?.toLowerCase()!=='websocket')fail(426,'A WebSocket upgrade is required.');
    if(this.ctx.getWebSockets().length>=128)fail(429,'Workspace stream capacity reached.');
    const [client,server]=Object.values(new WebSocketPair());this.ctx.acceptWebSocket(server);server.serializeAttachment({actor,cursor:0});this.sendReplay(server,new URL(request.url).searchParams.get('cursor'));return new Response(null,{status:101,webSocket:client});
  }
  sendReplay(socket,raw) {
    const a=socket.deserializeAttachment();this.role(a?.actor);
    const cursor=this.read('cursor')||0,after=typeof raw==='number'?raw:raw!==null&&/^\d+$/.test(raw)?Number(raw):null;
    const first=this.sql.exec('SELECT MIN(cursor) AS first FROM workspace_frames').one().first??cursor+1;
    if(!Number.isSafeInteger(after)||after<first-1||after>cursor||after<0||cursor-after>REPLAY_LIMIT)socket.send(JSON.stringify({type:'workspace.snapshot',reset:raw!==null,...this.snapshot(a.actor)}));
    else {socket.send(JSON.stringify({type:'workspace.resume',cursor:after,latestCursor:cursor}));for(const row of this.sql.exec('SELECT body FROM workspace_frames WHERE cursor > ? ORDER BY cursor LIMIT ?',after,REPLAY_LIMIT))socket.send(row.body);socket.send(JSON.stringify({type:'workspace.ready',cursor}));}
    socket.serializeAttachment({...a,cursor});
  }
  webSocketMessage(socket,message){try{this.role(socket.deserializeAttachment()?.actor);if(typeof message!=='string'||encoder.encode(message).byteLength>2048)fail(400,'Invalid message.');const body=JSON.parse(message);if(body.type==='ping')socket.send(JSON.stringify({type:'pong',cursor:this.read('cursor')||0}));else if(body.type==='resume')this.sendReplay(socket,body.cursor);else fail(400,'Use HTTP commands.');}catch{try{socket.close(1008,'Unauthorized or invalid stream message.');}catch{}}}
  webSocketClose(socket,code,reason){try{if(code>=1000&&code<5000&&![1004,1005,1006,1015].includes(code))socket.close(code,reason);else socket.close();}catch{}}
  webSocketError(socket){try{socket.close(1011,'Reconnect to resume.');}catch{}}
}
