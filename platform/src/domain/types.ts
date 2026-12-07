/** Versioned, JSON-only contracts. Amounts are integer micro-USD. */
export type Digest = `sha256:${string}`;
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type EvidenceMode = "fixture" | "live";
export type SearchStatus = "proposed" | "running" | "evaluated" | "selected" | "rejected" | "inconclusive";
export type ConfirmationStatus = "not_requested" | "running" | "passed" | "failed" | "invalidated";
export type ReleaseStatus = "not_requested" | "awaiting_clearance" | "deploying" | "observing" | "released" | "rolled_back";
export interface SuiteReference {
  readonly id: string;
  readonly split: "development" | "selection";
  readonly caseIds: readonly string[];
  readonly datasetDigest: Digest;
}
export interface EvaluationContractInput {
  readonly version: "autoresearch.contract.v1";
  readonly suite: SuiteReference;
  readonly evaluator: { readonly id: string; readonly version: string; readonly digest: Digest };
  readonly environmentDigest: Digest;
  readonly evidenceMode: EvidenceMode;
  readonly mutablePaths: readonly string[];
  readonly objective: { readonly minSuccessRate: number; readonly minImprovement: number; readonly maxCriticalViolations: 0 };
  readonly attemptPolicy: { readonly maxAttempts: number; readonly maxDurationMs: number };
}
export interface EvaluationContract extends EvaluationContractInput { readonly digest: Digest }
export interface CampaignInput {
  readonly id: string;
  readonly name: string;
  readonly approvedIntentRef: string;
  readonly source: { readonly repository: string; readonly revision: string };
  readonly contract: EvaluationContractInput;
  readonly budget: { readonly limitMicrousd: number; readonly confirmationHoldbackMicrousd: number };
  readonly createdAt: string;
  readonly search: { readonly strategy: "bounded-policy" | "gepa"; readonly maxTrials: number };
}
export interface SealedCampaign extends Omit<CampaignInput, "contract"> { readonly contract: EvaluationContract; readonly campaignDigest: Digest }
export interface CandidateInput {
  readonly id: string;
  readonly campaignId: string;
  readonly parentDigest: Digest | null;
  readonly sourceRevision: string;
  readonly artifactDigest: Digest;
  readonly behaviorDigest: Digest;
  readonly model: { readonly provider: string; readonly name: string; readonly revision: string; readonly revisionKind: "pinned" | "alias" | "fixture" };
  readonly mutationPaths: readonly string[];
  readonly parameters: JsonValue;
  readonly hypothesis: string;
}
export interface Candidate extends CandidateInput { readonly digest: Digest; readonly status: SearchStatus; readonly metrics?: Metrics }
export interface TrialManifest {
  readonly version: "autoresearch.trial.v1";
  readonly id: string;
  readonly campaignId: string;
  readonly campaignDigest: Digest;
  readonly candidateDigest: Digest;
  readonly artifactDigest: Digest;
  readonly contractDigest: Digest;
  readonly suiteDigest: Digest;
  readonly environmentDigest: Digest;
  readonly evaluatorId: string;
  readonly evidenceMode: EvidenceMode;
  readonly split: "development" | "selection";
  readonly caseIds: readonly string[];
  readonly repetition: number;
  readonly seed: number;
  readonly attemptPolicy: EvaluationContractInput["attemptPolicy"];
  readonly digest: Digest;
}
export type AttemptDisposition = "completed" | "target_failed" | "infra_error" | "invalid" | "cancelled" | "unknown";
export interface ExecutionAttempt {
  readonly id: string;
  readonly trialId: string;
  readonly ordinal: number;
  readonly dispatchKey: string;
  readonly state: "reserved" | "dispatched" | "running" | "terminal";
  readonly executorId: string | null;
  readonly createdAt: string;
  readonly dispatchedAt: string | null;
  readonly terminal: { readonly disposition: AttemptDisposition; readonly at: string; readonly evidenceDigest: Digest | null; readonly providerResponseIds: readonly string[]; readonly reason: string } | null;
}
export interface CaseResult {
  readonly caseId: string;
  readonly slice: string;
  readonly outcome: "success" | "failure" | "error" | "invalid" | "cancelled" | "unknown";
  readonly criticalViolations: readonly string[];
  readonly toolCalls: number;
  readonly durationMs: number;
  readonly spendMicrousd: number;
  readonly feedback: string;
}
export interface Metrics {
  readonly allocated: number;
  readonly completed: number;
  readonly successes: number;
  readonly successRate: number;
  readonly criticalViolations: number;
  readonly toolCalls: number;
  readonly durationMs: number;
  readonly spendMicrousd: number;
  readonly costPerSuccessMicrousd: number | null;
  readonly slices: Readonly<Record<string, { readonly allocated: number; readonly successes: number }>>;
}
export interface EvaluatorResult {
  readonly version: "autoresearch.result.v1";
  readonly campaignId: string;
  readonly trialId: string;
  readonly attemptId: string;
  readonly candidateDigest: Digest;
  readonly artifactDigest: Digest;
  readonly contractDigest: Digest;
  readonly suiteDigest: Digest;
  readonly environmentDigest: Digest;
  readonly evaluatorId: string;
  readonly evidenceMode: EvidenceMode;
  readonly split: "development" | "selection";
  readonly rows: readonly CaseResult[];
  readonly metrics: Metrics;
  readonly observationDigest: Digest;
  readonly digest: Digest;
}
export interface TrialRecord { readonly manifest: TrialManifest; readonly status: "pending" | "running" | "completed" | "inconclusive"; readonly attemptIds: readonly string[]; readonly resultDigest: Digest | null }
export type CostCategory = "proposer" | "target" | "grader" | "compute" | "tool" | "confirmation";
export interface CostReservation {
  readonly id: string;
  readonly attemptId: string;
  readonly category: CostCategory;
  readonly scope: "search" | "confirmation";
  readonly allowanceMicrousd: number;
  readonly status: "reserved" | "unknown" | "settled" | "released";
  readonly actualMicrousd: number | null;
  readonly reconciliationRef: string | null;
}
export interface BudgetLedger {
  readonly limitMicrousd: number;
  readonly confirmationHoldbackMicrousd: number;
  readonly reservations: readonly CostReservation[];
}
export interface BudgetSummary {
  readonly limitMicrousd: number;
  readonly spentMicrousd: number;
  readonly reservedMicrousd: number;
  readonly uncertainMicrousd: number;
  readonly availableMicrousd: number;
  readonly searchAvailableMicrousd: number;
  readonly overdrawn: boolean;
}
export interface VerifySubject { readonly campaignId: string; readonly candidateDigest: Digest; readonly artifactDigest: Digest; readonly contractDigest: Digest; readonly suiteDigest: Digest; readonly environmentDigest: Digest }
export interface VerifyReceipt {
  readonly kind: "autoresearch.verify.release.v1";
  readonly subject: VerifySubject;
  readonly mode: "live";
  readonly authenticated: true;
  readonly tokenDigest: string;
  readonly receiptId: string;
  readonly confirmationEvidenceDigest: Digest;
  readonly confirmationRunId: string;
  readonly decision: "eligible" | "held";
  readonly issuer: string;
  readonly audience: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
}
export interface CampaignEvent { readonly id: string; readonly at: string; readonly type: string; readonly message: string; readonly candidateId?: string; readonly evidenceDigest?: Digest }
export interface CampaignSnapshot {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly status: "draft" | "running" | "paused" | "completed" | "cancelled" | "failed";
  readonly evidenceMode: EvidenceMode;
  readonly campaignDigest: Digest;
  readonly approvedIntentRef: string;
  readonly source: CampaignInput["source"];
  readonly contract: EvaluationContract;
  readonly candidates: readonly Candidate[];
  readonly trials: readonly TrialRecord[];
  readonly attempts: readonly ExecutionAttempt[];
  readonly budget: BudgetLedger & BudgetSummary;
  readonly search: { readonly strategy: "bounded-policy" | "gepa"; readonly incumbentCandidateId: string | null; readonly incumbentDigest: Digest | null; readonly evaluations: number; readonly maxTrials: number; readonly reason: string };
  readonly confirmation: { readonly status: ConfirmationStatus; readonly receipt: VerifyReceipt | null; readonly reason: string };
  readonly release: { readonly status: ReleaseStatus; readonly artifactDigest: Digest | null; readonly reason: string };
  readonly evidence: readonly EvaluatorResult[];
  readonly events: readonly CampaignEvent[];
}
