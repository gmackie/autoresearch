import {
  CANDIDATE_SCHEMA, canonicalJson, createArtifact, createCandidateArtifact,
  hashArtifact, normalizeCandidateConfig, parseScientificImport, proposeBenchmarkCandidate,
  verifyArtifact, verifyScientificContract,
} from '../src/scientific-contract.js';
import { evaluateBenchmarkCandidate } from './scientific.js';
import { systemLinksDigestInput } from '../src/system-links.js';
import { normalizeSearchPolicy, validateSearchStep, searchCandidateConfiguration } from '../src/search-policy.js';

export const RUNNER_SCHEMA = 'autoresearch.runner-assignment.v1';
export const RECEIPT_SCHEMA = 'autoresearch.runner-receipt.v1';
export const RUNNER_PROTOCOL = 'autoresearch.runner.v1';
export const RUNNER_LIMITS = Object.freeze({ responseBytes: 512 * 1024, timeoutMs: 15000, maxAttempts: 4, maxObservations: 2000, modelOutputTokens: 2048 });
const encoder = new TextEncoder();
const HASH = /^sha256:[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9_.:-]{1,256}$/;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const money = value => Math.round(value * 1000000) / 1000000;

export class RunnerError extends Error {
  constructor(message, { code = 'RUNNER_INVALID', retryable = false, ambiguous = false, status = 422 } = {}) {
    super(message); this.name = 'RunnerError'; this.code = code; this.retryable = retryable; this.ambiguous = ambiguous; this.status = status;
  }
}
const requireValue = (condition, message) => { if (!condition) throw new RunnerError(message); };

export function runnerKind(campaign) {
  const kind = typeof campaign?.runner === 'string' ? campaign.runner : campaign?.runner?.kind;
  if (kind === undefined || kind === null || kind === 'synthetic') return 'synthetic';
  requireValue(['benchmark', 'service'].includes(kind), 'Unknown runner; measured execution cannot fall back to the simulator.');
  return kind;
}

export function resolveRunner(campaign, env = {}) {
  const kind = runnerKind(campaign);
  if (kind === 'service') {
    requireValue(typeof env.RESEARCH_RUNNER?.fetch === 'function', 'The external runner service binding is not configured.');
    requireValue(typeof env.RESEARCH_RUNNER_TOKEN === 'string' && env.RESEARCH_RUNNER_TOKEN.length >= 32, 'The external runner credential is not configured.');
    requireValue(finite(campaign.runner.reservationUsd) && campaign.runner.reservationUsd > 0, 'The external runner needs a positive per-trial reservation.');
  }
  return { kind, protocol: RUNNER_PROTOCOL, deterministic: kind === 'benchmark', synthetic: kind === 'synthetic', execution: kind === 'benchmark' ? 'owned-lexical-retrieval' : kind === 'service' ? 'authenticated-service-binding' : 'fixture' };
}

