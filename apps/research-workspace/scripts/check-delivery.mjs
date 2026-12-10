import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { createCandidateArtifact, createArtifact } from '../src/scientific-contract.js';
import { createBenchmarkCampaignDefinition } from '../backend/scientific.js';
import { createDeliveryIntent, deliveryConfiguration, DELIVERY_PROTOCOL, DELIVERY_RECEIPT_SCHEMA, DELIVERY_INTENT_SCHEMA, discoverDeliveryCapabilities, reconcileDelivery, submitDelivery, validateDeliveryReceipt, verifyDeliveryIntent } from '../backend/delivery.js';

let passed = 0;
const check = async (name, run) => { await run(); console.log(`PASS ${name}`); passed++; };
const candidate = await createCandidateArtifact({ topK: 2 });
const digest = `sha256:${'a'.repeat(64)}`, evidenceDigest = `sha256:${'b'.repeat(64)}`;
const links = { source: { repositoryId: 'repo-delivery', revision: '1'.repeat(40), treeOid: '2'.repeat(40), manifestDigest: `sha256:${'3'.repeat(64)}` }, runway: { workspaceId: 'runway-workspace', planId: 'preview-plan', planRevision: `sha256:${'4'.repeat(64)}` } };
const { scientificContract } = await createBenchmarkCampaignDefinition({ systemLinks: links });
const contractDigest = scientificContract.digest;
const input = { id: 'handoff-once', workspaceId: 'workspace-1', actor: 'owner-1', campaignId: 'campaign-1', trialId: 'trial-1', target: 'source', candidateDigest: candidate.digest, contractDigest, evidenceDigest, scientificContract, candidate, evidence: { digest: evidenceDigest, contractDigest, candidateDigest: candidate.digest }, authorization: { reviewId: 'review-1', reviewer: 'owner-1', decision: 'approved', approvedAt: 1000, candidateDigest: candidate.digest, contractDigest, evidenceDigest } };
const intent = await createDeliveryIntent(input);
const capabilities = { protocol: DELIVERY_PROTOCOL, actions: ['create-draft-change'], idempotentSubmit: true, statusByIntent: true, exactDigestVerification: true };
const token = crypto.randomUUID() + crypto.randomUUID();
const receipt = await createArtifact(DELIVERY_RECEIPT_SCHEMA, { protocol: DELIVERY_PROTOCOL, intentId: intent.id, intentDigest: intent.digest, workspaceId: intent.workspaceId, target: intent.target, action: intent.action, candidateDigest: intent.candidateDigest, contractDigest: intent.contractDigest, evidenceDigest: intent.evidenceDigest, downstreamId: 'draft-123', status: 'succeeded', url: 'https://example.test/changes/draft-123' });
const status = { protocol: DELIVERY_PROTOCOL, intentId: intent.id, intentDigest: intent.digest, workspaceId: intent.workspaceId, target: intent.target, status: 'succeeded', receipt };
const calls = [];
const target = { async fetch(request) { calls.push({ url: request.url, method: request.method, authorization: request.headers.get('authorization'), key: request.headers.get('idempotency-key') }); if (request.url.endsWith('/capabilities')) return Response.json(capabilities); return Response.json(status); } };
const env = { RESEARCH_SOURCE: target, RESEARCH_SOURCE_TOKEN: token };

