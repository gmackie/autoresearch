import { describe, expect, it } from "vitest";
import { ATLAS_POLICY_VARIANTS, assertCampaign, assertContract, budgetSummary, canonicalJson, chooseIncumbent, completeAtlasFixtureTrial, completeAttempt, costPerSuccessfulTask, createAtlasCandidate, createAtlasFixtureCampaign, createAttempt, createBudget, createCandidate, createEvaluatorResult, digest, dispatchAtlasFixtureTrial, dispatchAttempt, evaluateAtlasFixtureCandidate, expectedVerifySubject, markCostUnknown, prepareAtlasFixtureTrial, recordVerifyConfirmation, releaseUndispatchedBudget, reserveBudget, runAtlasFixturePilot, sealCampaign, settleBudget, validateEvaluation, validateRemoteEvaluationRequest } from "../src/domain/index.js";
import type { Digest, VerifyReceipt } from "../src/domain/index.js";
const now = "2026-12-06T12:00:00.000Z", later = "2026-12-06T12:01:00.000Z";
const hex = `sha256:${"0".repeat(64)}` as Digest;
const charge = (id: string, allowanceMicrousd: number, scope: "search" | "confirmation" = "search") => ({ id, attemptId: id, category: "compute" as const, scope, allowanceMicrousd });
async function fixture() {
  const campaign = await createAtlasFixtureCampaign({ createdAt: now });
  const p = await prepareAtlasFixtureTrial(campaign, 0, now);
  const d = dispatchAtlasFixtureTrial(p.snapshot, p.attempt.id, now);
  const result = await evaluateAtlasFixtureCandidate(d.snapshot, p.candidate, p.trial, d.attempt);
  return { ...p, ...d, result };
}
describe("canonical campaign identity", () => {
  it("orders keys and rejects ambiguous or executable non-JSON values", async () => {
    expect(await digest({ b: [2, 1], a: 3 })).toBe(await digest({ a: 3, b: [2, 1] }));
    for (const value of [{ a: undefined }, [NaN], new Date(), [, 2], "\ud800"]) expect(() => canonicalJson(value)).toThrow();
    expect(() => canonicalJson({ get score() { throw new Error("must never execute"); } })).toThrow("Accessors");
    const array: number[] = [0];
    Object.defineProperty(array, "0", { enumerable: true, get() { throw new Error("must never execute"); } });
    expect(() => canonicalJson(array)).toThrow("Array accessors");
    expect(Object.isFrozen((await createAtlasFixtureCampaign()).contract.suite.caseIds)).toBe(true);
  });
  it("freezes evaluator and optimizer configuration into campaign identity", async () => {
    const c = await createAtlasFixtureCampaign();
    await expect(assertContract({ ...c.contract, evaluator: { ...c.contract.evaluator, digest: hex } })).rejects.toMatchObject({ code: "contract_drift" });
    await expect(assertCampaign({ ...c, search: { ...c.search, maxTrials: 99 } })).rejects.toMatchObject({ code: "campaign_drift" });
    await expect(assertCampaign({ ...c, evidenceMode: "live" })).rejects.toMatchObject({ code: "campaign_drift" });
  });
  it("rejects unknown policies, confirmation suites and protected mutations", async () => {
    const c = await createAtlasFixtureCampaign();
    const { digest: _d, ...contract } = c.contract;
    const original = { id: c.id, name: c.name, createdAt: c.createdAt, approvedIntentRef: c.approvedIntentRef, source: c.source, contract, budget: { limitMicrousd: 0, confirmationHoldbackMicrousd: 0 }, search: { strategy: "bounded-policy", maxTrials: 5 } };
    await expect(sealCampaign({ ...original, disableAuth: true })).rejects.toThrow();
    await expect(sealCampaign({ ...original, contract: { ...contract, suite: { ...contract.suite, split: "confirmation" } } })).rejects.toThrow();
    const candidate = await createAtlasCandidate(c, ATLAS_POLICY_VARIANTS[0]!, 0);
    const { digest: _h, status: _s, metrics: _m, ...input } = candidate;
    await expect(createCandidate(c, { ...input, mutationPaths: ["autolab/evaluator/evaluate.py"] })).rejects.toMatchObject({ code: "protected_mutation" });
    await expect(createCandidate(c, { ...input, mutationPaths: ["../atlas-policy.json"] })).rejects.toMatchObject({ code: "invalid_path" });
  });
});
describe("all-attempt cost accounting", () => {
  it("reserves against prior state, protects confirmation holdback and rejects conflicting keys", () => {
    const initial = createBudget(100, 20), reserved = reserveBudget(initial, charge("a", 70));
    expect(reserveBudget(reserved, charge("a", 70))).toBe(reserved);
    expect(() => reserveBudget(reserved, charge("a", 71))).toThrow();
    expect(() => reserveBudget(reserved, charge("b", 11))).toThrow();
    expect(budgetSummary(reserved).searchAvailableMicrousd).toBe(10);
    expect(budgetSummary(reserveBudget(reserved, charge("confirm", 20, "confirmation"))).availableMicrousd).toBe(10);
    expect(initial.reservations).toHaveLength(0);
  });
  it("keeps lost-response allowance unavailable until reconciliation", () => {
    const ledger = markCostUnknown(reserveBudget(createBudget(100), charge("a", 80)), "a", "provider:request-1");
    expect(budgetSummary(ledger)).toMatchObject({ reservedMicrousd: 0, uncertainMicrousd: 80, availableMicrousd: 20 });
    expect(() => releaseUndispatchedBudget(ledger, "a", { neverDispatched: true, reference: "cancelled" })).toThrow();
    expect(() => reserveBudget(ledger, charge("retry", 80))).toThrow();
    const settled = settleBudget(ledger, "a", 30, "invoice-1");
    expect(budgetSummary(settled)).toMatchObject({ spentMicrousd: 30, uncertainMicrousd: 0, availableMicrousd: 70 });
    expect(settleBudget(settled, "a", 30, "invoice-1")).toEqual(settled);
    expect(() => settleBudget(settled, "a", 0, "different")).toThrow();
  });
  it("records overages honestly and blocks further admission; zero success has no finite ratio", () => {
    const ledger = settleBudget(reserveBudget(createBudget(100), charge("a", 80)), "a", 110, "invoice");
    expect(budgetSummary(ledger)).toMatchObject({ spentMicrousd: 110, availableMicrousd: 0, overdrawn: true });
    expect(() => reserveBudget(ledger, charge("b", 0))).toThrow();
    expect(() => createBudget(Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(costPerSuccessfulTask(100, 0)).toBeNull(); expect(costPerSuccessfulTask(100, 4)).toBe(25);
  });
});
describe("physical attempts and evaluator trust", () => {
  it("requires dispatch after reservation and commits immutable evidence idempotently", async () => {
    const p = await prepareAtlasFixtureTrial(await createAtlasFixtureCampaign(), 0, now);
    expect(p.attempt.state).toBe("reserved");
    await expect(evaluateAtlasFixtureCandidate(p.snapshot, p.candidate, p.trial, p.attempt)).rejects.toMatchObject({ code: "attempt_not_dispatched" });
    const f = await fixture(), finished = await completeAtlasFixtureTrial(f.snapshot, f.result, now);
    expect(await completeAtlasFixtureTrial(finished, f.result, later)).toBe(finished);
    const terminal = finished.attempts[0]!;
    expect(() => completeAttempt(terminal, { ...terminal.terminal!, disposition: "unknown" })).toThrow();
    expect(() => createAttempt(f.trial, [terminal], "retry", later)).toThrow();
    expect(() => dispatchAttempt(f.attempt, "other-executor", now)).toThrow();
  });
  it("preserves unknown outcomes and requires distinct retry identities", async () => {
    const f = await fixture(), trial = { ...f.trial, attemptPolicy: { ...f.trial.attemptPolicy, maxAttempts: 2 } };
    const unknown = completeAttempt(f.attempt, { disposition: "unknown", at: now, evidenceDigest: null, providerResponseIds: ["request-1"], reason: "Lost response" });
    expect(() => createAttempt(trial, [unknown], unknown.id, later)).toThrow();
    const retry = createAttempt(trial, [unknown], "new-attempt", later);
    expect(retry.ordinal).toBe(2); expect(retry.dispatchKey).not.toBe(unknown.dispatchKey); expect(unknown.terminal?.disposition).toBe("unknown");
  });
  it("rejects self-scoring, forged metrics, wrong attempts and omitted or duplicated cases", async () => {
    const f = await fixture();
    await expect(validateEvaluation(f.trial, f.result, "candidate", f.attempt.id)).rejects.toMatchObject({ code: "untrusted_evaluator" });
    await expect(validateEvaluation(f.trial, { ...f.result, metrics: { ...f.result.metrics, successRate: 1 } }, f.trial.evaluatorId, f.attempt.id)).rejects.toMatchObject({ code: "result_binding_mismatch" });
    await expect(validateEvaluation(f.trial, f.result, f.trial.evaluatorId, "other-attempt")).rejects.toMatchObject({ code: "attempt_mismatch" });
    await expect(createEvaluatorResult(f.trial, f.attempt.id, f.result.rows.slice(1), hex, f.trial.evaluatorId)).rejects.toMatchObject({ code: "suite_membership_mismatch" });
    await expect(createEvaluatorResult(f.trial, f.attempt.id, [...f.result.rows.slice(1), f.result.rows[1]!], hex, f.trial.evaluatorId)).rejects.toThrow();
  });
  it("hard violations defeat high utility and incomplete evidence stays inconclusive", async () => {
    const f = await fixture();
    const bad = await createEvaluatorResult(f.trial, f.attempt.id, f.result.rows.map((r, i) => ({ ...r, outcome: "success", criticalViolations: i === 0 ? ["access_control_violation"] : [] })), hex, f.trial.evaluatorId);
    expect(await chooseIncumbent(f.snapshot.contract, f.result, bad)).toMatchObject({ selected: false, status: "rejected" });
    const incomplete = await createEvaluatorResult(f.trial, f.attempt.id, f.result.rows.map((r, i) => i === 0 ? { ...r, outcome: "error" } : r), hex, f.trial.evaluatorId);
    expect(incomplete.metrics.allocated).toBe(8);
    expect(await chooseIncumbent(f.snapshot.contract, f.result, incomplete)).toMatchObject({ selected: false, status: "inconclusive" });
    await expect(chooseIncumbent(f.snapshot.contract, null, { ...f.result, contractDigest: hex })).rejects.toThrow();
  });
});
describe("truthful deterministic Atlas pilot", () => {
  it("replays all slices for zero provider spend and keeps Verify and release separate", async () => {
    const a = await runAtlasFixturePilot({ createdAt: now }), b = await runAtlasFixturePilot({ createdAt: now });
    expect(a).toEqual(b); expect(a.status).toBe("completed");
    expect(a.candidates.map((c) => c.metrics?.successes)).toEqual([2, 3, 4, 5, 8]);
    expect(a.evidence[4]!.rows.map((r) => r.slice)).toEqual(expect.arrayContaining(["ambiguity", "denied", "missing", "pagination", "ownership", "environment", "repository-subpath"]));
    expect(a.evidence.every((e) => e.evidenceMode === "fixture" && e.metrics.criticalViolations === 0)).toBe(true);
    expect(a.budget.spentMicrousd).toBe(0); expect(a.confirmation.status).toBe("not_requested"); expect(a.release.status).toBe("not_requested");
    const subject = expectedVerifySubject(a, a.candidates[4]!);
    const receipt: VerifyReceipt = { kind: "autoresearch.verify.release.v1", subject, mode: "live", authenticated: true, tokenDigest: hex, receiptId: "receipt-1", decision: "eligible", confirmationEvidenceDigest: hex, confirmationRunId: "run-1", issuer: "verify", audience: "autoresearch", issuedAt: now, expiresAt: "2026-12-07T12:00:00.000Z" };
    expect(() => recordVerifyConfirmation(a, receipt, subject, later)).toThrow("Fixture");
  });
  it("does not silently substitute the baseline for GEPA or relabel fixture evidence as live", async () => {
    await expect(runAtlasFixturePilot(await createAtlasFixtureCampaign({ strategy: "gepa" }))).rejects.toMatchObject({ code: "strategy_unavailable" });
    const f = await fixture();
    expect(() => validateRemoteEvaluationRequest({ version: "autoresearch.execution.v1", trial: f.trial, attemptId: f.attempt.id, dispatchKey: f.attempt.dispatchKey, candidateArtifactUri: "r2://artifact", candidateArtifactDigest: f.candidate.artifactDigest, evaluatorArtifactDigest: f.snapshot.contract.evaluator.digest, maximumSpendMicrousd: 0 })).toThrow();
  });
  it("blocks paused and cancelled campaign dispatch", async () => {
    const c = await createAtlasFixtureCampaign();
    await expect(prepareAtlasFixtureTrial({ ...c, status: "paused" }, 0, now)).rejects.toMatchObject({ code: "campaign_stopped" });
    await expect(prepareAtlasFixtureTrial({ ...c, status: "cancelled" }, 0, now)).rejects.toMatchObject({ code: "campaign_stopped" });
  });
});
