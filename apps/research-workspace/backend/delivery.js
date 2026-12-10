import { canonicalJson, createArtifact, hashArtifact, verifyArtifact, verifyScientificContract } from '../src/scientific-contract.js';
import { hasSystemLinks, systemLinksDigestInput } from '../src/system-links.js';
import { REPOSITORY_CONTRACT_SCHEMA, verifyRepositoryContract } from '../src/repository-contract.js';

export const DELIVERY_PROTOCOL = 'autoresearch.delivery.v1';
export const DELIVERY_INTENT_SCHEMA = 'autoresearch.delivery-intent.v1';
export const DELIVERY_RECEIPT_SCHEMA = 'autoresearch.delivery-receipt.v1';
export const MAX_DELIVERY_INTENT_BYTES = 2 * 1024 * 1024;
export const DELIVERY_TARGETS = Object.freeze({
  source: { binding: 'RESEARCH_SOURCE', secret: 'RESEARCH_SOURCE_TOKEN', action: 'create-draft-change' },
  verify: { binding: 'RESEARCH_VERIFY', secret: 'RESEARCH_VERIFY_TOKEN', action: 'verify-candidate' },
  approval: { binding: 'RESEARCH_APPROVAL', secret: 'RESEARCH_APPROVAL_TOKEN', action: 'record-evidence-request' },
  runway: { binding: 'RESEARCH_RUNWAY', secret: 'RESEARCH_RUNWAY_TOKEN', action: 'create-preview-request' },
  // This is an immutable legacy target, not an alias for the new Runway binding.
  flightdeck: { binding: 'RESEARCH_DELIVERY', secret: 'RESEARCH_DELIVERY_TOKEN', action: 'create-preview-request' },
});
const HASH = /^sha256:[a-f0-9]{64}$/;
const GIT_OID = /^[a-f0-9]{40}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
const MAX_RESPONSE_BYTES = 128 * 1024;
const TIMEOUT_MS = 10000;
export class DeliveryError extends Error {
  constructor(message, { code = 'DELIVERY_INVALID', status = 422, ambiguous = false, retryable = false } = {}) { super(message); this.name = 'DeliveryError'; this.code = code; this.status = status; this.ambiguous = ambiguous; this.retryable = retryable; }
}
const need = (condition, message) => { if (!condition) throw new DeliveryError(message); };

async function pinnedContext(input, { legacySource = false } = {}) {
  let systemLinks, systemLinksDigest;
  if (input.scientificContract !== undefined) {
    if (input.scientificContract.schema === REPOSITORY_CONTRACT_SCHEMA) await verifyRepositoryContract(input.scientificContract);
    else await verifyScientificContract(input.scientificContract);
    need(input.scientificContract.digest === input.contractDigest, 'The handoff scientific contract differs from the approved contract.');
    if (hasSystemLinks(input.scientificContract.systemLinks)) {
      systemLinks = systemLinksDigestInput(input.scientificContract.systemLinks);
      systemLinksDigest = input.scientificContract.systemLinksDigest;
    }
  }
  if (input.systemLinks !== undefined) need(systemLinks && canonicalJson(systemLinksDigestInput(input.systemLinks)) === canonicalJson(systemLinks), 'Handoff system links must come from the pinned scientific contract.');
  for (const value of [input.systemLinksDigest, input.authorization?.systemLinksDigest, input.evidence?.systemLinksDigest]) if (value !== undefined) need(value === systemLinksDigest, 'Handoff system links differ from the approved context.');
  if (input.target === 'runway' || input.target === 'source' && !(legacySource && !systemLinks)) {
    const source = systemLinks?.source;
    need(source?.repositoryId && GIT_OID.test(source.revision || '') && GIT_OID.test(source.treeOid || '') && HASH.test(source.manifestDigest || ''), 'Source handoffs require a pinned repository, exact revision, tree OID, and manifest digest in the scientific contract.');
  }
  if (input.target === 'runway') {
    const runway = systemLinks?.runway;
    need(runway?.workspaceId && runway.planId && HASH.test(runway.planRevision || ''), 'Runway previews require a pinned workspace, plan ID, and exact plan revision in the scientific contract.');
  }
  return systemLinks ? { scientificContract: input.scientificContract, systemLinks, systemLinksDigest } : {};
}