/** Immutable input is stored by TrialDO before invoking this assignment. */
export async function prepareRunnerAssignment({ campaign, trial, contract = campaign?.scientificContract, parentCandidate, now = Date.now(), attempt = 1 }) {
  const kind = runnerKind(campaign);
  requireValue(kind !== 'synthetic', 'Synthetic trials use the explicit synthetic adapter.');
  requireValue(campaign?.id === trial?.campaign && ID.test(trial?.id || ''), 'Runner assignment identity is invalid.');
  requireValue(Number.isSafeInteger(trial.leaseEpoch) && trial.leaseEpoch > 0 && Number.isSafeInteger(attempt) && attempt > 0 && attempt <= RUNNER_LIMITS.maxAttempts, 'Runner lease or attempt is invalid.');
  requireValue(finite(trial.leaseExpiresAt) && trial.leaseExpiresAt > now, 'The runner lease has expired.');
  requireValue(finite(trial.reservedCost) && trial.reservedCost >= 0, 'Runner allowance is invalid.');
  await verifyScientificContract(contract);
  requireValue(canonicalJson(systemLinksDigestInput(campaign.systemLinks)) === canonicalJson(systemLinksDigestInput(contract.systemLinks)), 'Campaign system links differ from the pinned scientific contract.');
  requireValue(canonicalJson(normalizeSearchPolicy(campaign.search)) === canonicalJson(normalizeSearchPolicy(contract.search)), 'Campaign search settings differ from the pinned scientific contract.');
  const linkedContext = contract.systemLinksDigest ? { systemLinks: contract.systemLinks, systemLinksDigest: contract.systemLinksDigest } : {};
  const parent = parentCandidate || trial.parentCandidate || campaign.baselineArtifact || contract.baseline;
  await verifyArtifact(parent, CANDIDATE_SCHEMA);
  let searchContext = {};
  if (contract.search) {
    validateSearchStep(trial.search, contract.search);
    requireValue(trial.search.sequence === trial.seq && trial.search.parentTrialId === trial.parent, 'Search step differs from its admitted parent or sequence.');
    searchContext = { search: trial.search, searchPolicyDigest: contract.searchPolicyDigest, searchStepDigest: await hashArtifact(trial.search), searchParent: parent };
  } else requireValue(trial.search === undefined, 'A search step cannot be added outside the pinned contract.');
  const candidate = trial.candidate || await proposeBenchmarkCandidate({ seq: trial.seq, parent, lane: trial.islandId || 'shared', seed: campaign.runner?.seed || 0, trialId: trial.id, searchStep: trial.search, searchPolicy: contract.search });
  await verifyArtifact(candidate, CANDIDATE_SCHEMA);
  requireValue(candidate.trialId === trial.id, 'Candidate artifact belongs to a different trial.');
  requireValue(candidate.parentDigest === parent.digest, 'Candidate ancestry does not match its admitted parent.');
  if (contract.search) requireValue(canonicalJson(candidate.configuration) === canonicalJson(searchCandidateConfiguration(parent.configuration, trial.search, contract.search)), 'Candidate differs from its pinned search operator.');
  const assignment = await createArtifact(RUNNER_SCHEMA, {
    id: `${campaign.id}:${trial.id}:${trial.leaseEpoch}:${attempt}`,
    campaignId: campaign.id, trialId: trial.id, workspaceId: campaign.workspaceId || null,
    epoch: trial.leaseEpoch, attempt, runner: { kind, id: campaign.runner?.id || kind },
    contract, contractDigest: contract.digest, candidate, candidateDigest: candidate.digest,
    ...linkedContext,
    ...searchContext,
    parentDigest: parent.digest, configurationDigest: await hashArtifact(candidate.configuration),
    lane: trial.islandId || 'shared', agentId: trial.agentId, seed: contract.search?.seed ?? campaign.runner?.seed ?? 0,
    allowanceUsd: trial.reservedCost, deadline: trial.leaseExpiresAt, createdAt: now,
    policy: { split: 'development', externalNetwork: kind === 'service', userCode: false, holdoutAccessible: false, budgetScope: 'external-runner-charges' },
  });
  return assignment;
}

