import { immutable } from "../domain/canonical.js";
import { assertDigest, canonicalJson, record, sha256, type Sha256 } from "./encoding.ts";
import { verifyEvaluatorReceipt, type EvaluatorSubject, type ReceiptTrust } from "./verify.ts";

export interface ImmutableArtifact {
  readonly uri: string;
  readonly digest: Sha256;
}

export interface RemoteCandidateJob {
  readonly campaignId: string;
  readonly trialId: string;
  readonly attemptId: string;
  readonly candidateDigest: Sha256;
  readonly contractDigest: Sha256;
  readonly environmentDigest: Sha256;
  readonly candidateArtifact: ImmutableArtifact;
  /** Contains approved search inputs only, never scorer code, labels, or confirmation data. */
  readonly searchInputs: ImmutableArtifact;
  readonly reservationId: string;
  readonly maxCostMicros: number;
  readonly maxDurationSeconds: number;
}

export interface RemoteJobHandle {
  readonly jobId: string;
  readonly attemptId: string;
  readonly requestDigest: Sha256;
}

export type RemoteCost =
  | { readonly status: "uncertain" }
  | { readonly status: "settled"; readonly actualMicros: number; readonly billingReceiptId: string };

export interface RemoteJobObservation {
  readonly handle: RemoteJobHandle;
  readonly state: "running" | "completed" | "failed" | "cancelled" | "unknown";
  readonly output?: ImmutableArtifact;
  readonly cost: RemoteCost;
}

export interface RemoteComputeOptions {
  /** All URLs are explicit operator-installed endpoints. No default service/API is presumed. */
  readonly endpoints: { readonly dispatch: string; readonly status: string; readonly cancel: string; readonly evaluate: string };
  readonly allowedOrigins: readonly string[];
  readonly computeToken: string;
  readonly evaluatorToken: string;
  readonly evaluatorTrust: ReceiptTrust;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}

export class RemoteTransportError extends Error {
  readonly costStatus = "uncertain" as const;
  readonly retry = "reconcile_before_retry" as const;
  constructor(message: string) { super(message); this.name = "RemoteTransportError"; }
}