/** WorkspaceDO supplies the durable approved review; no approval assertion is accepted from a browser. */
async function buildDeliveryIntent(input, { legacySource = false } = {}) {
  need(input && typeof input === 'object' && !Array.isArray(input), 'A handoff request is required.');
  for (const key of ['id', 'workspaceId', 'campaignId', 'trialId']) need(ID.test(input[key] || ''), `Handoff ${key} is invalid.`);
  need(typeof input.actor === 'string' && input.actor.length > 0 && input.actor.length <= 512, 'Handoff actor is required.');
  const target = Object.hasOwn(DELIVERY_TARGETS, input.target) ? DELIVERY_TARGETS[input.target] : null; need(target, 'Choose an installed handoff target.');
  for (const key of ['candidateDigest', 'contractDigest', 'evidenceDigest']) need(HASH.test(input[key] || ''), `Handoff ${key} must be immutable.`);
  const authorization = input.authorization;
  need(authorization?.decision === 'approved' && ID.test(authorization.reviewId || '') && typeof authorization.reviewer === 'string' && authorization.reviewer.length > 0 && Number.isFinite(authorization.approvedAt), 'A durable approved review is required before requesting delivery.');
  for (const key of ['candidateDigest', 'contractDigest', 'evidenceDigest']) need(authorization[key] === input[key], `The approved review refers to a different ${key}.`);
  await verifyArtifact(input.candidate);
  if (input.candidate.schema === 'autoresearch.repository-candidate-reference.v1') {
    need(input.scientificContract?.schema === REPOSITORY_CONTRACT_SCHEMA, 'A repository artifact reference requires its exact scientific contract.');
    need(input.candidate.candidateDigest === input.candidateDigest && input.candidate.contractDigest === input.contractDigest && input.candidate.sourceDigest === input.scientificContract.source.snapshotDigest, 'The repository artifact reference differs from the approved source and candidate.');
    need(input.candidate.trialId === input.trialId && GIT_OID.test(input.candidate.treeOid || '') && input.candidate.artifactAccess === 'separately-authorized', 'The repository artifact reference is incomplete.');
    for (const key of ['snapshotDigest','manifestDigest','parentDigest','patchDigest']) need(HASH.test(input.candidate[key] || ''), `Repository handoff ${key} must be immutable.`);
  } else need(input.candidate.digest === input.candidateDigest, 'The candidate differs from the approved artifact.');
  need(input.evidence && input.evidence.digest === input.evidenceDigest && input.evidence.contractDigest === input.contractDigest && input.evidence.candidateDigest === input.candidateDigest, 'Evidence references differ from the approved candidate and contract.');
  const context = await pinnedContext(input, { legacySource });
  let repositoryValidation = {};
  if (input.scientificContract?.schema === REPOSITORY_CONTRACT_SCHEMA) {
    await verifyArtifact(input.validation, 'autoresearch.repository-validation.v1');
    need(input.validation.status === 'passed' && input.validation.candidateDigest === input.candidateDigest && input.validation.contractDigest === input.contractDigest && input.validation.candidateId === input.trialId, 'Repository delivery requires passed final validation of the exact candidate.');
    need(authorization.validationDigest === input.validation.digest, 'Repository approval must pin the independent final validation.');
    for (const key of ['baselineEvidenceDigest','candidateEvidenceDigest']) need(HASH.test(input.validation[key] || ''), 'Final validation must pin both independently measured results.');
    repositoryValidation = { validation: input.validation, validationDigest: input.validation.digest };
  }
  // Only immutable descriptors travel here. Artifact fetch must be separately authorized.
  return createArtifact(DELIVERY_INTENT_SCHEMA, {
    protocol: DELIVERY_PROTOCOL, id: input.id, workspaceId: input.workspaceId, actor: input.actor,
    campaignId: input.campaignId, trialId: input.trialId, target: input.target, action: target.action,
    candidateDigest: input.candidateDigest, contractDigest: input.contractDigest, evidenceDigest: input.evidenceDigest,
    ...context,
    ...repositoryValidation,
    candidate: input.candidate, evidence: { digest: input.evidenceDigest, contractDigest: input.contractDigest, candidateDigest: input.candidateDigest },
    authorization: { reviewId: authorization.reviewId, reviewer: authorization.reviewer, decision: 'approved', approvedAt: authorization.approvedAt, candidateDigest: input.candidateDigest, contractDigest: input.contractDigest, evidenceDigest: input.evidenceDigest, ...(context.systemLinksDigest ? { systemLinksDigest: context.systemLinksDigest } : {}), ...(repositoryValidation.validationDigest ? { validationDigest: repositoryValidation.validationDigest } : {}) },
    policy: { mergeAuthorized: false, productionDeployAuthorized: false, reauthorizeForChangedDigest: true },
  });
}