export async function verifyRunnerAssignment(assignment, { now = Date.now(), allowExpired = false } = {}) {
  await verifyArtifact(assignment, RUNNER_SCHEMA);
  requireValue(ID.test(assignment.id) && ID.test(assignment.campaignId) && ID.test(assignment.trialId), 'Runner assignment identity is invalid.');
  requireValue(['benchmark', 'service'].includes(assignment.runner?.kind), 'Runner assignment mode is invalid.');
  requireValue(Number.isSafeInteger(assignment.epoch) && assignment.epoch > 0 && Number.isSafeInteger(assignment.attempt) && assignment.attempt > 0 && assignment.attempt <= RUNNER_LIMITS.maxAttempts, 'Runner assignment lease is invalid.');
  requireValue(finite(assignment.allowanceUsd) && assignment.allowanceUsd >= 0 && finite(assignment.deadline) && (allowExpired || assignment.deadline > now), 'Runner deadline or allowance is invalid.');
  requireValue(assignment.policy?.split === 'development' && assignment.policy.holdoutAccessible === false && assignment.policy.userCode === false, 'Search execution cannot access holdout inputs or arbitrary code.');
  await verifyScientificContract(assignment.contract);
  if (assignment.contract.systemLinksDigest) {
    requireValue(plain(assignment.systemLinks) && assignment.systemLinksDigest === assignment.contract.systemLinksDigest && canonicalJson(assignment.systemLinks) === canonicalJson(assignment.contract.systemLinks), 'Runner system links differ from the pinned scientific contract.');
  } else requireValue(assignment.systemLinks === undefined && assignment.systemLinksDigest === undefined, 'Runner context cannot be added outside the scientific contract.');
  if (assignment.contract.search) {
    validateSearchStep(assignment.search, assignment.contract.search);
    await verifyArtifact(assignment.searchParent, CANDIDATE_SCHEMA);
    requireValue(assignment.searchPolicyDigest === assignment.contract.searchPolicyDigest && assignment.searchStepDigest === await hashArtifact(assignment.search), 'Runner search identity differs from the scientific contract.');
    requireValue(assignment.searchParent.digest === assignment.parentDigest && assignment.seed === assignment.contract.search.seed, 'Runner search parent or seed changed.');
    requireValue(canonicalJson(assignment.candidate.configuration) === canonicalJson(searchCandidateConfiguration(assignment.searchParent.configuration, assignment.search, assignment.contract.search)), 'Runner candidate differs from the admitted search operator.');
  } else requireValue(assignment.search === undefined && assignment.searchPolicyDigest === undefined && assignment.searchStepDigest === undefined && assignment.searchParent === undefined, 'Runner search cannot be added outside the scientific contract.');
  await verifyArtifact(assignment.candidate, CANDIDATE_SCHEMA);
  requireValue(assignment.contractDigest === assignment.contract.digest && assignment.candidateDigest === assignment.candidate.digest, 'Assignment artifacts do not match their pins.');
  requireValue(assignment.candidate.trialId === assignment.trialId && assignment.candidate.parentDigest === assignment.parentDigest, 'Candidate assignment ancestry changed.');
  requireValue(assignment.configurationDigest === await hashArtifact(assignment.candidate.configuration), 'Candidate configuration changed.');
  return true;
}

/** Executes actual retrieval and scoring; no model is called and no score is generated. */
export async function runOwnedTrial(assignment, { now = Date.now(), clock = () => performance.now(), dataset } = {}) {
  await verifyRunnerAssignment(assignment, { now });
  requireValue(assignment.runner.kind === 'benchmark', 'The owned benchmark runner cannot execute an external assignment.');
  const start = clock();
  const evidence = await evaluateBenchmarkCandidate({ contract: assignment.contract, candidate: assignment.candidate, split: 'development', ...(dataset ? { dataset } : {}) });
  const durationMs = Math.max(0, clock() - start);
  const receipt = await createArtifact(RECEIPT_SCHEMA, {
    protocol: RUNNER_PROTOCOL, assignmentId: assignment.id, assignmentDigest: assignment.digest,
    workspaceId: assignment.workspaceId, campaignId: assignment.campaignId, trialId: assignment.trialId,
    epoch: assignment.epoch, attempt: assignment.attempt, contractDigest: assignment.contractDigest,
    ...(assignment.systemLinksDigest ? { systemLinksDigest: assignment.systemLinksDigest } : {}),
    ...(assignment.searchPolicyDigest ? { searchPolicyDigest: assignment.searchPolicyDigest, searchStepDigest: assignment.searchStepDigest } : {}),
    candidateDigest: assignment.candidateDigest, evidenceDigest: evidence.digest,
    observationsDigest: await hashArtifact(evidence.observations),
    source: 'owned-pinned-evaluator', status: 'completed', finishedAt: Date.now(),
    usage: { externalProviderCalls: 0, externalChargeUsd: 0, caseEvaluations: evidence.caseScores.length, elapsedMs: durationMs, platformComputeBilling: 'unpriced' },
  });
  return {
    ...evidence, candidate: assignment.candidate, receipt,
    usage: receipt.usage,
    usageSettlement: { status: 'reconciled', final: true, chargedUsd: 0, reservedUsd: 0, scope: 'external-runner-charges', platformCompute: 'unpriced', invoiceComplete: false, note: 'No external model or runner charge. Cloudflare platform compute is unpriced and excluded from this authorization budget.' },
    checkpoint: { schema: 'autoresearch.search-checkpoint.v1', assignmentId: assignment.id, contractDigest: assignment.contractDigest, candidateDigest: assignment.candidateDigest, configurationDigest: assignment.configurationDigest, parentDigest: assignment.parentDigest, lane: assignment.lane, seed: assignment.seed, ...(assignment.systemLinksDigest ? { systemLinksDigest: assignment.systemLinksDigest } : {}), ...(assignment.searchPolicyDigest ? { searchPolicyDigest: assignment.searchPolicyDigest, searchStepDigest: assignment.searchStepDigest, search: assignment.search } : {}) },
  };
}