const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
function requireId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !identifier.test(value)) throw new Error("Invalid remote operation identity");
}
function artifact(value: unknown): ImmutableArtifact {
  const object = record(value);
  assertDigest(object.digest);
  if (typeof object.uri !== "string") throw new Error("Invalid artifact URI");
  const url = new URL(object.uri);
  if (!["https:", "r2:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("Artifact URI must not contain credentials or mutable query parameters");
  return { uri: object.uri, digest: object.digest };
}

/** Client for a separately deployed isolation service and independently credentialed evaluator. */
export class RemoteComputeAdapter {
  private readonly options: RemoteComputeOptions;
  private readonly request: typeof fetch;
  private readonly timeoutMs: number;
  constructor(options: RemoteComputeOptions) {
    if (!options.computeToken || !options.evaluatorToken || options.computeToken === options.evaluatorToken) throw new Error("Compute and evaluator need separate scoped credentials");
    for (const endpoint of Object.values(options.endpoints)) {
      const url = new URL(endpoint);
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !options.allowedOrigins.includes(url.origin)) throw new Error("Remote endpoint is not an installed HTTPS origin");
    }
    if (options.endpoints.evaluate === options.endpoints.dispatch) throw new Error("Evaluator and candidate execution endpoints must be distinct");
    this.options = { ...options, endpoints: { ...options.endpoints }, allowedOrigins: [...options.allowedOrigins] };
    this.timeoutMs = options.timeoutMs ?? 15_000;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 60_000) throw new Error("Invalid remote transport timeout");
    this.request = options.fetch ?? fetch;
  }

  private async post(operation: keyof RemoteComputeOptions["endpoints"], payload: unknown): Promise<Record<string, unknown>> {
    const body = canonicalJson(payload);
    const requestId = await sha256(payload);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.request(this.options.endpoints[operation], {
        method: "POST", redirect: "error", signal: controller.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${operation === "evaluate" ? this.options.evaluatorToken : this.options.computeToken}`, "Idempotency-Key": requestId }, body,
      });
      if (!response.ok || !response.body) throw new RemoteTransportError(`Remote ${operation} did not return an acknowledged result`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let text = "", size = 0;
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        size += item.value.byteLength;
        if (size > 2_000_000) { await reader.cancel(); throw new RemoteTransportError("Remote evidence response exceeded its limit"); }
        text += decoder.decode(item.value, { stream: true });
      }
      text += decoder.decode();
      return record(JSON.parse(text));
    } catch (error) {
      if (error instanceof RemoteTransportError) throw error;
      throw new RemoteTransportError(`Remote ${operation} outcome is unknown; keep the reservation until reconciliation`);
    } finally { clearTimeout(timer); }
  }

  async dispatch(job: RemoteCandidateJob): Promise<RemoteJobHandle> {
    job = immutable(job);
    for (const value of [job.campaignId, job.trialId, job.attemptId, job.reservationId]) requireId(value);
    for (const value of [job.candidateDigest, job.contractDigest, job.environmentDigest]) assertDigest(value);
    if (!Number.isSafeInteger(job.maxCostMicros) || job.maxCostMicros < 0 || !Number.isSafeInteger(job.maxDurationSeconds) || job.maxDurationSeconds < 1 || job.maxDurationSeconds > 86_400) throw new Error("Candidate compute requires bounded cost and duration");
    // Narrow projection makes accidental evaluator keys/labels on the supplied object ineligible for transmission.
    const payload = immutable({
      protocol: "autoresearch.compute.v1", operation: "dispatch",
      campaignId: job.campaignId, trialId: job.trialId, attemptId: job.attemptId,
      candidateDigest: job.candidateDigest, contractDigest: job.contractDigest, environmentDigest: job.environmentDigest,
      candidateArtifact: artifact(job.candidateArtifact), searchInputs: artifact(job.searchInputs),
      reservationId: job.reservationId, maxCostMicros: job.maxCostMicros, maxDurationSeconds: job.maxDurationSeconds,
    });
    const requestDigest = await sha256(payload);
    const response = await this.post("dispatch", payload);
    if (response.protocol !== "autoresearch.compute.v1" || response.state !== "accepted" || response.attemptId !== job.attemptId || response.requestDigest !== requestDigest) throw new RemoteTransportError("Compute dispatch receipt does not match the exact request");
    requireId(response.jobId);
    return immutable({ jobId: response.jobId, attemptId: job.attemptId, requestDigest });
  }

  async observe(handle: RemoteJobHandle): Promise<RemoteJobObservation> {
    requireId(handle.jobId); requireId(handle.attemptId); assertDigest(handle.requestDigest);
    handle = immutable(handle);
    const response = await this.post("status", { protocol: "autoresearch.compute.v1", operation: "status", ...handle });
    if (response.protocol !== "autoresearch.compute.v1" || response.jobId !== handle.jobId || response.attemptId !== handle.attemptId || response.requestDigest !== handle.requestDigest || !["running", "completed", "failed", "cancelled", "unknown"].includes(String(response.state))) throw new RemoteTransportError("Compute observation identity is inconsistent");
    let cost: RemoteCost = { status: "uncertain" };
    if (response.cost !== undefined) {
      const billed = record(response.cost);
      if (billed.status === "settled") {
        if (typeof billed.actualMicros !== "number" || !Number.isSafeInteger(billed.actualMicros) || billed.actualMicros < 0) throw new RemoteTransportError("Compute billing receipt is invalid");
        requireId(billed.billingReceiptId);
        cost = { status: "settled", actualMicros: billed.actualMicros, billingReceiptId: billed.billingReceiptId };
      } else if (billed.status !== "uncertain") throw new RemoteTransportError("Compute billing state is unsupported");
    }
    const state = response.state as RemoteJobObservation["state"];
    const output = state === "completed" ? artifact(response.output) : undefined;
    return immutable({ handle, state, ...(output ? { output } : {}), cost });
  }

  async requestCancellation(handle: RemoteJobHandle): Promise<{ readonly state: "cancellation_requested"; readonly costStatus: "uncertain" }> {
    handle = immutable(handle);
    requireId(handle.jobId); requireId(handle.attemptId); assertDigest(handle.requestDigest);
    const response = await this.post("cancel", { protocol: "autoresearch.compute.v1", operation: "cancel", ...handle });
    if (response.protocol !== "autoresearch.compute.v1" || response.jobId !== handle.jobId || response.attemptId !== handle.attemptId || response.requestDigest !== handle.requestDigest || response.state !== "cancellation_requested") throw new RemoteTransportError("Compute cancellation acknowledgement is invalid");
    // An acknowledgement is not proof of termination or a settled bill. Observe/reconcile next.
    return { state: "cancellation_requested", costStatus: "uncertain" };
  }

  async evaluate<T>(output: ImmutableArtifact, expected: EvaluatorSubject) {
    expected = immutable(expected);
    const response = await this.post("evaluate", { protocol: "autoresearch.evaluator.v1", operation: "evaluate", subject: expected, output: artifact(output) });
    if (response.protocol !== "autoresearch.evaluator.v1" || typeof response.receipt !== "string") throw new RemoteTransportError("Independent evaluator returned no signed receipt");
    return verifyEvaluatorReceipt(response.receipt, response.result as T, expected, this.options.evaluatorTrust);
  }
}
