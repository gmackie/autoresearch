// Actual SQLite and alarms; receiver is an isolated fake service, never an external product.
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { buildBackendModules } from '../build-backend.mjs';
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from 'miniflare';
import { createArtifact, createCandidateArtifact } from '../../src/scientific-contract.js';
import { createBenchmarkCampaignDefinition } from '../../backend/scientific.js';
import { DELIVERY_PROTOCOL, DELIVERY_RECEIPT_SCHEMA } from '../../backend/delivery.js';
import { projectPath, tempDirectory, compatibilityDate, waitUntil } from './helpers.mjs';

const bundle = await buildBackendModules({ entryPoint: projectPath('backend/delivery-do.js') });
const script = bundle.script + `
import { DurableObject as ProjectionBase } from 'cloudflare:workers';
export class ProjectionDO extends ProjectionBase {
  constructor(ctx,env){super(ctx,env);this.ctx=ctx;}
  async fetch(request){if(request.method==='POST'){await this.ctx.storage.put('last',await request.json());return Response.json({ok:true});}return Response.json(await this.ctx.storage.get('last')||{});}
}
export default {fetch(request,env){return new URL(request.url).pathname==='/projection'?env.WORKSPACES.getByName('workspace:workspace-delivery').fetch(request):env.DELIVERIES.getByName('handoff-test').fetch(request);}};
`;
const candidate = await createCandidateArtifact({ topK: 2 });
const links = { source: { repositoryId: 'repo-workerd', revision: '1'.repeat(40), treeOid: '2'.repeat(40), manifestDigest: `sha256:${'3'.repeat(64)}` }, runway: { workspaceId: 'runway-workerd', planId: 'preview-plan', planRevision: `sha256:${'4'.repeat(64)}` } };
const { scientificContract } = await createBenchmarkCampaignDefinition({ systemLinks: links });
const input = { id: 'actual-handoff', workspaceId: 'workspace-delivery', actor: 'owner', campaignId: 'campaign', trialId: 'trial', target: 'runway', candidateDigest: candidate.digest, contractDigest: scientificContract.digest, evidenceDigest: `sha256:${'d'.repeat(64)}`, scientificContract, candidate };
input.evidence = { digest: input.evidenceDigest, contractDigest: input.contractDigest, candidateDigest: input.candidateDigest };
input.authorization = { reviewId: 'approved-review', reviewer: 'owner', decision: 'approved', approvedAt: Date.now(), candidateDigest: input.candidateDigest, contractDigest: input.contractDigest, evidenceDigest: input.evidenceDigest };
const token = crypto.randomUUID() + crypto.randomUUID();
const directory = await tempDirectory('autoresearch-delivery-workerd-');
let intent, receipt, submissions = 0, statusChecks = 0, canReconcile = false, mf;
const envelope = (status, extra = {}) => ({ protocol: DELIVERY_PROTOCOL, intentId: intent.id, intentDigest: intent.digest, workspaceId: intent.workspaceId, target: intent.target, status, ...extra });
const receiver = async request => {
  assert.equal(request.headers.get('authorization'), `Bearer ${token}`);
  if (new URL(request.url).pathname.endsWith('/capabilities')) return Response.json({ protocol: DELIVERY_PROTOCOL, actions: ['create-preview-request'], idempotentSubmit: true, statusByIntent: true, exactDigestVerification: true });
  if (request.method === 'POST') {
    submissions++; intent = (await request.json()).intent;
    assert.deepEqual(intent.systemLinks, scientificContract.systemLinks); assert.equal(intent.systemLinksDigest, scientificContract.systemLinksDigest);
    receipt = await createArtifact(DELIVERY_RECEIPT_SCHEMA, { protocol: DELIVERY_PROTOCOL, intentId: intent.id, intentDigest: intent.digest, workspaceId: intent.workspaceId, target: intent.target, action: intent.action, candidateDigest: intent.candidateDigest, contractDigest: intent.contractDigest, evidenceDigest: intent.evidenceDigest, systemLinksDigest: intent.systemLinksDigest, downstreamId: 'external-preview-once', status: 'succeeded' });
    // A downstream operation exists, but its acknowledgement does not reach the caller.
    return Response.json({ error: 'Test acknowledgement loss' }, { status: 503 });
  }
  statusChecks++;
  return Response.json(canReconcile ? envelope('succeeded', { receipt }) : envelope('unknown'));
};
const options = { ...convertV4MiniflareOptions({ name: 'delivery-workerd', modules: bundle.modules.map((module,index)=>index===0?{...module,contents:script}:module), modulesRoot: bundle.modulesRoot, compatibilityDate, cf: false, bindings: { RESEARCH_RUNWAY_TOKEN: token }, durableObjects: { DELIVERIES: { className: 'DeliveryDO', useSQLite: true }, WORKSPACES: { className: 'ProjectionDO', useSQLite: true } }, serviceBindings: { RESEARCH_RUNWAY: receiver }, resourcePersistencePath: directory, log: new Log(LogLevel.ERROR), outboundService: () => new Response('External traffic disabled', { status: 503 }) }), enableDevRegistry: false };
async function api(path, body) { const response = await mf.dispatchFetch(`http://localhost${path}`, { method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : {}, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: response.status, body: await response.json() }; }
try {
  mf = new Miniflare(options);
  const created = await api('/initialize', input); assert.equal(created.status, 201);
  await waitUntil(async () => (await api('/snapshot')).body.handoff.status === 'unknown', 'The first dispatch did not preserve its ambiguous result.', 10000);
  assert.equal(submissions, 1);
  await mf.dispose(); mf = null; // All control-plane memory is gone; SQLite remains.
  canReconcile = true; mf = new Miniflare(options);
  await waitUntil(async () => (await api('/snapshot')).body.handoff.status === 'succeeded', 'Persisted handoff did not reconcile after process restart.', 15000);
  const done = await api('/snapshot'); assert.equal(done.body.handoff.receipt.downstreamId, 'external-preview-once'); assert.equal(submissions, 1);
  assert.equal(done.body.handoff.target, 'runway'); assert.deepEqual(done.body.handoff.systemLinks, scientificContract.systemLinks); assert.equal(done.body.handoff.systemLinksDigest, scientificContract.systemLinksDigest);
  await waitUntil(async () => (await api('/projection')).body.handoff?.status === 'succeeded', 'Workspace handoff projection did not settle.');
  assert.equal((await api('/initialize', input)).body.created, false); assert.equal(submissions, 1);
  assert.ok(statusChecks >= 1);
  console.log(JSON.stringify({ ok: true, runtime: 'workerd', checks: ['private Runway service credential', 'capability gate', 'approved Source and Runway pins', 'SQLite intent', 'real alarm dispatch', 'lost acknowledgement', 'process restart', 'status reconciliation without duplicate submission', 'workspace projection preserves context'], submissions, statusChecks, compatibilityDate, externalRequests: 'disabled' }));
} finally { try { await mf?.dispose(); } finally { await rm(directory, { recursive: true, force: true }); } }
