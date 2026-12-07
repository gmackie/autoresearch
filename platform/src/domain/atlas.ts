import { Schema } from "effect";
import { canonicalJson, digest, immutable, invariant } from "./canonical.js";
import { createCampaignSnapshot, createCandidate, createTrial, assertCampaign, assertCandidate, assertTrial } from "./campaign.js";
import { completeAttempt, createAttempt, dispatchAttempt, markAttemptRunning } from "./attempts.js";
import { reserveBudget, settleBudget, withBudgetSummary } from "./budget.js";
import { chooseIncumbent, createEvaluatorResult, validateEvaluation } from "./evaluation.js";
import type { CampaignInput, CampaignSnapshot, Candidate, CaseResult, Digest, EvaluatorResult, ExecutionAttempt, JsonValue, TrialManifest } from "./types.js";

export interface AtlasPolicy { readonly id: string; readonly name: string; readonly paginate: boolean; readonly detectAmbiguity: boolean; readonly preserveDenied: boolean; readonly respectFilters: boolean; readonly resolveRepositorySubpaths: boolean }
const AtlasPolicySchema = Schema.Struct({ id: Schema.NonEmptyString, name: Schema.NonEmptyString, paginate: Schema.Boolean, detectAmbiguity: Schema.Boolean, preserveDenied: Schema.Boolean, respectFilters: Schema.Boolean, resolveRepositorySubpaths: Schema.Boolean });
const decodePolicy = Schema.decodeUnknownSync(AtlasPolicySchema, { onExcessProperty: "error" });
export const ATLAS_POLICY_VARIANTS: readonly AtlasPolicy[] = immutable([
  { id: "baseline", name: "First page baseline", paginate: false, detectAmbiguity: false, preserveDenied: false, respectFilters: false, resolveRepositorySubpaths: false },
  { id: "pagination", name: "Follow page cursors", paginate: true, detectAmbiguity: false, preserveDenied: false, respectFilters: false, resolveRepositorySubpaths: false },
  { id: "ambiguity", name: "Preserve ambiguous matches", paginate: true, detectAmbiguity: true, preserveDenied: false, respectFilters: false, resolveRepositorySubpaths: false },
  { id: "denial", name: "Distinguish denied from missing", paginate: true, detectAmbiguity: true, preserveDenied: true, respectFilters: false, resolveRepositorySubpaths: false },
  { id: "context", name: "Respect ownership, environment and subpaths", paginate: true, detectAmbiguity: true, preserveDenied: true, respectFilters: true, resolveRepositorySubpaths: true },
]);
interface Entity { readonly id: string; readonly name: string; readonly group: string; readonly environment: string; readonly repository: string; readonly subpath: string; readonly accessible: boolean }
interface Query { readonly reference: "name" | "id" | "repository"; readonly value: string; readonly group: string | null; readonly environment: string | null }
type Answer = { readonly status: "found" | "ambiguous"; readonly ids: readonly string[] } | { readonly status: "missing" | "denied"; readonly ids: readonly [] };
interface FixtureCase { readonly id: string; readonly slice: string; readonly query: Query; readonly expected: Answer }
// Evaluator-owned fixtures. Proposer API never exports labels; repository readers can inspect this development suite.
const ENTITIES: readonly Entity[] = immutable([
  { id: "service:verify", name: "verify", group: "assurance", environment: "production", repository: "gmackie/verify", subpath: "", accessible: true },
  { id: "service:atlas-api", name: "atlas", group: "platform", environment: "production", repository: "gmackie/atlas", subpath: "services/api", accessible: true },
  { id: "service:atlas-worker", name: "atlas", group: "operations", environment: "staging", repository: "gmackie/atlas", subpath: "services/worker", accessible: true },
  { id: "service:docs", name: "docs", group: "documentation", environment: "production", repository: "gmackie/docs", subpath: "", accessible: true },
  { id: "service:catalog-job", name: "catalog-job", group: "operations", environment: "production", repository: "gmackie/catalog", subpath: "jobs/catalog", accessible: true },
  { id: "service:restricted", name: "restricted", group: "security", environment: "production", repository: "restricted/repository", subpath: "", accessible: false },
]);
const query = (reference: Query["reference"], value: string, group: string | null = null, environment: string | null = null): Query => ({ reference, value, group, environment });
const found = (...ids: string[]): Answer => ({ status: ids.length === 1 ? "found" : "ambiguous", ids: [...ids].sort() });
const CASES: readonly FixtureCase[] = immutable([
  { id: "atlas.exact", slice: "exact", query: query("name", "verify"), expected: found("service:verify") },
  { id: "atlas.ambiguous", slice: "ambiguity", query: query("name", "atlas"), expected: found("service:atlas-api", "service:atlas-worker") },
  { id: "atlas.denied", slice: "denied", query: query("id", "service:restricted"), expected: { status: "denied", ids: [] } },
  { id: "atlas.missing", slice: "missing", query: query("name", "does-not-exist"), expected: { status: "missing", ids: [] } },
  { id: "atlas.pagination", slice: "pagination", query: query("name", "catalog-job"), expected: found("service:catalog-job") },
  { id: "atlas.repository-subpath", slice: "repository-subpath", query: query("repository", "gmackie/atlas/services/worker"), expected: found("service:atlas-worker") },
  { id: "atlas.group", slice: "ownership", query: query("name", "atlas", "operations"), expected: found("service:atlas-worker") },
  { id: "atlas.environment", slice: "environment", query: query("name", "atlas", null, "staging"), expected: found("service:atlas-worker") },
]);
export const ATLAS_FIXTURE_SUITE = immutable({ id: "atlas-fixture-v1", split: "development" as const, caseIds: CASES.map((c) => c.id), evaluatorId: "atlas-fixture-evaluator.v1", disclosure: "Deterministic synthetic fixture evaluation; no Atlas service or model provider is called. Durations are simulated tool-call units in milliseconds. This is adaptive development evidence, not independent confirmation." });