await check('Handoff locks the exact approved candidate, contract and evidence', async () => {
  assert.equal(intent.action, 'create-draft-change'); assert.equal(intent.policy.mergeAuthorized, false); assert.equal(intent.policy.productionDeployAuthorized, false);
  await assert.rejects(() => createDeliveryIntent({ ...input, candidateDigest: digest }), /different candidateDigest/);
  await assert.rejects(() => createDeliveryIntent({ ...input, authorization: { ...input.authorization, decision: 'pending' } }), /approved review/);
  await assert.rejects(() => createDeliveryIntent({ ...input, candidate: { ...candidate, configuration: { topK: 5 } } }), /digest/);
  assert.deepEqual(intent.systemLinks, scientificContract.systemLinks); assert.equal(intent.systemLinksDigest, scientificContract.systemLinksDigest);
  assert.equal(intent.authorization.systemLinksDigest, scientificContract.systemLinksDigest);
  await assert.rejects(() => createDeliveryIntent({ ...input, systemLinks: { ...links, source: { ...links.source, revision: '5'.repeat(40) } } }), /pinned scientific contract/);
  const other = await createBenchmarkCampaignDefinition({ systemLinks: { ...links, source: { ...links.source, revision: '6'.repeat(40) } } });
  await assert.rejects(() => createDeliveryIntent({ ...input, scientificContract: other.scientificContract }), /approved contract/);
});
await check('New Source and Runway requests require complete approved pins', async () => {
  const { scientificContract: ignored, ...unlinked } = input;
  await assert.rejects(() => createDeliveryIntent(unlinked), /pinned repository/);
  await assert.rejects(() => createDeliveryIntent({ ...unlinked, target: 'runway' }), /pinned repository/);
  const partial = await createBenchmarkCampaignDefinition({ systemLinks: { source: { repositoryId: links.source.repositoryId, revision: links.source.revision } } });
  const withContract = contract => ({ ...input, scientificContract: contract, contractDigest: contract.digest, evidence: { ...input.evidence, contractDigest: contract.digest }, authorization: { ...input.authorization, contractDigest: contract.digest } });
  await assert.rejects(() => createDeliveryIntent(withContract(partial.scientificContract)), /tree OID/);
  const statusOnly = await createBenchmarkCampaignDefinition({ systemLinks: { ...links, runway: { workspaceId: 'runway-workspace', deploymentId: 'deployment-reference' } } });
  await assert.rejects(() => createDeliveryIntent({ ...withContract(statusOnly.scientificContract), target: 'runway' }), /plan ID/);
  const runway = await createDeliveryIntent({ ...input, target: 'runway' });
  assert.equal(runway.target, 'runway'); assert.equal(runway.action, 'create-preview-request');
  assert.equal(runway.systemLinks.source.treeOid, links.source.treeOid); assert.equal(runway.systemLinks.source.treeDigest, undefined);
  assert.notEqual(runway.digest, intent.digest);
});
await check('Legacy intents preserve their exact identity and Flightdeck never reroutes to Runway', async () => {
  const { scientificContract: ignored, ...unlinked } = input;
  const legacy = await createDeliveryIntent({ ...unlinked, target: 'flightdeck' });
  assert.equal(legacy.systemLinks, undefined); assert.equal(legacy.target, 'flightdeck');
  const legacySource = await createArtifact(DELIVERY_INTENT_SCHEMA, { ...legacy, target: 'source', action: 'create-draft-change' });
  assert.equal(await verifyDeliveryIntent(legacySource), true);
  assert.equal(deliveryConfiguration('flightdeck', { RESEARCH_RUNWAY: target, RESEARCH_RUNWAY_TOKEN: token }).configured, false);
  assert.equal(deliveryConfiguration('flightdeck', { RESEARCH_DELIVERY: target, RESEARCH_DELIVERY_TOKEN: token }).configured, true);
  assert.equal(deliveryConfiguration('runway', { RESEARCH_DELIVERY: target, RESEARCH_DELIVERY_TOKEN: token }).configured, false);
  assert.equal(deliveryConfiguration('runway', { RESEARCH_RUNWAY: target, RESEARCH_RUNWAY_TOKEN: token }).configured, true);
  let destination;
  const pending = await reconcileDelivery(legacy, { RESEARCH_DELIVERY_TOKEN: token, RESEARCH_DELIVERY: { fetch(request) { destination = request.url; return Response.json({ protocol: DELIVERY_PROTOCOL, intentId: legacy.id, intentDigest: legacy.digest, workspaceId: legacy.workspaceId, target: 'flightdeck', status: 'running' }); } }, RESEARCH_RUNWAY: { fetch() { throw new Error('Legacy intent was retargeted'); } }, RESEARCH_RUNWAY_TOKEN: token });
  assert.equal(pending.target, 'flightdeck'); assert.match(destination, /handoffs\/handoff-once$/);
});
await check('Missing service bindings stay unavailable and never become simulated delivery', () => {
  assert.equal(deliveryConfiguration('verify', {}).configured, false); assert.match(deliveryConfiguration('verify', {}).missing, /RESEARCH_VERIFY/);
  assert.throws(() => deliveryConfiguration('arbitrary-url', env), /Unsupported/);
  assert.throws(() => deliveryConfiguration('constructor', env), /Unsupported/);
});
await check('Capability discovery precedes an authenticated idempotent submission', async () => {
  await assert.rejects(() => submitDelivery(intent, env, null), /capabilities/);
  const found = await discoverDeliveryCapabilities(intent, env);
  const done = await submitDelivery(intent, env, found); assert.equal(done.status, 'succeeded');
  assert.equal(calls[0].url, 'https://delivery.internal/v1/research/capabilities');
  assert.equal(calls[1].url, 'https://delivery.internal/v1/research/handoffs'); assert.equal(calls[1].key, input.id); assert.equal(calls[1].authorization, `Bearer ${token}`);
});
await check('Receivers without exact-digest guarantees cannot accept research handoffs', async () => {
  const unsafe = { ...env, RESEARCH_SOURCE: { fetch: () => Response.json({ ...capabilities, exactDigestVerification: false }) } };
  await assert.rejects(() => discoverDeliveryCapabilities(intent, unsafe), /exact artifact/);
});
await check('Mismatched receipts, redirects and ambiguous requests fail closed', async () => {
  const wrong = await createArtifact(DELIVERY_RECEIPT_SCHEMA, { ...receipt, candidateDigest: digest });
  await assert.rejects(() => validateDeliveryReceipt(wrong, intent), /candidateDigest/);
  await assert.rejects(() => reconcileDelivery(intent, { ...env, RESEARCH_SOURCE: { fetch: () => new Response(null, { status: 307, headers: { location: 'https://untrusted.invalid' } }) } }), /redirect/);
  await assert.rejects(() => submitDelivery(intent, { ...env, RESEARCH_SOURCE: { fetch: () => { throw new Error('Acknowledgement lost'); } } }, capabilities), error => error.ambiguous && error.code === 'DELIVERY_TRANSPORT');
});