export const createDeliveryIntent = input => buildDeliveryIntent(input);

/** Historical intents are verified without rewriting their original target or approvals. */
export async function verifyDeliveryIntent(intent) {
  await verifyArtifact(intent, DELIVERY_INTENT_SCHEMA);
  const reconstructed = await buildDeliveryIntent(intent, { legacySource: true });
  need(reconstructed.digest === intent.digest, 'The persisted handoff differs from its canonical approved intent.');
  return true;
}

export function deliveryConfiguration(target, env) {
  const config = Object.hasOwn(DELIVERY_TARGETS, target) ? DELIVERY_TARGETS[target] : null; need(config, 'Unsupported handoff target.');
  const configured = typeof env[config.binding]?.fetch === 'function' && typeof env[config.secret] === 'string' && env[config.secret].length >= 32;
  return { target, action: config.action, configured, binding: config.binding, missing: configured ? null : `Connect ${config.binding} and its server credential to deliver this request.` };
}

async function readResponse(response) {
  if (response.status >= 300 && response.status < 400) throw new DeliveryError('Handoff redirects are forbidden.', { code: 'DELIVERY_REDIRECT', ambiguous: true });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new DeliveryError('Handoff response must be JSON.', { code: 'DELIVERY_RESPONSE', ambiguous: true });
  let bytes = 0; const chunks = [], reader = response.body?.getReader(); need(reader, 'Handoff response body is missing.');
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.byteLength; if (bytes > MAX_RESPONSE_BYTES) { await reader.cancel(); throw new DeliveryError('Handoff response is too large.', { ambiguous: true }); } chunks.push(value); } }
  finally { reader.releaseLock(); }
  const all = new Uint8Array(bytes); let offset = 0; for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.byteLength; }
  let value; try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(all)); } catch { throw new DeliveryError('Handoff response is invalid JSON.', { ambiguous: true }); }
  if (!response.ok) throw new DeliveryError(`Handoff request failed (${response.status}); reconcile its persisted identity.`, { code: 'DELIVERY_HTTP', status: response.status, ambiguous: true, retryable: response.status >= 500 || response.status === 429 });
  need(value && typeof value === 'object' && !Array.isArray(value), 'Handoff response must be an object.'); return value;
}

async function requestTarget(intent, env, path, body) {
  await verifyDeliveryIntent(intent);
  const config = DELIVERY_TARGETS[intent.target], availability = deliveryConfiguration(intent.target, env);
  if (!availability.configured) throw new DeliveryError(availability.missing, { code: 'DELIVERY_UNAVAILABLE', status: 503 });
  let response;
  try {
    response = await env[config.binding].fetch(new Request(`https://delivery.internal${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${env[config.secret]}`, 'x-research-delivery-protocol': DELIVERY_PROTOCOL, 'idempotency-key': intent.id, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'manual' }));
  } catch { throw new DeliveryError('Handoff outcome is unknown; query the persisted request before considering another submission.', { code: 'DELIVERY_TRANSPORT', status: 503, ambiguous: true, retryable: true }); }
  return readResponse(response);
}