export async function runBenchmarkTrial({ campaign, trial, now = Date.now(), assignment, dataset }) {
  const pinned = assignment || await prepareRunnerAssignment({ campaign, trial, now });
  const result = await runOwnedTrial(pinned, { now, dataset });
  const primary = campaign.objectives?.[0]?.metric || 'task_quality';
  const score = result.metrics[primary];
  return {
    ...trial, ...result, phase: 'completed', status: 'completed', percent: 100,
    finishedAt: Date.now(), heartbeat: Date.now(), mode: 'measured', synthetic: false,
    runnerKind: 'benchmark', label: result.candidate.hypothesis, rationale: result.eligible ? 'Actual retrieval cases passed required checks; the pinned objective order decides whether to retain this configuration.' : 'The measured configuration failed a required check and cannot be selected.',
    revision: result.candidate.digest, score: finite(score) ? score : null,
    cost: 0, tokens: null, latency: null, holdout: result.eligible ? 'pending' : 'blocked',
    changedPaths: ['retrieval.config.json'], changes: [result.candidate.hypothesis, `Configuration ${pinned.configurationDigest}`],
    replicates: finite(score) ? [score] : [], baselineReplicates: finite(result.baselineMetrics?.[primary]) ? [result.baselineMetrics[primary]] : [],
    scientificEvidence: { schema: result.schema, digest: result.digest, contractDigest: pinned.contractDigest, candidateDigest: pinned.candidateDigest, observationDigest: result.receipt.observationsDigest, split: 'development', actualRuns: 1, ...(pinned.systemLinksDigest ? { systemLinksDigest: pinned.systemLinksDigest } : {}), ...(pinned.searchPolicyDigest ? { searchPolicyDigest: pinned.searchPolicyDigest, searchStepDigest: pinned.searchStepDigest } : {}) },
  };
}

async function readBoundedJson(response) {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) throw new RunnerError('Runner response must be JSON.', { code: 'RUNNER_RESPONSE', ambiguous: true });
  const reader = response.body?.getReader();
  requireValue(reader, 'Runner response body is missing.');
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > RUNNER_LIMITS.responseBytes) { await reader.cancel(); throw new RunnerError('Runner response exceeds the configured limit.', { code: 'RUNNER_RESPONSE', ambiguous: true }); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let result;
  try { result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new RunnerError('Runner returned invalid JSON.', { code: 'RUNNER_RESPONSE', ambiguous: true }); }
  requireValue(plain(result), 'Runner response must be an object.');
  if (!response.ok) throw new RunnerError(`Runner request failed (${response.status}); reconcile this assignment before retrying.`, { code: 'RUNNER_HTTP', retryable: response.status >= 500 || response.status === 429, ambiguous: true, status: response.status });
  return result;
}

async function runnerRequest(operation, assignment, env, handle = null) {
  resolveRunner({ runner: { kind: 'service', reservationUsd: assignment.allowanceUsd } }, env);
  await verifyRunnerAssignment(assignment, { allowExpired: operation !== 'submit' });
  requireValue(assignment.runner.kind === 'service', 'The service adapter cannot accept a benchmark assignment.');
  if (handle !== null) requireValue(typeof handle === 'string' && ID.test(handle), 'External runner handle is invalid.');
  const body = { protocol: RUNNER_PROTOCOL, operation, assignmentId: assignment.id, assignmentDigest: assignment.digest, workspaceId: assignment.workspaceId, campaignId: assignment.campaignId, trialId: assignment.trialId, epoch: assignment.epoch, attempt: assignment.attempt, handle, ...(operation === 'submit' ? { assignment } : {}) };
  let response;
  try {
    response = await env.RESEARCH_RUNNER.fetch(new Request(`https://runner.internal/v1/trials/${operation}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.RESEARCH_RUNNER_TOKEN}`, 'idempotency-key': assignment.id, 'x-research-protocol': RUNNER_PROTOCOL }, body: canonicalJson(body), signal: AbortSignal.timeout(RUNNER_LIMITS.timeoutMs), redirect: 'manual' }));
  } catch { throw new RunnerError('Runner outcome is unknown; retain the assignment and reservation, then query status.', { code: 'RUNNER_TRANSPORT', retryable: true, ambiguous: true, status: 503 }); }
  if (response.status >= 300 && response.status < 400) throw new RunnerError('Runner redirects are forbidden.', { code: 'RUNNER_REDIRECT', ambiguous: true });
  const value = await readBoundedJson(response);
  requireValue(value.protocol === RUNNER_PROTOCOL && value.assignmentId === assignment.id && value.assignmentDigest === assignment.digest && value.epoch === assignment.epoch && value.attempt === assignment.attempt, 'Runner response does not match the active assignment.');
  if (value.handle !== undefined) requireValue(typeof value.handle === 'string' && ID.test(value.handle), 'Runner handle is invalid.');
  if (handle && value.handle !== undefined) requireValue(value.handle === handle, 'Runner handle changed.');
  requireValue(['accepted', 'running', 'completed', 'failed', 'cancelled', 'unknown', 'not-found'].includes(value.status), 'Runner status is invalid.');
  if (value.status === 'completed') await validateRunnerReceipt(value.receipt, assignment, value.result);
  return value;
}

