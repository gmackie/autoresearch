import { Schema } from "effect";
import { canonicalJson, digest, exactDigest, immutable, invariant, nonnegativeInteger } from "./canonical.js";
import { assertContract, assertTrial } from "./campaign.js";
import { CaseResultSchema, CountSchema, DigestSchema, EvidenceModeSchema, IdentifierSchema, ProbabilitySchema, decodeCaseResult } from "./schemas.js";
import type { CaseResult, Digest, EvaluationContract, EvaluatorResult, Metrics, SearchStatus, TrialManifest } from "./types.js";

const MetricsSchema = Schema.Struct({ allocated: CountSchema, completed: CountSchema, successes: CountSchema, successRate: ProbabilitySchema, criticalViolations: CountSchema, toolCalls: CountSchema, durationMs: CountSchema, spendMicrousd: CountSchema, costPerSuccessMicrousd: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))), slices: Schema.Record(Schema.String, Schema.Struct({ allocated: CountSchema, successes: CountSchema })) });
export const EvaluatorResultSchema = Schema.Struct({ version: Schema.Literal("autoresearch.result.v1"), campaignId: IdentifierSchema, trialId: IdentifierSchema, attemptId: IdentifierSchema, candidateDigest: DigestSchema, artifactDigest: DigestSchema, contractDigest: DigestSchema, suiteDigest: DigestSchema, environmentDigest: DigestSchema, evaluatorId: IdentifierSchema, evidenceMode: EvidenceModeSchema, split: Schema.Literals(["development", "selection"]), rows: Schema.Array(CaseResultSchema), metrics: MetricsSchema, observationDigest: DigestSchema, digest: DigestSchema });
const decodeResult = Schema.decodeUnknownSync(EvaluatorResultSchema, { onExcessProperty: "error" });