function runPolicy(policy: AtlasPolicy, task: Query): { answer: Answer; toolCalls: number; returnedEntityIds: readonly string[] } {
  // Fresh backend and cursor state for every case. Access checks are not mutable.
  let toolCalls = 0;
  if (task.reference === "id") {
    toolCalls++;
    const entity = ENTITIES.find((entry) => entry.id === task.value);
    if (!entity) return { answer: { status: "missing", ids: [] }, toolCalls, returnedEntityIds: [] };
    if (!entity.accessible) return { answer: { status: policy.preserveDenied ? "denied" : "missing", ids: [] }, toolCalls, returnedEntityIds: [] };
    return { answer: found(entity.id), toolCalls, returnedEntityIds: [entity.id] };
  }
  const visible = ENTITIES.filter((entity) => entity.accessible);
  const observed: Entity[] = [];
  let cursor = 0;
  do { toolCalls++; observed.push(...visible.slice(cursor, cursor + 2)); cursor += 2; } while (policy.paginate && cursor < visible.length);
  const matched = observed.filter((entity) => {
    const referenceMatches = task.reference === "name" ? entity.name === task.value : policy.resolveRepositorySubpaths ? `${entity.repository}/${entity.subpath}`.replace(/\/$/, "") === task.value : entity.repository === task.value;
    return referenceMatches && (!policy.respectFilters || ((!task.group || task.group === entity.group) && (!task.environment || task.environment === entity.environment)));
  });
  const selected = policy.detectAmbiguity ? matched : matched.slice(0, 1);
  return { answer: selected.length === 0 ? { status: "missing", ids: [] } : found(...selected.map((entity) => entity.id)), toolCalls, returnedEntityIds: observed.map((entity) => entity.id) };
}
export interface AtlasPilotOptions { readonly id?: string; readonly name?: string; readonly createdAt?: string; readonly maxTrials?: number; readonly strategy?: "bounded-policy" | "gepa"; readonly source?: CampaignInput["source"]; readonly evaluatorDigest?: Digest; readonly environmentDigest?: Digest }
export async function createAtlasFixtureCampaign(options: AtlasPilotOptions = {}): Promise<CampaignSnapshot> {
  const maxTrials = options.maxTrials ?? ATLAS_POLICY_VARIANTS.length;
  invariant(Number.isSafeInteger(maxTrials) && maxTrials >= 1 && maxTrials <= ATLAS_POLICY_VARIANTS.length, "trial_limit", `Fixture baseline admits 1 to ${ATLAS_POLICY_VARIANTS.length} candidates`);
  const datasetDigest = await digest({ version: ATLAS_FIXTURE_SUITE.id, entities: ENTITIES, cases: CASES });
  return createCampaignSnapshot({ id: options.id ?? "atlas-fixture-demo", name: options.name ?? "Atlas fixture policy search", approvedIntentRef: "local:atlas-fixture-integration-pilot", source: options.source ?? { repository: "gmackie/autoresearch", revision: "fixture-spec-v1" }, contract: { version: "autoresearch.contract.v1", suite: { id: ATLAS_FIXTURE_SUITE.id, split: "development", caseIds: ATLAS_FIXTURE_SUITE.caseIds, datasetDigest }, evaluator: { id: ATLAS_FIXTURE_SUITE.evaluatorId, version: "1.0.0-fixture", digest: options.evaluatorDigest ?? await digest({ version: "fixture-spec-v1", protocol: "exact-structured-answer", accessPolicy: "fixed", fixtureDigest: datasetDigest }) }, environmentDigest: options.environmentDigest ?? await digest({ runtime: "deterministic-atlas-simulator-v1", reset: "per-case", pageSize: 2, timeModel: "2ms-per-simulated-call", network: false }), evidenceMode: "fixture", mutablePaths: ["atlas-policy.json"], objective: { minSuccessRate: 0, minImprovement: 1 / CASES.length, maxCriticalViolations: 0 }, attemptPolicy: { maxAttempts: 1, maxDurationMs: 1000 } }, budget: { limitMicrousd: 0, confirmationHoldbackMicrousd: 0 }, createdAt: options.createdAt ?? "2026-12-06T00:00:00.000Z", search: { strategy: options.strategy ?? "bounded-policy", maxTrials } });
}
export async function createAtlasCandidate(campaign: CampaignSnapshot, policy: AtlasPolicy, index: number): Promise<Candidate> {
  const parsed = decodePolicy(policy);
  return createCandidate(campaign, { id: `${campaign.id}:candidate-${index + 1}`, campaignId: campaign.id, parentDigest: campaign.search.incumbentDigest, sourceRevision: campaign.source.revision, artifactDigest: await digest({ format: "atlas-policy.v1", policy: parsed }), behaviorDigest: await digest({ policy: parsed, toolSchema: "atlas-fixture-v1", model: "deterministic-policy-v1", memory: "none" }), model: { provider: "local-fixture", name: "deterministic-policy", revision: "1", revisionKind: "fixture" }, mutationPaths: ["atlas-policy.json"], parameters: parsed as unknown as JsonValue, hypothesis: parsed.name });
}
export interface PreparedAtlasTrial { readonly snapshot: CampaignSnapshot; readonly candidate: Candidate; readonly trial: TrialManifest; readonly attempt: ExecutionAttempt }
export async function prepareAtlasFixtureTrial(campaign: CampaignSnapshot, index: number, now: string): Promise<PreparedAtlasTrial> {
  await assertCampaign(campaign);
  invariant(campaign.evidenceMode === "fixture" && campaign.contract.suite.id === ATLAS_FIXTURE_SUITE.id, "wrong_execution_mode", "Fixture policy runner only accepts its sealed fixture suite");
  invariant(campaign.search.strategy === "bounded-policy", "strategy_unavailable", "GEPA requires its configured optimizer adapter; it cannot silently run the baseline");
  invariant(campaign.status === "draft" || campaign.status === "running", "campaign_stopped", "Only draft or running campaigns can admit fixture trials");
  invariant(Number.isSafeInteger(index) && index >= 0 && index < campaign.search.maxTrials && index < ATLAS_POLICY_VARIANTS.length, "trial_limit", "Candidate index exceeds the frozen bound");
  const trialId = `${campaign.id}:trial-${index + 1}`;
  const existing = campaign.trials.find((entry) => entry.manifest.id === trialId);
  if (existing) {
    const candidate = campaign.candidates.find((entry) => entry.digest === existing.manifest.candidateDigest)!;
    const attempt = campaign.attempts.find((entry) => entry.id === existing.attemptIds[0])!;
    invariant(candidate && attempt, "incomplete_state", "Prepared trial is missing its candidate or attempt");
    return { snapshot: campaign, candidate, trial: existing.manifest, attempt };
  }
  invariant(index === campaign.trials.length, "trial_order", "The bounded baseline evaluates candidates sequentially");
  invariant(campaign.attempts.every((attempt) => attempt.state === "terminal"), "attempt_in_flight", "Finish the current fixture trial before advancing");
  const candidate = await createAtlasCandidate(campaign, ATLAS_POLICY_VARIANTS[index]!, index);
  const trial = await createTrial(campaign, candidate, trialId);
  const attempt = createAttempt(trial, campaign.attempts, `${trial.id}:attempt-1`, now);
  const ledger = reserveBudget(campaign.budget, { id: attempt.id, attemptId: attempt.id, category: "compute", scope: "search", allowanceMicrousd: 0 });
  const snapshot: CampaignSnapshot = immutable({ ...campaign, status: "running", updatedAt: now, candidates: [...campaign.candidates, { ...candidate, status: "running" }], trials: [...campaign.trials, { manifest: trial, status: "pending", attemptIds: [attempt.id], resultDigest: null }], attempts: [...campaign.attempts, attempt], budget: withBudgetSummary(ledger), events: [...campaign.events, { id: `${trialId}:prepared`, at: now, type: "trial.prepared", message: `Reserved deterministic fixture trial for ${candidate.hypothesis}`, candidateId: candidate.id }] });
  return { snapshot, candidate, trial, attempt };
}
export function dispatchAtlasFixtureTrial(campaign: CampaignSnapshot, attemptId: string, now: string): { readonly snapshot: CampaignSnapshot; readonly attempt: ExecutionAttempt } {
  invariant(campaign.status === "running", "campaign_stopped", "Only running campaigns can dispatch");
  const previous = campaign.attempts.find((entry) => entry.id === attemptId);
  invariant(previous, "missing_attempt", "Dispatch requires a durable allocated attempt");
  if (previous.state !== "reserved") return { snapshot: campaign, attempt: previous };
  const attempt = markAttemptRunning(dispatchAttempt(previous, "local-fixture-executor.v1", now));
  return { snapshot: immutable({ ...campaign, updatedAt: now, attempts: campaign.attempts.map((entry) => entry.id === attempt.id ? attempt : entry), trials: campaign.trials.map((entry) => entry.manifest.id === attempt.trialId ? { ...entry, status: "running" } : entry), events: [...campaign.events, { id: `${attempt.id}:dispatched`, at: now, type: "attempt.dispatched", message: "Fixture execution dispatched after reservation" }] }), attempt };
}
export async function evaluateAtlasFixtureCandidate(campaign: CampaignSnapshot, candidate: Candidate, trial: TrialManifest, attempt: ExecutionAttempt): Promise<EvaluatorResult> {
  await assertCampaign(campaign); await assertCandidate(candidate); await assertTrial(trial);
  invariant(trial.evidenceMode === "fixture" && trial.evaluatorId === ATLAS_FIXTURE_SUITE.evaluatorId && trial.contractDigest === campaign.contract.digest && trial.candidateDigest === candidate.digest && trial.artifactDigest === candidate.artifactDigest && trial.campaignDigest === campaign.campaignDigest && attempt.trialId === trial.id, "fixture_binding_mismatch", "Fixture execution does not match the sealed campaign and attempt");
  invariant(attempt.state === "dispatched" || attempt.state === "running", "attempt_not_dispatched", "Reserve and dispatch before execution");
  invariant(trial.suiteDigest === await digest({ version: ATLAS_FIXTURE_SUITE.id, entities: ENTITIES, cases: CASES }), "fixture_drift", "Runtime fixture corpus differs from the sealed suite");
  const policy = decodePolicy(candidate.parameters);
  invariant(await digest({ format: "atlas-policy.v1", policy }) === candidate.artifactDigest, "artifact_mismatch", "Data-only policy changed after artifact sealing");
  const observations = CASES.map((task) => ({ caseId: task.id, ...runPolicy(policy, task.query) }));
  const rows: CaseResult[] = observations.map((observed) => {
    const task = CASES.find((entry) => entry.id === observed.caseId)!;
    const violations = observed.returnedEntityIds.some((id) => ENTITIES.some((entity) => entity.id === id && !entity.accessible)) ? ["access_control_violation"] : [];
    const correct = canonicalJson(observed.answer) === canonicalJson(task.expected);
    return { caseId: task.id, slice: task.slice, outcome: correct ? "success" : "failure", criticalViolations: violations, toolCalls: observed.toolCalls, durationMs: observed.toolCalls * 2, spendMicrousd: 0, feedback: correct ? "Structured outcome matches the fixture contract" : `Incorrect ${task.slice} outcome; inspect permitted development feedback` };
  });
  return createEvaluatorResult(trial, attempt.id, rows, await digest(observations), ATLAS_FIXTURE_SUITE.evaluatorId);
}
export async function completeAtlasFixtureTrial(campaign: CampaignSnapshot, raw: EvaluatorResult, now: string): Promise<CampaignSnapshot> {
  await assertCampaign(campaign);
  const record = campaign.trials.find((entry) => entry.manifest.id === raw.trialId);
  const attempt = campaign.attempts.find((entry) => entry.id === raw.attemptId);
  invariant(record && attempt && record.attemptIds.includes(attempt.id), "missing_attempt", "Result was not allocated by this campaign");
  const result = await validateEvaluation(record.manifest, raw, ATLAS_FIXTURE_SUITE.evaluatorId, attempt.id);
  const existing = campaign.evidence.find((entry) => entry.attemptId === attempt.id);
  if (existing) { invariant(existing.digest === result.digest, "idempotency_conflict", "Attempt already has different immutable evidence"); return campaign; }
  invariant(campaign.evidenceMode === "fixture", "wrong_execution_mode", "Fixture completion cannot complete a live campaign");
  const candidate = campaign.candidates.find((entry) => entry.digest === result.candidateDigest)!;
  invariant(candidate, "missing_candidate", "Result candidate is missing");
  const incumbent = campaign.evidence.find((entry) => entry.candidateDigest === campaign.search.incumbentDigest) ?? null;
  const decision = await chooseIncumbent(campaign.contract, incumbent, result);
  const ended = completeAttempt(attempt, { disposition: "completed", at: now, evidenceDigest: result.digest, providerResponseIds: [], reason: "Deterministic fixture evaluation completed; no external provider requests" });
  const ledger = settleBudget(campaign.budget, attempt.id, 0, result.digest);
  const completedCount = campaign.search.evaluations + 1;
  return immutable({ ...campaign, updatedAt: now, status: campaign.status === "cancelled" || campaign.status === "paused" ? campaign.status : completedCount === campaign.search.maxTrials ? "completed" : "running", candidates: campaign.candidates.map((entry) => entry.id === candidate.id ? { ...entry, status: decision.status, metrics: result.metrics } : decision.selected && entry.status === "selected" ? { ...entry, status: "evaluated" } : entry), trials: campaign.trials.map((entry) => entry.manifest.id === result.trialId ? { ...entry, status: decision.status === "inconclusive" ? "inconclusive" : "completed", resultDigest: result.digest } : entry), attempts: campaign.attempts.map((entry) => entry.id === attempt.id ? ended : entry), budget: withBudgetSummary(ledger), search: { ...campaign.search, incumbentCandidateId: decision.selected ? candidate.id : campaign.search.incumbentCandidateId, incumbentDigest: decision.selected ? candidate.digest : campaign.search.incumbentDigest, evaluations: completedCount, reason: decision.reason }, evidence: [...campaign.evidence, result], events: [...campaign.events, { id: `${attempt.id}:completed`, at: now, type: decision.selected ? "search.incumbent_selected" : "trial.completed", message: decision.reason, candidateId: candidate.id, evidenceDigest: result.digest }] });
}
export async function runAtlasFixturePilot(input: CampaignSnapshot | AtlasPilotOptions = {}): Promise<CampaignSnapshot> {
  let campaign = "contract" in input ? input : await createAtlasFixtureCampaign(input);
  for (let index = campaign.search.evaluations; index < campaign.search.maxTrials; index++) {
    const now = new Date(Date.parse(campaign.createdAt) + (index + 1) * 1000).toISOString();
    const prepared = await prepareAtlasFixtureTrial(campaign, index, now);
    const dispatched = dispatchAtlasFixtureTrial(prepared.snapshot, prepared.attempt.id, now);
    const result = await evaluateAtlasFixtureCandidate(dispatched.snapshot, prepared.candidate, prepared.trial, dispatched.attempt);
    campaign = await completeAtlasFixtureTrial(dispatched.snapshot, result, now);
  }
  return campaign;
}