/** Persist the assignment before submit. A timeout is not permission to re-submit. */
export async function submitRunner(assignment, env) {
  await runnerCapabilities({ runner: { kind: 'service', reservationUsd: assignment.allowanceUsd } }, env);
  return runnerRequest('submit', assignment, env);
}
export const pollRunner = (handle, assignment, env) => runnerRequest('status', assignment, env, handle);
export const cancelRunner = (handle, assignment, env) => runnerRequest('cancel', assignment, env, handle);
export async function checkpointRunner(handle, assignment, env) {
  const value = await runnerRequest('checkpoint', assignment, env, handle);
  await verifyArtifact(value.checkpoint, 'autoresearch.runner-checkpoint.v1');
  requireValue(value.checkpoint.assignmentId === assignment.id && value.checkpoint.assignmentDigest === assignment.digest && value.checkpoint.epoch === assignment.epoch, 'Runner checkpoint belongs to a different assignment.');
  return value.checkpoint;
}

export async function runnerCapabilities(campaign, env) {
  const descriptor = resolveRunner(campaign, env);
  if (descriptor.kind !== 'service') return { ...descriptor, durableStatus: descriptor.kind === 'benchmark', deterministicReplay: descriptor.kind === 'benchmark', cancel: true, checkpoints: descriptor.kind === 'benchmark', proposerConfigured: !!env?.RESEARCH_PROPOSER };
  let response;
  try { response = await env.RESEARCH_RUNNER.fetch(new Request('https://runner.internal/v1/capabilities', { headers: { authorization: `Bearer ${env.RESEARCH_RUNNER_TOKEN}`, 'x-research-protocol': RUNNER_PROTOCOL }, signal: AbortSignal.timeout(RUNNER_LIMITS.timeoutMs), redirect: 'manual' })); }
  catch { throw new RunnerError('Runner capability discovery failed.', { code: 'RUNNER_CAPABILITIES', retryable: true, status: 503 }); }
  const value = await readBoundedJson(response);
  requireValue(value.protocol === RUNNER_PROTOCOL && value.idempotentSubmit === true && value.statusByAssignment === true && value.enforcesAllowance === true, 'The runner must support idempotent admission, durable status by assignment, and allowance enforcement.');
  return { ...descriptor, ...value };
}
export async function reconcileRunnerUsage(handle, assignment, env) {
  const value = await runnerRequest('usage', assignment, env, handle);
  const usage = value.usage;
  requireValue(plain(usage) && typeof usage.final === 'boolean' && typeof usage.receiptId === 'string' && ID.test(usage.receiptId), 'Runner usage receipt is invalid.');
  requireValue(finite(usage.chargedUsd) && usage.chargedUsd >= 0, 'Runner charge must be a finite nonnegative amount.');
  return { campaignId: assignment.campaignId, trialId: assignment.trialId, leaseEpoch: assignment.epoch, receiptId: usage.receiptId, chargedUsd: money(usage.chargedUsd), final: usage.final, overrun: usage.chargedUsd > assignment.allowanceUsd };
}