export async function discoverDeliveryCapabilities(intent, env) {
  const value = await requestTarget(intent, env, '/v1/research/capabilities');
  need(value.protocol === DELIVERY_PROTOCOL && Array.isArray(value.actions) && value.actions.includes(intent.action), 'Target does not implement this research handoff action.');
  need(value.idempotentSubmit === true && value.statusByIntent === true && value.exactDigestVerification === true, 'Target must guarantee idempotent submission, status by intent, and exact artifact verification.');
  return { protocol: value.protocol, actions: value.actions, idempotentSubmit: true, statusByIntent: true, exactDigestVerification: true, digest: await hashArtifact(value) };
}

async function validateStatus(value, intent) {
  for (const [key, expected] of Object.entries({ protocol: DELIVERY_PROTOCOL, intentId: intent.id, intentDigest: intent.digest, workspaceId: intent.workspaceId, target: intent.target })) need(value[key] === expected, `Target response ${key} does not match the handoff.`);
  need(['accepted', 'running', 'succeeded', 'failed', 'cancelled', 'unknown', 'not-found'].includes(value.status), 'Target returned an invalid handoff status.');
  if (value.receipt) await validateDeliveryReceipt(value.receipt, intent);
  if (value.status === 'succeeded') need(value.receipt?.status === 'succeeded', 'A successful handoff requires an exact receipt.');
  if (value.status === 'not-found') need(value.authoritative === true, 'A missing handoff must be authoritative before it can inform recovery.');
  return { ...value, ...(value.receipt ? { receipt: value.receipt } : {}) };
}

export async function submitDelivery(intent, env, capabilities) {
  need(capabilities?.protocol === DELIVERY_PROTOCOL && capabilities.idempotentSubmit === true && capabilities.statusByIntent === true && capabilities.exactDigestVerification === true && capabilities.actions?.includes(intent.action), 'Discover and persist target capabilities before submission.');
  const value = await requestTarget(intent, env, '/v1/research/handoffs', { protocol: DELIVERY_PROTOCOL, intent });
  return validateStatus(value, intent);
}
export async function reconcileDelivery(intent, env) {
  const value = await requestTarget(intent, env, `/v1/research/handoffs/${encodeURIComponent(intent.id)}`);
  return validateStatus(value, intent);
}
export async function validateDeliveryReceipt(receipt, intent) {
  await verifyArtifact(receipt, DELIVERY_RECEIPT_SCHEMA);
  for (const [key, expected] of Object.entries({ protocol: DELIVERY_PROTOCOL, intentId: intent.id, intentDigest: intent.digest, workspaceId: intent.workspaceId, target: intent.target, action: intent.action, candidateDigest: intent.candidateDigest, contractDigest: intent.contractDigest, evidenceDigest: intent.evidenceDigest })) need(receipt[key] === expected, `Delivery receipt ${key} differs from its approved intent.`);
  if(receipt.systemLinksDigest!==undefined)need(receipt.systemLinksDigest===intent.systemLinksDigest,'Delivery receipt system links differ from its approved intent.');
  if(intent.validationDigest)need(receipt.validationDigest===intent.validationDigest,'Repository delivery receipt must pin the approved independent validation.');
  need(typeof receipt.downstreamId === 'string' && receipt.downstreamId.length > 0 && receipt.downstreamId.length <= 256 && ['accepted', 'running', 'succeeded', 'failed', 'cancelled'].includes(receipt.status), 'Delivery receipt needs a downstream identity and status.');
  if (receipt.url) { let url; try { url = new URL(receipt.url); } catch { throw new DeliveryError('Delivery receipt URL is invalid.'); } need(url.protocol === 'https:' && !url.username && !url.password, 'Delivery receipt URLs must be HTTPS without credentials.'); }
  return true;
}
