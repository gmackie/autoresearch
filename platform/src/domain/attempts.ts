import { canonicalJson, immutable, invariant, validTimestamp } from "./canonical.js";
import type { ExecutionAttempt, TrialManifest } from "./types.js";

export function createAttempt(trial: TrialManifest, previous: readonly ExecutionAttempt[], id: string, createdAt: string): ExecutionAttempt {
  validTimestamp(createdAt);
  invariant(id.length > 0 && !previous.some((attempt) => attempt.id === id), "attempt_identity", "Retry requires a fresh attempt identity");
  const siblings = previous.filter((attempt) => attempt.trialId === trial.id);
  invariant(siblings.length < trial.attemptPolicy.maxAttempts, "retry_limit", "Frozen attempt limit exhausted");
  invariant(siblings.every((attempt) => attempt.state === "terminal"), "attempt_in_flight", "An unresolved active execution blocks a retry");
  invariant(!siblings.some((attempt) => attempt.terminal?.disposition === "completed" || attempt.terminal?.disposition === "target_failed"), "terminal_trial", "Completed target outcomes cannot be retried until they pass");
  return immutable({ id, trialId: trial.id, ordinal: siblings.length + 1, dispatchKey: `${trial.digest}/${id}`, state: "reserved", executorId: null, createdAt, dispatchedAt: null, terminal: null });
}
export function dispatchAttempt(attempt: ExecutionAttempt, executorId: string, at: string): ExecutionAttempt {
  validTimestamp(at); invariant(executorId.length > 0, "invalid_executor", "Executor identity is required");
  if (attempt.state !== "reserved") { invariant(attempt.executorId === executorId && attempt.dispatchedAt === at, "idempotency_conflict", "Dispatch key cannot identify another execution"); return attempt; }
  return immutable({ ...attempt, state: "dispatched", executorId, dispatchedAt: at });
}
export function markAttemptRunning(attempt: ExecutionAttempt): ExecutionAttempt {
  if (attempt.state === "running") return attempt;
  invariant(attempt.state === "dispatched", "invalid_transition", "Only dispatched work can start");
  return immutable({ ...attempt, state: "running" });
}
export function completeAttempt(attempt: ExecutionAttempt, terminal: NonNullable<ExecutionAttempt["terminal"]>): ExecutionAttempt {
  validTimestamp(terminal.at);
  invariant(new Set(terminal.providerResponseIds).size === terminal.providerResponseIds.length, "duplicate_provider_response", "Provider response identities must be unique");
  if (attempt.state === "terminal") { invariant(canonicalJson(attempt.terminal) === canonicalJson(terminal), "idempotency_conflict", "Terminal evidence cannot be overwritten"); return attempt; }
  invariant(attempt.state !== "reserved" || terminal.disposition === "cancelled", "invalid_transition", "Only cancellation may complete undispatched work");
  invariant(terminal.disposition !== "completed" || terminal.evidenceDigest !== null, "missing_evidence", "A completed attempt requires durable evaluator evidence");
  return immutable({ ...attempt, state: "terminal", terminal });
}