export async function validateRunnerReceipt(receipt, assignment, result) {
  await verifyArtifact(receipt, RECEIPT_SCHEMA);
  for (const [key, expected] of Object.entries({ protocol: RUNNER_PROTOCOL, assignmentId: assignment.id, assignmentDigest: assignment.digest, workspaceId: assignment.workspaceId, campaignId: assignment.campaignId, trialId: assignment.trialId, epoch: assignment.epoch, attempt: assignment.attempt, contractDigest: assignment.contractDigest, candidateDigest: assignment.candidateDigest })) requireValue(receipt[key] === expected, `Runner receipt ${key} does not match the active assignment.`);
  requireValue(receipt.systemLinksDigest === assignment.systemLinksDigest, 'Runner receipt system links differ from the active assignment.');
  requireValue(receipt.searchPolicyDigest === assignment.searchPolicyDigest && receipt.searchStepDigest === assignment.searchStepDigest, 'Runner receipt search identity differs from the active assignment.');
  requireValue(receipt.status === 'completed' && finite(receipt.finishedAt) && receipt.finishedAt >= assignment.createdAt && receipt.finishedAt <= assignment.deadline, 'Runner completion is outside its active lease.');
  requireValue(plain(result) && plain(result.metrics) && Array.isArray(result.observations) && result.observations.length > 0 && result.observations.length <= RUNNER_LIMITS.maxObservations, 'Runner evidence is invalid or contains no observations.');
  requireValue(receipt.observationsDigest === await hashArtifact(result.observations), 'Runner observation digest changed.');
  requireValue(HASH.test(receipt.evidenceDigest || '') && receipt.evidenceDigest === result.digest, 'Runner evidence digest does not match.');
  await verifyArtifact(result);
  requireValue(result.contractDigest === assignment.contractDigest && result.candidateDigest === assignment.candidateDigest && result.datasetDigest === assignment.contract.dataset.digest && result.environmentDigest === assignment.contract.environment.harnessDigest && result.split === 'development', 'Runner evidence refers to different scientific inputs.');
  requireValue(result.systemLinksDigest === assignment.systemLinksDigest, 'Runner evidence system links differ from the active assignment.');
  requireValue(result.searchPolicyDigest === assignment.searchPolicyDigest, 'Runner evidence search policy differs from the active assignment.');
  parseScientificImport(result.observations, 'observations');
  for (const goal of assignment.contract.objectives) requireValue(finite(result.metrics[goal.metric]), `Runner did not measure ${goal.metric}.`);
  for (const row of result.observations) requireValue(row.contractDigest === assignment.contractDigest && row.candidateDigest === assignment.candidateDigest && row.split === 'development', 'Runner observation has mismatched scientific provenance.');
  for (const goal of assignment.contract.objectives) {
    const rows = result.observations.filter(row => row.metric === goal.metric);
    requireValue(rows.length === assignment.contract.dataset.splits.development.count && new Set(rows.map(row => row.caseId)).size === rows.length, `Runner case coverage is incomplete for ${goal.metric}.`);
    requireValue(rows.every(row => row.repeat === 0 && row.status === 'measured' && row.scorerDigest === goal.measurement.scorerDigest && row.datasetDigest === assignment.contract.dataset.digest && row.splitDigest === assignment.contract.dataset.splits.development.digest && row.environmentDigest === assignment.contract.environment.harnessDigest), `Runner observation bindings differ for ${goal.metric}.`);
  }
  // The installed contract currently names the owned deterministic evaluator.
  // Recompute it independently: a valid hash is not proof of a correct score or gate.
  const independent = await evaluateBenchmarkCandidate({ contract: assignment.contract, candidate: assignment.candidate, split: 'development' });
  requireValue(result.digest === independent.digest, 'Independent evaluation does not reproduce the external runner evidence.');
  const usage = receipt.usage;
  requireValue(plain(usage) && typeof usage.final === 'boolean' && (usage.chargedUsd === null || finite(usage.chargedUsd) && usage.chargedUsd >= 0), 'Runner usage must explicitly identify known or unknown charges.');
  requireValue(!(usage.final && usage.chargedUsd === null), 'Final runner usage requires the charged amount.');
  requireValue(usage.chargedUsd === null || usage.chargedUsd <= assignment.allowanceUsd, 'Runner exceeded its reservation; record the usage overrun separately and do not promote this result.');
  return true;
}

