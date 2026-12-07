import { assertDigest, canonicalJson, exactHttpsOrigin, record, sha256, type Sha256 } from "./encoding.ts";
import { immutable } from "../domain/canonical.js";

/** Checked against braintrustdata/braintrust-openapi@6edf845c7b0800f75176278f00ed019c8045e6bf. */
export const BRAINTRUST_API_SOURCE = "6edf845c7b0800f75176278f00ed019c8045e6bf";

export interface BraintrustCaseProjection {
  readonly caseId: string;
  readonly status: "passed" | "failed" | "error";
  readonly scores: Readonly<Record<string, number>>;
  readonly latencyMs: number;
  readonly costUsd: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

/** Deliberately contains no prompts, outputs, answers, free-form metadata, or confirmation cases. */
export interface BraintrustExport {
  readonly campaignId: string;
  readonly trialId: string;
  readonly attemptId: string;
  readonly split: "development" | "selection";
  readonly mode: "fixture" | "live";
  readonly candidateDigest: Sha256;
  readonly contractDigest: Sha256;
  readonly suiteDigest: Sha256;
  readonly environmentDigest: Sha256;
  readonly evidenceDigest: Sha256;
  readonly sourceCommit: string;
  /** null means this is explicitly a baseline, never an inferred latest experiment. */
  readonly baselineExperimentId: string | null;
  readonly dataset?: { readonly id: string; readonly version: string };
  readonly cases: readonly BraintrustCaseProjection[];
}

export interface BraintrustOptions {
  readonly projectId: string;
  readonly apiKey: string;
  readonly apiOrigin?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}

export interface BraintrustExportReceipt {
  readonly provider: "braintrust";
  readonly experimentId: string;
  readonly experimentName: string;
  readonly exportDigest: Sha256;
  readonly rowIds: readonly string[];
}

export class BraintrustError extends Error {
  readonly status: number | undefined;
  readonly outcome: "rejected" | "unknown";
  constructor(message: string, outcome: "rejected" | "unknown", status?: number) {
    super(message); this.name = "BraintrustError"; this.status = status; this.outcome = outcome;
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
function finiteNonnegative(value: unknown, label: string): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error(`Invalid ${label}`);
}

export class BraintrustExporter {
  private readonly origin: string;
  private readonly timeoutMs: number;
  private readonly request: typeof fetch;
  private readonly options: BraintrustOptions;
  constructor(options: BraintrustOptions) {
    if (!uuid.test(options.projectId) || !options.apiKey?.trim()) throw new Error("Braintrust project and API key are required");
    this.options = options;
    this.origin = exactHttpsOrigin(options.apiOrigin ?? "https://api.braintrust.dev");
    this.timeoutMs = options.timeoutMs ?? 15_000;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 60_000) throw new Error("Invalid Braintrust timeout");
    this.request = options.fetch ?? fetch;
  }

