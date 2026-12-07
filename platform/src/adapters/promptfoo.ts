import { record } from "./encoding.ts";

export const PROMPTFOO_VERSION = "0.127.0";
export const PROMPTFOO_SOURCE = "1f5cf5df0c3820f6b33b5a4eb7e37939a66c5d37";

export interface PromptfooExpectedCase {
  readonly caseId: string;
  readonly testIdx: number;
  readonly promptIdx: number;
  readonly repeatIndex: number;
}

export interface PromptfooObservation {
  readonly caseId: string;
  readonly status: "passed" | "failed" | "error";
  readonly score: number;
  readonly latencyMs: number;
  /** Provider-reported cost is partial; only the platform ledger can settle total cost. */
  readonly reportedProviderCostMicros: number | null;
  readonly namedScores: Readonly<Record<string, number>>;
}

/** Parse the pinned CLI's OutputFile/EvaluateSummaryV3, including failures at exit 100. */
export function normalizePromptfooOutput(value: unknown, expected: readonly PromptfooExpectedCase[], exitCode: number): readonly PromptfooObservation[] {
  if (exitCode !== 0 && exitCode !== 100) throw new Error("Promptfoo did not complete a usable evaluation");
  if (!expected.length) throw new Error("Promptfoo requires an explicit nonempty coverage manifest");
  const root = record(value);
  const summary = record(root.results);
  if (summary.version !== 3 || !Array.isArray(summary.results)) throw new Error("Unsupported Promptfoo export schema; expected version 3");
  const stats = record(summary.stats);
  if (stats.cacheHits !== undefined && stats.cacheHits !== 0) throw new Error("Cached Promptfoo outputs cannot establish fresh evidence");
  const expectedMap = new Map<string, PromptfooExpectedCase>();
  const ids = new Set<string>();
  for (const row of expected) {
    if (![row.testIdx, row.promptIdx, row.repeatIndex].every((index) => Number.isSafeInteger(index) && index >= 0) || !row.caseId || ids.has(row.caseId)) throw new Error("Invalid or duplicate Promptfoo coverage identity");
    const key = `${row.testIdx}:${row.promptIdx}:${row.repeatIndex}`;
    if (expectedMap.has(key)) throw new Error("Duplicate Promptfoo coverage slot");
    expectedMap.set(key, row); ids.add(row.caseId);
  }
  const observations = new Map<string, PromptfooObservation>();
  for (const raw of summary.results) {
    const row = record(raw);
    if (![row.testIdx, row.promptIdx, row.repeatIndex ?? 0].every((index) => typeof index === "number" && Number.isSafeInteger(index) && index >= 0)) throw new Error("Promptfoo result has invalid indices");
    const key = `${row.testIdx}:${row.promptIdx}:${row.repeatIndex ?? 0}`;
    const expectedRow = expectedMap.get(key);
    if (!expectedRow || observations.has(key)) throw new Error("Promptfoo returned unexpected or duplicate coverage");
    const test = record(row.testCase);
    if (record(test.metadata).autoresearchCaseId !== expectedRow.caseId) throw new Error("Promptfoo case identity does not match the sealed suite");
    if (typeof row.success !== "boolean" || typeof row.score !== "number" || !Number.isFinite(row.score) || row.score < 0 || row.score > 1 || typeof row.latencyMs !== "number" || !Number.isFinite(row.latencyMs) || row.latencyMs < 0) throw new Error("Promptfoo returned invalid score or latency");
    // In 0.127.0, failed assertions ALSO populate `error` with their explanation.
    // The pinned ResultFailureReason enum distinguishes NONE=0, ASSERT=1, ERROR=2.
    if (![0, 1, 2].includes(row.failureReason as number) || (row.success && row.failureReason !== 0)) throw new Error("Promptfoo returned an invalid failure classification");
    const response = row.response === undefined ? {} : record(row.response);
    const grading = row.gradingResult == null ? {} : record(row.gradingResult);
    const gradingMetadata = grading.metadata == null ? {} : record(grading.metadata);
    if (response.cached === true || gradingMetadata.cachedResponse === true) throw new Error("Cached target or judge response cannot establish fresh evidence");
    const named = record(row.namedScores ?? {});
    if (Object.values(named).some((score) => typeof score !== "number" || !Number.isFinite(score))) throw new Error("Promptfoo named scores must be finite");
    const cost = row.incurredCost ?? row.cost;
    if (cost !== undefined && (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0 || cost > Number.MAX_SAFE_INTEGER / 1_000_000)) throw new Error("Promptfoo reported invalid cost");
    const executionError = row.failureReason === 2 || Boolean(response.error) || gradingMetadata.graderError === true || (row.failureReason === 0 && Boolean(row.error));
    if (executionError && row.success) throw new Error("Promptfoo cannot both error and pass a case");
    observations.set(key, {
      caseId: expectedRow.caseId, status: executionError ? "error" : row.success ? "passed" : "failed",
      score: row.score, latencyMs: row.latencyMs,
      reportedProviderCostMicros: typeof cost === "number" ? Math.ceil(cost * 1_000_000) : null,
      namedScores: named as Record<string, number>,
    });
  }
  if (observations.size !== expectedMap.size) throw new Error("Promptfoo evaluation is incomplete");
  const statuses = [...observations.values()];
  for (const [field, status] of [["successes", "passed"], ["failures", "failed"], ["errors", "error"]] as const) {
    if (stats[field] !== statuses.filter((row) => row.status === status).length) throw new Error("Promptfoo summary contradicts its case evidence");
  }
  return expected.map((row) => observations.get(`${row.testIdx}:${row.promptIdx}:${row.repeatIndex}`)!);
}