// SQLite-backed deterministic crash/restart and lost-acknowledgement checks.
// The production class is bundled unchanged apart from a minimal DurableObject base.
const output = await build({ entryPoints: [new URL('../backend/delivery-do.js', import.meta.url).pathname], bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', plugins: [{ name: 'durable-object-base', setup(build) { build.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'cloudflare:workers', namespace: 'test-base' })); build.onLoad({ filter: /.*/, namespace: 'test-base' }, () => ({ contents: 'export class DurableObject { constructor(ctx,env){this.ctx=ctx;this.env=env;} }', loader: 'js' })); } }] });
const { DeliveryDO } = await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);
const sqlite = new DatabaseSync(':memory:');
const previousNow = Date.now; let clock = previousNow(), alarmAt = null;
Date.now = () => clock;
const storage = { sql: { exec(query, ...values) { const rows = sqlite.prepare(query).all(...values); return { toArray: () => rows, [Symbol.iterator]: () => rows[Symbol.iterator]() }; } }, transactionSync(fn) { sqlite.exec('BEGIN'); try { const result = fn(); sqlite.exec('COMMIT'); return result; } catch (error) { sqlite.exec('ROLLBACK'); throw error; } }, async setAlarm(at) { alarmAt = at; }, async deleteAlarm() { alarmAt = null; } };
const ctx = { storage };
const projections = [], submissions = [];
const durableEnv = { ...env, WORKSPACES: { getByName() { return { async fetch(request) { projections.push(await request.json()); return Response.json({ ok: true }); } }; } }, RESEARCH_SOURCE: { async fetch(request) {
  if (request.url.endsWith('/capabilities')) return Response.json(capabilities);
  if (request.method === 'POST') { submissions.push(await request.json()); throw new Error('Provider created the draft but acknowledgement was lost'); }
  return Response.json(status);
} } };
let object = new DeliveryDO(ctx, durableEnv);
const request = (path, body) => new Request(`https://durable.internal${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const tick = async () => { assert.ok(Number.isFinite(alarmAt)); clock = Math.max(clock + 1, alarmAt); alarmAt = null; await object.alarm(); };
try {
  await check('Durable submission persists intent and survives a lost acknowledgement', async () => {
    const created = await object.fetch(request('/initialize', input)); assert.equal(created.status, 201);
    assert.equal((await created.json()).handoff.status, 'queued');
    await tick(); assert.equal(object.snapshot().handoff.status, 'ready');
    await tick(); assert.equal(object.snapshot().handoff.status, 'unknown'); assert.equal(submissions.length, 1);
    object = new DeliveryDO(ctx, durableEnv); // Crash/eviction discards all instance memory.
    await tick(); assert.equal(object.snapshot().handoff.status, 'succeeded'); assert.equal(submissions.length, 1);
    assert.equal(object.snapshot().handoff.receipt.downstreamId, 'draft-123'); assert.equal(projections.at(-1).handoff.status, 'succeeded');
  });
  await check('Repeated initialization and reconciliation do not duplicate a completed side effect', async () => {
    const duplicate = await object.fetch(request('/initialize', input)); assert.equal(duplicate.status, 200); assert.equal((await duplicate.json()).created, false);
    assert.equal((await object.fetch(request('/reconcile', { id: input.id, workspaceId: input.workspaceId }))).status, 200);
    assert.equal(submissions.length, 1); assert.equal(object.snapshot().handoff.status, 'succeeded');
    const different = { ...input, target: 'verify' }; const conflict = await object.fetch(request('/initialize', different)); assert.equal(conflict.status, 409);
  });
} finally { Date.now = previousNow; sqlite.close(); }
console.log(`\n${passed} delivery scenarios passed.`);
