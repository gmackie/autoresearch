import { canonicalJson, digest, exactDigest, immutable, invariant, validTimestamp } from "./canonical.js";
import { createBudget, withBudgetSummary } from "./budget.js";
import { decodeCampaignInput, decodeCandidateInput, decodeEvaluationContractInput } from "./schemas.js";
import type { CampaignInput, CampaignSnapshot, Candidate, CandidateInput, EvaluationContract, EvaluationContractInput, SealedCampaign, TrialManifest, VerifyReceipt, VerifySubject } from "./types.js";

function checkPath(path: string): void {
  invariant(!path.startsWith("/") && !path.includes("\\") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..") && !/[\u0000-\u001f]/.test(path), "invalid_path", "Mutation paths must be normalized relative paths");
}
export async function sealContract(input: EvaluationContractInput): Promise<EvaluationContract> {
  canonicalJson(input);
  input = decodeEvaluationContractInput(input) as EvaluationContractInput;
  invariant(input.suite.caseIds.length > 0 && new Set(input.suite.caseIds).size === input.suite.caseIds.length, "invalid_suite", "Suite membership must be nonempty and unique");
  input.mutablePaths.forEach(checkPath);
  invariant(new Set(input.mutablePaths).size === input.mutablePaths.length, "invalid_paths", "Mutation allowlist contains duplicates");
  return immutable({ ...input, digest: await digest(input) });
}
export async function assertContract(contract: EvaluationContract): Promise<void> {
  const { digest: expected, ...input } = contract;
  invariant(await digest(input) === expected, "contract_drift", "Evaluation contract changed after sealing; start a new campaign");
}
export async function sealCampaign(input: unknown): Promise<SealedCampaign> {
  canonicalJson(input);
  const parsed = decodeCampaignInput(input) as CampaignInput;
  validTimestamp(parsed.createdAt);
  createBudget(parsed.budget.limitMicrousd, parsed.budget.confirmationHoldbackMicrousd);
  const contract = await sealContract(parsed.contract);
  const value = { ...parsed, contract };
  return immutable({ ...value, campaignDigest: await digest(value) });
}
export async function createCampaignSnapshot(input: unknown): Promise<CampaignSnapshot> {
  const campaign = await sealCampaign(input);
  return immutable({ id: campaign.id, name: campaign.name, createdAt: campaign.createdAt, updatedAt: campaign.createdAt, status: "draft", evidenceMode: campaign.contract.evidenceMode, campaignDigest: campaign.campaignDigest, approvedIntentRef: campaign.approvedIntentRef, source: campaign.source, contract: campaign.contract, candidates: [], trials: [], attempts: [], budget: withBudgetSummary(createBudget(campaign.budget.limitMicrousd, campaign.budget.confirmationHoldbackMicrousd)), search: { ...campaign.search, incumbentCandidateId: null, incumbentDigest: null, evaluations: 0, reason: "No candidate has been evaluated" }, confirmation: { status: "not_requested", receipt: null, reason: "Independent Verify confirmation has not been requested" }, release: { status: "not_requested", artifactDigest: null, reason: "No Flightdeck clearance or deployment has been requested" }, evidence: [], events: [{ id: `${campaign.id}:created`, at: campaign.createdAt, type: "campaign.created", message: "Immutable campaign contract sealed" }] });
}
export async function assertCampaign(snapshot: CampaignSnapshot): Promise<void> {
  await assertContract(snapshot.contract);
  invariant(snapshot.evidenceMode === snapshot.contract.evidenceMode, "campaign_drift", "Campaign evidence mode differs from its sealed contract");
  const original = { id: snapshot.id, name: snapshot.name, createdAt: snapshot.createdAt, approvedIntentRef: snapshot.approvedIntentRef, source: snapshot.source, contract: snapshot.contract, budget: { limitMicrousd: snapshot.budget.limitMicrousd, confirmationHoldbackMicrousd: snapshot.budget.confirmationHoldbackMicrousd }, search: { strategy: snapshot.search.strategy, maxTrials: snapshot.search.maxTrials } };
  invariant(await digest(original) === snapshot.campaignDigest, "campaign_drift", "Frozen campaign configuration changed");
}
export async function createCandidate(campaign: CampaignSnapshot, input: unknown): Promise<Candidate> {
  await assertCampaign(campaign); canonicalJson(input);
  const candidate = decodeCandidateInput(input) as CandidateInput;
  invariant(candidate.campaignId === campaign.id, "wrong_campaign", "Candidate belongs to another campaign");
  invariant(!campaign.candidates.some((c) => c.id === candidate.id), "duplicate_candidate", "Candidate id already exists");
  candidate.mutationPaths.forEach(checkPath);
  invariant(candidate.mutationPaths.every((path) => campaign.contract.mutablePaths.includes(path)), "protected_mutation", "Candidate mutation falls outside the frozen allowlist");
  invariant(candidate.parentDigest === null || campaign.candidates.some((c) => c.digest === candidate.parentDigest), "missing_parent", "Candidate lineage must reference a known candidate");
  invariant(campaign.evidenceMode === "fixture" ? candidate.model.revisionKind === "fixture" : candidate.model.revisionKind !== "fixture", "wrong_execution_mode", "Candidate execution mode differs from the sealed campaign");
  return immutable({ ...candidate, digest: await digest(candidate), status: "proposed" });
}
export async function assertCandidate(candidate: Candidate): Promise<void> {
  const { digest: expected, status: _status, metrics: _metrics, ...input } = candidate;
  invariant(await digest(input) === expected, "candidate_drift", "Candidate changed after sealing");
}
export async function createTrial(campaign: CampaignSnapshot, candidate: Candidate, id: string, repetition = 0, seed = 0): Promise<TrialManifest> {
  await assertCampaign(campaign); await assertCandidate(candidate);
  invariant(candidate.campaignId === campaign.id, "wrong_campaign", "Candidate belongs to another campaign");
  invariant(campaign.status === "draft" || campaign.status === "running", "campaign_stopped", "Only draft or running campaigns can allocate trials");
  invariant(campaign.trials.length < campaign.search.maxTrials, "trial_limit", "Frozen trial budget exhausted");
  invariant(!campaign.trials.some((trial) => trial.manifest.id === id), "duplicate_trial", "Logical trial id already exists");
  invariant(Number.isSafeInteger(repetition) && repetition >= 0 && Number.isSafeInteger(seed) && seed >= 0, "invalid_repetition", "Repetition and seed must be nonnegative integers");
  const input = { version: "autoresearch.trial.v1" as const, id, campaignId: campaign.id, campaignDigest: campaign.campaignDigest, candidateDigest: candidate.digest, artifactDigest: candidate.artifactDigest, contractDigest: campaign.contract.digest, suiteDigest: campaign.contract.suite.datasetDigest, environmentDigest: campaign.contract.environmentDigest, evaluatorId: campaign.contract.evaluator.id, evidenceMode: campaign.evidenceMode, split: campaign.contract.suite.split, caseIds: campaign.contract.suite.caseIds, repetition, seed, attemptPolicy: campaign.contract.attemptPolicy };
  return immutable({ ...input, digest: await digest(input) });
}
export async function assertTrial(trial: TrialManifest): Promise<void> {
  const { digest: expected, ...input } = trial;
  invariant(await digest(input) === expected, "trial_drift", "Logical trial manifest changed");
}
export function expectedVerifySubject(campaign: CampaignSnapshot, candidate: Candidate): VerifySubject {
  return immutable({ campaignId: campaign.id, candidateDigest: candidate.digest, artifactDigest: candidate.artifactDigest, contractDigest: campaign.contract.digest, suiteDigest: campaign.contract.suite.datasetDigest, environmentDigest: campaign.contract.environmentDigest });
}
/** Call only with the result of the signature-verifying adapter, never parsed request JSON. */
export function recordVerifyConfirmation(campaign: CampaignSnapshot, receipt: VerifyReceipt, expected: VerifySubject, now: string): CampaignSnapshot {
  validTimestamp(now); validTimestamp(receipt.issuedAt); validTimestamp(receipt.expiresAt);
  invariant(campaign.evidenceMode === "live" && campaign.contract.evidenceMode === "live" && receipt.mode === "live", "fixture_not_confirmable", "Fixture results cannot confer release eligibility");
  invariant(receipt.authenticated === true && receipt.kind === "autoresearch.verify.release.v1", "untrusted_confirmation", "Only a signature-authenticated Verify receipt can change confirmation");
  invariant(canonicalJson(receipt.subject) === canonicalJson(expected), "confirmation_subject_mismatch", "Verify receipt does not bind the exact requested subject");
  const candidate = campaign.candidates.find((c) => c.digest === expected.candidateDigest);
  invariant(candidate && canonicalJson(expectedVerifySubject(campaign, candidate)) === canonicalJson(expected), "confirmation_subject_mismatch", "Confirmation subject is not this campaign candidate");
  invariant(candidate.model.revisionKind !== "fixture", "fixture_not_confirmable", "Fixture candidates cannot become live release subjects");
  invariant(Date.parse(receipt.issuedAt) <= Date.parse(now) && Date.parse(receipt.expiresAt) > Date.parse(now), "expired_confirmation", "Verify receipt is expired or not yet valid");
  exactDigest(receipt.confirmationEvidenceDigest);
  return immutable({ ...campaign, updatedAt: now, confirmation: { status: receipt.decision === "eligible" ? "passed" : "failed", receipt, reason: receipt.decision === "eligible" ? "Independent Verify receipt accepted for the exact subject" : "Verify held this subject" } });
}