/** Bounded OpenAI-compatible proposer, enabled only by explicit service binding and model policy. */
export async function requestModelProposal({ assignment, model, maxOutputTokens = 512, price }, env) {
  await verifyRunnerAssignment(assignment);
  requireValue(typeof env.RESEARCH_PROPOSER?.fetch === 'function', 'The model proposer service binding is not configured.');
  requireValue(typeof env.RESEARCH_PROPOSER_TOKEN === 'string' && env.RESEARCH_PROPOSER_TOKEN.length >= 32, 'The proposer credential is not configured.');
  const allowed = String(env.RESEARCH_PROPOSER_MODELS || '').split(',').map(value => value.trim()).filter(Boolean);
  requireValue(typeof model === 'string' && allowed.includes(model), 'The proposed model is not in the server allowlist.');
  requireValue(Number.isSafeInteger(maxOutputTokens) && maxOutputTokens > 0 && maxOutputTokens <= RUNNER_LIMITS.modelOutputTokens, 'The model output limit is invalid.');
  requireValue(plain(price) && typeof price.version === 'string' && price.version.length > 0 && finite(price.inputUsdPerMillion) && price.inputUsdPerMillion >= 0 && finite(price.outputUsdPerMillion) && price.outputUsdPerMillion >= 0, 'The proposer needs a pinned price schedule.');
  const messages = [{ role: 'system', content: 'Propose one bounded lexical retrieval configuration. Return JSON with configuration and hypothesis. Change only these fields: topK (integer 1..5), titleWeight (0..4), removeStopWords (boolean), expandSynonyms (boolean), minScore (0..4), lengthPenalty (0..1). You have no access to evaluation labels or held-out data. Do not request tools or code execution.' }, { role: 'user', content: canonicalJson({ configuration: assignment.candidate.configuration, objectives: assignment.contract.objectives.map(({ metric, direction }) => ({ metric, direction })), lane: assignment.lane }) }];
  const inputUpperBound = encoder.encode(canonicalJson(messages)).length + 2048;
  const maximumPrice = (inputUpperBound * price.inputUsdPerMillion + maxOutputTokens * price.outputUsdPerMillion) / 1000000;
  requireValue(maximumPrice <= assignment.allowanceUsd, 'The proposer token bounds exceed its reserved allowance.');
  let response;
  try {
    response = await env.RESEARCH_PROPOSER.fetch(new Request('https://proposer.internal/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${env.RESEARCH_PROPOSER_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': `proposal:${assignment.id}` }, body: canonicalJson({ model, messages, max_completion_tokens: maxOutputTokens, response_format: { type: 'json_object' } }), signal: AbortSignal.timeout(RUNNER_LIMITS.timeoutMs), redirect: 'manual' }));
  } catch { throw new RunnerError('Model proposal outcome is unknown; reconcile provider usage before retrying.', { code: 'PROPOSER_TRANSPORT', retryable: false, ambiguous: true, status: 503 }); }
  const value = await readBoundedJson(response);
  const content = value.choices?.[0]?.message?.content;
  requireValue(typeof content === 'string' && content.length <= 16384 && !value.choices?.[0]?.message?.tool_calls, 'The proposer returned unsupported content.');
  let proposal; try { proposal = JSON.parse(content); } catch { throw new RunnerError('The proposer returned invalid configuration JSON.', { ambiguous: true }); }
  const candidate = await createCandidateArtifact(normalizeCandidateConfig(proposal.configuration), { parentDigest: assignment.parentDigest, trialId: assignment.trialId, hypothesis: String(proposal.hypothesis || 'Model-proposed retrieval configuration.').slice(0,1000) });
  return { candidate, providerRequestId: typeof value.id === 'string' ? value.id : null, usage: { inputTokens: Number.isSafeInteger(value.usage?.prompt_tokens) ? value.usage.prompt_tokens : null, outputTokens: Number.isSafeInteger(value.usage?.completion_tokens) ? value.usage.completion_tokens : null, priceVersion: price.version, maximumAuthorizedUsd: assignment.allowanceUsd, estimatedMaximumUsd: maximumPrice, chargedUsd: null, billingStatus: 'unreconciled' } };
}