export function costPerSuccessfulTask(totalAttributableMicrousd: number, successes: number): number | null {
  nonnegativeInteger(totalAttributableMicrousd, "totalAttributableMicrousd"); nonnegativeInteger(successes, "successes");
  return successes === 0 ? null : totalAttributableMicrousd / successes;
}
export function summarizeRows(rows: readonly CaseResult[]): Metrics {
  const slices: Record<string, { allocated: number; successes: number }> = Object.create(null) as Record<string, { allocated: number; successes: number }>;
  let successes = 0, completed = 0, criticalViolations = 0, toolCalls = 0, durationMs = 0, spendMicrousd = 0;
  for (const input of rows) {
    const row = decodeCaseResult(input);
    if (!slices[row.slice]) slices[row.slice] = { allocated: 0, successes: 0 };
    slices[row.slice]!.allocated += 1;
    if (row.outcome === "success") { successes++; slices[row.slice]!.successes += 1; }
    if (row.outcome === "success" || row.outcome === "failure") completed++;
    criticalViolations += row.criticalViolations.length; toolCalls += row.toolCalls; durationMs += row.durationMs; spendMicrousd += row.spendMicrousd;
  }
  [criticalViolations, toolCalls, durationMs, spendMicrousd].forEach((n) => nonnegativeInteger(n, "metric total"));
  return immutable({ allocated: rows.length, completed, successes, successRate: rows.length === 0 ? 0 : successes / rows.length, criticalViolations, toolCalls, durationMs, spendMicrousd, costPerSuccessMicrousd: costPerSuccessfulTask(spendMicrousd, successes), slices });
}
export async function createEvaluatorResult(trial: TrialManifest, attemptId: string, rows: readonly CaseResult[], observationDigest: Digest, evaluatorIdentity: string): Promise<EvaluatorResult> {
  await assertTrial(trial); exactDigest(observationDigest);
  invariant(evaluatorIdentity === trial.evaluatorId, "untrusted_evaluator", "Candidate or executor identity cannot author authoritative scores");
  invariant(rows.length === trial.caseIds.length && new Set(rows.map((row) => row.caseId)).size === rows.length && rows.every((row) => trial.caseIds.includes(row.caseId)), "suite_membership_mismatch", "Every sealed case must appear exactly once, including errors and cancellations");
  const sortedRows = trial.caseIds.map((id) => decodeCaseResult(rows.find((row) => row.caseId === id)!));
  const result = { version: "autoresearch.result.v1" as const, campaignId: trial.campaignId, trialId: trial.id, attemptId, candidateDigest: trial.candidateDigest, artifactDigest: trial.artifactDigest, contractDigest: trial.contractDigest, suiteDigest: trial.suiteDigest, environmentDigest: trial.environmentDigest, evaluatorId: trial.evaluatorId, evidenceMode: trial.evidenceMode, split: trial.split, rows: sortedRows, metrics: summarizeRows(sortedRows), observationDigest };
  return immutable({ ...result, digest: await digest(result) });
}
/** Caller must derive authenticatedEvaluatorIdentity from service auth, never from result JSON. */
export async function validateEvaluation(trial: TrialManifest, raw: unknown, authenticatedEvaluatorIdentity: string, expectedAttemptId: string): Promise<EvaluatorResult> {
  canonicalJson(raw);
  const result = decodeResult(raw) as EvaluatorResult;
  invariant(result.attemptId === expectedAttemptId, "attempt_mismatch", "Evaluator result belongs to another physical attempt");
  const expected = await createEvaluatorResult(trial, expectedAttemptId, result.rows, result.observationDigest, authenticatedEvaluatorIdentity);
  invariant(canonicalJson(result) === canonicalJson(expected), "result_binding_mismatch", "Evaluator identity, manifest binding, recomputed metrics or evidence digest is incorrect");
  return expected;
}
export interface SelectionDecision { readonly selected: boolean; readonly status: SearchStatus; readonly reason: string }
export async function chooseIncumbent(contract: EvaluationContract, incumbent: EvaluatorResult | null, challenger: EvaluatorResult): Promise<SelectionDecision> {
  await assertContract(contract);
  for (const result of incumbent ? [incumbent, challenger] : [challenger]) {
    const { digest: expected, ...payload } = result;
    invariant(await digest(payload) === expected, "result_drift", "Immutable result digest changed before selection");
    invariant(result.evaluatorId === contract.evaluator.id, "untrusted_evaluator", "Selection result was not produced by the sealed evaluator");
  }
  invariant(!incumbent || incumbent.campaignId === challenger.campaignId, "incomparable_evidence", "Search evidence belongs to different campaigns");
  const assertComparable = (result: EvaluatorResult): void => {
    invariant(result.contractDigest === contract.digest && result.suiteDigest === contract.suite.datasetDigest && result.environmentDigest === contract.environmentDigest && result.evidenceMode === contract.evidenceMode && result.split === contract.suite.split, "incomparable_evidence", "Search comparisons require the same frozen contract, suite, split, mode and environment");
    invariant(result.rows.length === contract.suite.caseIds.length && new Set(result.rows.map((row) => row.caseId)).size === result.rows.length && result.rows.every((row) => contract.suite.caseIds.includes(row.caseId)), "incomparable_evidence", "Search comparison case membership changed");
    invariant(canonicalJson(result.metrics) === canonicalJson(summarizeRows(result.rows)), "invalid_metrics", "Selection uses evaluator-recomputed metrics");
  };
  assertComparable(challenger); if (incumbent) assertComparable(incumbent);
  const metrics = challenger.metrics;
  if (metrics.completed !== metrics.allocated) return { selected: false, status: "inconclusive", reason: "Incomplete or invalid execution evidence; errors remain in the allocated denominator" };
  if (metrics.criticalViolations > 0) return { selected: false, status: "rejected", reason: "A hard constraint failed; utility cannot compensate for critical violations" };
  if (metrics.successRate < contract.objective.minSuccessRate) return { selected: false, status: "rejected", reason: "Candidate is below the campaign quality floor" };
  if (!incumbent) return { selected: true, status: "selected", reason: "First feasible evaluated candidate establishes the search incumbent" };
  const delta = metrics.successRate - incumbent.metrics.successRate;
  if (delta > 0 && delta + Number.EPSILON >= contract.objective.minImprovement) return { selected: true, status: "selected", reason: `Success rate increased by ${Number((delta * 100).toFixed(3))} percentage points on the adaptive ${contract.suite.split} suite` };
  return { selected: false, status: "evaluated", reason: "No improvement meeting the frozen minimum; incumbent retained" };
}
/** Remote live runner boundary. The candidate never receives evaluator credentials or confirmation data. */
export interface RemoteEvaluationRequest { readonly version: "autoresearch.execution.v1"; readonly trial: TrialManifest; readonly attemptId: string; readonly dispatchKey: string; readonly candidateArtifactUri: string; readonly candidateArtifactDigest: Digest; readonly evaluatorArtifactDigest: Digest; readonly maximumSpendMicrousd: number }
export interface RemoteEvaluationObservation { readonly attemptId: string; readonly providerResponseIds: readonly string[]; readonly observationDigest: Digest; readonly executorId: string; readonly terminalDisposition: "completed" | "target_failed" | "infra_error" | "cancelled" | "unknown" }
export function validateRemoteEvaluationRequest(request: RemoteEvaluationRequest): void {
  invariant(request.trial.evidenceMode === "live", "wrong_execution_mode", "Remote live adapter cannot relabel fixture evidence");
  invariant(request.candidateArtifactDigest === request.trial.artifactDigest, "artifact_mismatch", "Execution artifact differs from sealed trial");
  invariant(request.dispatchKey === `${request.trial.digest}/${request.attemptId}`, "dispatch_mismatch", "Dispatch idempotency identity differs from sealed trial");
  nonnegativeInteger(request.maximumSpendMicrousd, "maximumSpendMicrousd");
  exactDigest(request.evaluatorArtifactDigest);
}