  private async post(path: string, body: unknown): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.request(`${this.origin}${path}`, {
        method: "POST", redirect: "error", signal: controller.signal,
        headers: { Authorization: `Bearer ${this.options.apiKey}`, "Content-Type": "application/json" },
        body: canonicalJson(body),
      });
      if (!response.ok) {
        // Never echo an error body: provider responses can contain input or credentials.
        throw new BraintrustError(`Braintrust returned HTTP ${response.status}`, response.status >= 500 ? "unknown" : "rejected", response.status);
      }
      if (!response.body) throw new BraintrustError("Braintrust returned no response body", "unknown");
      const reader = response.body.getReader();
      let size = 0;
      const chunks: Uint8Array[] = [];
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 2_000_000) { await reader.cancel(); throw new BraintrustError("Braintrust response exceeded the limit", "unknown"); }
        chunks.push(chunk.value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      return record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    } catch (error) {
      if (error instanceof BraintrustError) throw error;
      throw new BraintrustError("Braintrust response was unavailable or invalid; reconcile or retry the identical export", "unknown");
    } finally { clearTimeout(timer); }
  }

  async export(input: BraintrustExport): Promise<BraintrustExportReceipt> {
    input = immutable(input);
    if (input.split !== "development" && input.split !== "selection") throw new Error("Confirmation evidence cannot be exported to the search project");
    if (input.mode !== "live" && input.mode !== "fixture") throw new Error("Invalid execution mode");
    for (const value of [input.campaignId, input.trialId, input.attemptId]) if (!id.test(value)) throw new Error("Invalid export identity");
    for (const value of [input.candidateDigest, input.contractDigest, input.suiteDigest, input.environmentDigest, input.evidenceDigest]) assertDigest(value);
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.sourceCommit)) throw new Error("A pinned source commit is required");
    if (input.baselineExperimentId !== null && !uuid.test(input.baselineExperimentId)) throw new Error("An explicit baseline experiment or null is required");
    if (input.dataset && (!uuid.test(input.dataset.id) || !input.dataset.version.trim())) throw new Error("Braintrust dataset id and pinned version are required together");
    if (!Array.isArray(input.cases) || input.cases.length === 0 || input.cases.length > 10_000) throw new Error("Export must contain 1–10000 search cases");
    const caseIds = new Set<string>();
    for (const row of input.cases) {
      if (!id.test(row.caseId) || caseIds.has(row.caseId)) throw new Error("Case identities must be unique");
      caseIds.add(row.caseId);
      if (!["passed", "failed", "error"].includes(row.status)) throw new Error("Invalid case status");
      const scores = Object.entries(record(row.scores));
      if (!scores.length || scores.some(([key, score]) => !id.test(key) || typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1)) throw new Error("Braintrust scores must be finite values between zero and one");
      finiteNonnegative(row.latencyMs, "latency"); finiteNonnegative(row.costUsd, "cost");
      for (const value of [row.inputTokens, row.outputTokens]) if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new Error("Invalid token usage");
    }
    // Hash only the deliberately narrow projection, not arbitrary extra fields on a caller's object.
    const projection = {
      campaignId: input.campaignId, trialId: input.trialId, attemptId: input.attemptId,
      split: input.split, mode: input.mode, candidateDigest: input.candidateDigest,
      contractDigest: input.contractDigest, suiteDigest: input.suiteDigest,
      environmentDigest: input.environmentDigest, evidenceDigest: input.evidenceDigest,
      sourceCommit: input.sourceCommit, baselineExperimentId: input.baselineExperimentId,
      dataset: input.dataset ? { id: input.dataset.id, version: input.dataset.version } : null,
      cases: input.cases.map((row) => ({ caseId: row.caseId, status: row.status, scores: row.scores, latencyMs: row.latencyMs, costUsd: row.costUsd, inputTokens: row.inputTokens ?? null, outputTokens: row.outputTokens ?? null })),
    };
    const exportDigest = await sha256(projection);
    const experimentName = `autoresearch-${input.trialId}-${input.attemptId}-${exportDigest.slice(7)}`;
    const metadata = {
      autoresearch_protocol: "autoresearch.braintrust.v1", export_digest: exportDigest,
      campaign_id: input.campaignId, trial_id: input.trialId, attempt_id: input.attemptId,
      mode: input.mode, split: input.split, candidate_digest: input.candidateDigest,
      contract_digest: input.contractDigest, suite_digest: input.suiteDigest,
      environment_digest: input.environmentDigest, evidence_digest: input.evidenceDigest,
    };
    const created = await this.post("/v1/experiment", {
      project_id: this.options.projectId, name: experimentName, ensure_new: false, public: false,
      base_exp_id: input.baselineExperimentId, repo_info: { commit: input.sourceCommit, dirty: false }, metadata,
      ...(input.dataset ? { dataset_id: input.dataset.id, dataset_version: input.dataset.version } : {}),
    });
    // A name collision returns the EXISTING experiment unmodified. Prove it is our export before writing.
    const returnedMetadata = created.metadata && typeof created.metadata === "object" && !Array.isArray(created.metadata) ? record(created.metadata) : {};
    const returnedRepo = created.repo_info && typeof created.repo_info === "object" && !Array.isArray(created.repo_info) ? record(created.repo_info) : {};
    if (typeof created.id !== "string" || !uuid.test(created.id) || created.name !== experimentName || created.project_id !== this.options.projectId || created.public !== false || returnedMetadata.export_digest !== exportDigest || (created.base_exp_id ?? null) !== input.baselineExperimentId || (created.commit ?? returnedRepo.commit) !== input.sourceCommit || (created.dataset_id ?? null) !== (input.dataset?.id ?? null) || (created.dataset_version ?? null) !== (input.dataset?.version ?? null)) {
      throw new BraintrustError("Braintrust experiment identity did not match the requested export", "unknown");
    }
    const rowIds: string[] = [];
    for (let offset = 0; offset < input.cases.length; offset += 100) {
      const events = input.cases.slice(offset, offset + 100).map((row) => ({
        id: `${input.trialId}:${input.attemptId}:${row.caseId}`, _is_merge: false,
        input: { case_id: row.caseId }, output: { status: row.status }, scores: row.scores,
        metadata, metrics: { latency_ms: row.latencyMs, cost: row.costUsd, ...(row.inputTokens !== undefined ? { prompt_tokens: row.inputTokens } : {}), ...(row.outputTokens !== undefined ? { completion_tokens: row.outputTokens } : {}) },
        ...(row.status === "error" ? { error: "Evaluation execution error; consult protected canonical evidence" } : {}),
      }));
      const inserted = await this.post(`/v1/experiment/${created.id}/insert`, { events });
      if (!Array.isArray(inserted.row_ids) || canonicalJson(inserted.row_ids) !== canonicalJson(events.map((event) => event.id))) throw new BraintrustError("Braintrust did not acknowledge all inserted event identities", "unknown");
      rowIds.push(...inserted.row_ids as string[]);
    }
    return { provider: "braintrust", experimentId: created.id, experimentName, exportDigest, rowIds };
  }
}
