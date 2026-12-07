import { describe, expect, it } from "vitest";
import { RemoteComputeAdapter, type RemoteCandidateJob, type RemoteComputeOptions } from "../src/adapters/remote-compute.ts";
import { sha256, type Sha256 } from "../src/adapters/encoding.ts";

const d = (character: string): Sha256 => `sha256:${character.repeat(64)}`;
const endpoints = { dispatch: "https://compute.example/dispatch", status: "https://compute.example/status", cancel: "https://compute.example/cancel", evaluate: "https://evaluator.example/evaluate" };
const options: RemoteComputeOptions = {
  endpoints, allowedOrigins: ["https://compute.example", "https://evaluator.example"],
  computeToken: "candidate-scoped", evaluatorToken: "evaluator-only", evaluatorTrust: { audience: "autoresearch", keys: {} },
};
const job: RemoteCandidateJob = {
  campaignId: "atlas", trialId: "trial-1", attemptId: "attempt-1", candidateDigest: d("a"), contractDigest: d("b"), environmentDigest: d("c"),
  candidateArtifact: { uri: "r2://candidates/candidate-1", digest: d("d") }, searchInputs: { uri: "r2://inputs/development", digest: d("e") },
  reservationId: "reservation-1", maxCostMicros: 100, maxDurationSeconds: 60,
};

describe("Remote isolation transport", () => {
  it("dispatches only candidate-safe data with stable idempotency and separate credentials", async () => {
    const requests: { body: Record<string, unknown>; headers: Headers; redirect?: RequestRedirect }[] = [];
    const request = (async (_url, init) => {
      const body = JSON.parse(init!.body as string);
      requests.push({ body, headers: new Headers(init!.headers), redirect: init!.redirect });
      return Response.json({ protocol: "autoresearch.compute.v1", state: "accepted", jobId: "job-1", attemptId: body.attemptId, requestDigest: await sha256(body) });
    }) as typeof fetch;
    const adapter = new RemoteComputeAdapter({ ...options, fetch: request });
    const extended = { ...job, evaluatorToken: "SHOULD_NOT_LEAK", labels: ["SHOULD_NOT_LEAK"] };
    const first = await adapter.dispatch(extended);
    expect(await adapter.dispatch(extended)).toEqual(first);
    expect(requests[0].headers.get("Idempotency-Key")).toBe(requests[1].headers.get("Idempotency-Key"));
    expect(requests[0].headers.get("Authorization")).toBe("Bearer candidate-scoped");
    expect(requests[0].redirect).toBe("error");
    expect(JSON.stringify(requests.map((value) => value.body))).not.toContain("SHOULD_NOT_LEAK");
  });

  it("keeps cost uncertain after network failure, cancellation acknowledgment, or missing billing", async () => {
    const handle = { jobId: "job-1", attemptId: "attempt-1", requestDigest: d("0") };
    const unavailable = new RemoteComputeAdapter({ ...options, fetch: (async () => { throw Error("connection reset"); }) as typeof fetch });
    await expect(unavailable.dispatch(job)).rejects.toMatchObject({ costStatus: "uncertain", retry: "reconcile_before_retry" });
    const adapter = new RemoteComputeAdapter({ ...options, fetch: (async (url) => Response.json({ protocol: "autoresearch.compute.v1", ...handle, state: String(url).endsWith("cancel") ? "cancellation_requested" : "running" })) as typeof fetch });
    expect(await adapter.requestCancellation(handle)).toEqual({ state: "cancellation_requested", costStatus: "uncertain" });
    expect((await adapter.observe(handle)).cost).toEqual({ status: "uncertain" });
  });

  it("rejects uninstalled origins, reused credentials, identity mismatch, and unsigned evaluator scores", async () => {
    expect(() => new RemoteComputeAdapter({ ...options, endpoints: { ...endpoints, dispatch: "https://attacker.example/receive" } })).toThrow("installed");
    expect(() => new RemoteComputeAdapter({ ...options, evaluatorToken: options.computeToken })).toThrow("separate");
    const adapter = new RemoteComputeAdapter({ ...options, fetch: (async () => Response.json({ protocol: "autoresearch.compute.v1", state: "accepted", jobId: "job-1", attemptId: "other", requestDigest: d("0") })) as typeof fetch });
    await expect(adapter.dispatch(job)).rejects.toThrow("exact request");
    const evaluator = new RemoteComputeAdapter({ ...options, fetch: (async (_url, init) => {
      expect(new Headers(init!.headers).get("Authorization")).toBe("Bearer evaluator-only");
      return Response.json({ protocol: "autoresearch.evaluator.v1", result: { score: 1 } });
    }) as typeof fetch });
    await expect(evaluator.evaluate(job.candidateArtifact, { campaignId: "atlas", trialId: "trial-1", attemptId: "attempt-1", candidateDigest: d("a"), contractDigest: d("b"), suiteDigest: d("f"), environmentDigest: d("c"), evaluatorId: "atlas-v1" })).rejects.toThrow("signed");
  });
});
