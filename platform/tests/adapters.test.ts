import { describe, expect, it } from "vitest";
import { BraintrustExporter, BraintrustError, type BraintrustExport } from "../src/adapters/braintrust.ts";
import { base64Url, canonicalJson, sha256, type Sha256 } from "../src/adapters/encoding.ts";
import { EVALUATOR_RESULT_KIND, RECEIPT_JWS_TYPE, VERIFY_RELEASE_KIND, verifyEvaluatorReceipt, verifyReleaseReceipt, type ReceiptTrust, type VerifyReleaseReceipt, type VerifySubject } from "../src/adapters/verify.ts";
import { prepareBranchlineHandoff } from "../src/adapters/branchline.ts";
import { authenticateNathanMcp } from "../src/adapters/nathan.ts";
import { normalizePromptfooOutput } from "../src/adapters/promptfoo.ts";

const d = (character: string): Sha256 => `sha256:${character.repeat(64)}`;
const projectId = "12345678-1234-1234-1234-123456789012";
const experimentId = "12345678-1234-1234-1234-123456789013";
const now = Date.parse("2026-12-06T15:00:00.000Z");

function projection(): BraintrustExport {
  return {
    campaignId: "atlas", trialId: "trial-1", attemptId: "attempt-1", split: "selection", mode: "fixture",
    candidateDigest: d("a"), contractDigest: d("b"), suiteDigest: d("c"), environmentDigest: d("d"), evidenceDigest: d("e"),
    sourceCommit: "a".repeat(40), baselineExperimentId: null,
    cases: [{ caseId: "case-1", status: "passed", scores: { correct: 1 }, latencyMs: 4, costUsd: 0 }],
  };
}

function fakeBraintrust(mutate?: (value: Record<string, unknown>, phase: "create" | "insert") => Record<string, unknown>) {
  const requests: { url: string; body: Record<string, unknown>; init: RequestInit }[] = [];
  const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(init!.body as string) as Record<string, unknown>;
    requests.push({ url: String(url), body, init: init! });
    const create = String(url).endsWith("/v1/experiment");
    const response = create ? { ...body, id: experimentId } : { row_ids: (body.events as { id: string }[]).map((row) => row.id) };
    return Response.json(mutate ? mutate(response, create ? "create" : "insert") : response);
  };
  return { requests, fetcher: fetcher as typeof fetch };
}

describe("Braintrust real REST adapter", () => {
  it("uses explicit baselines and stable export identities while excluding labels and arbitrary content", async () => {
    const mock = fakeBraintrust();
    const exporter = new BraintrustExporter({ projectId, apiKey: "secret", fetch: mock.fetcher });
    const input = { ...projection(), expected: "HIDDEN_LABEL", cases: [{ ...projection().cases[0], expected: "HIDDEN_LABEL" }] };
    const first = await exporter.export(input);
    const retry = await exporter.export(input);
    expect(first).toEqual(retry);
    expect(mock.requests.map((row) => row.url)).toEqual([
      "https://api.braintrust.dev/v1/experiment", `https://api.braintrust.dev/v1/experiment/${experimentId}/insert`,
      "https://api.braintrust.dev/v1/experiment", `https://api.braintrust.dev/v1/experiment/${experimentId}/insert`,
    ]);
    expect(mock.requests[0].body.base_exp_id).toBeNull();
    expect(mock.requests[0].body.ensure_new).toBe(false);
    expect(mock.requests[0].body.public).toBe(false);
    expect(mock.requests[0].init.redirect).toBe("error");
    expect(JSON.stringify(mock.requests.map((row) => row.body))).not.toContain("HIDDEN_LABEL");
    expect((mock.requests[1].body.events as Record<string, unknown>[])[0]._is_merge).toBe(false);
  });

  it("rejects confirmation data before network access", async () => {
    const mock = fakeBraintrust();
    const exporter = new BraintrustExporter({ projectId, apiKey: "secret", fetch: mock.fetcher });
    await expect(exporter.export({ ...projection(), split: "confirmation" } as unknown as BraintrustExport)).rejects.toThrow("Confirmation");
    expect(mock.requests).toHaveLength(0);
  });

  it("does not append evidence into an existing public or mismatched experiment", async () => {
    for (const change of [{ public: true }, { repo_info: { commit: "b".repeat(40) } }, { dataset_id: experimentId }, { metadata: null }]) {
      const mock = fakeBraintrust((value, phase) => phase === "create" ? { ...value, ...change } : value);
      const exporter = new BraintrustExporter({ projectId, apiKey: "secret", fetch: mock.fetcher });
      await expect(exporter.export(projection())).rejects.toMatchObject({ outcome: "unknown" });
      expect(mock.requests).toHaveLength(1);
    }
  });

  it("treats partial acknowledgement and server errors as uncertain", async () => {
    const mock = fakeBraintrust((value, phase) => phase === "insert" ? { row_ids: [] } : value);
    await expect(new BraintrustExporter({ projectId, apiKey: "secret", fetch: mock.fetcher }).export(projection())).rejects.toMatchObject({ outcome: "unknown" });
    const failed = new BraintrustExporter({ projectId, apiKey: "secret", fetch: (async () => new Response("secret", { status: 503 })) as typeof fetch });
    try { await failed.export(projection()); throw Error("must reject"); }
    catch (error) { expect(error).toBeInstanceOf(BraintrustError); expect(String(error)).not.toContain("secret"); expect(error).toMatchObject({ outcome: "unknown", status: 503 }); }
  });

  it("holds an immutable input snapshot across asynchronous requests", async () => {
    const input = structuredClone(projection());
    const mock = fakeBraintrust();
    const fetcher = (async (url, init) => {
      (input.cases[0].scores as Record<string, number>).correct = 0;
      return mock.fetcher(url, init);
    }) as typeof fetch;
    await new BraintrustExporter({ projectId, apiKey: "secret", fetch: fetcher }).export(input);
    const events = mock.requests[1].body.events as { scores: Record<string, number> }[];
    expect(events[0].scores.correct).toBe(1);
  });
});

const subject: VerifySubject = { campaignId: "atlas", candidateDigest: d("a"), artifactDigest: d("f"), contractDigest: d("b"), suiteDigest: d("c"), environmentDigest: d("d") };

async function signer() {
  const key = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]) as CryptoKeyPair;
  const publicJwk = await crypto.subtle.exportKey("jwk", key.publicKey);
  const trust: ReceiptTrust = { audience: "autoresearch", keys: { "verify-key-1": { issuer: "verify", publicJwk } }, now: () => now };
  const sign = async (payload: unknown, header: unknown = { alg: "EdDSA", typ: RECEIPT_JWS_TYPE, kid: "verify-key-1" }) => {
    const encoded = [header, payload].map((value) => base64Url(new TextEncoder().encode(canonicalJson(value)))).join(".");
    return `${encoded}.${base64Url(new Uint8Array(await crypto.subtle.sign("Ed25519", key.privateKey, new TextEncoder().encode(encoded))))}`;
  };
  return { trust, sign };
}

function receipt(): VerifyReleaseReceipt {
  return {
    kind: VERIFY_RELEASE_KIND, subject, mode: "live", decision: "eligible",
    confirmationEvidenceDigest: d("e"), confirmationRunId: "confirmation-1",
    issuer: "verify", audience: "autoresearch", receiptId: "receipt-1",
    issuedAt: new Date(now - 1_000).toISOString(), expiresAt: new Date(now + 60_000).toISOString(),
  };
}

describe("Independent signed evidence and release binding", () => {
  it("authenticates exact candidate and artifact identity without exposing a signing API", async () => {
    const { sign, trust } = await signer();
    const token = await sign(receipt());
    const verified = await verifyReleaseReceipt(token, subject, trust);
    expect(verified.authenticated).toBe(true);
    expect(verified.tokenDigest).toBe(await sha256(token));
    expect(Object.isFrozen(verified.subject)).toBe(true);
    await expect(verifyReleaseReceipt(token, { ...subject, artifactDigest: d("0") }, trust)).rejects.toMatchObject({ code: "identity_mismatch" });
  });

  it("rejects unsigned, tampered, wrong-audience, untrusted, expired and fixture receipts", async () => {
    const { sign, trust } = await signer();
    for (const change of [
      { audience: "different-app" }, { issuer: "candidate" }, { mode: "fixture" },
      { expiresAt: new Date(now - 1).toISOString() }, { issuedAt: new Date(now + 60_000).toISOString() },
    ]) await expect(verifyReleaseReceipt(await sign({ ...receipt(), ...change }), subject, trust)).rejects.toThrow();
    await expect(verifyReleaseReceipt(await sign(receipt(), { alg: "none", typ: RECEIPT_JWS_TYPE, kid: "verify-key-1" }), subject, trust)).rejects.toThrow();
    const token = await sign(receipt());
    const parts = token.split(".");
    parts[1] = base64Url(new TextEncoder().encode(canonicalJson({ ...receipt(), decision: "held" })));
    await expect(verifyReleaseReceipt(parts.join("."), subject, trust)).rejects.toThrow("signature");
    await expect(verifyReleaseReceipt(token, subject, { ...trust, keys: {} })).rejects.toMatchObject({ code: "untrusted_signer" });
  });

  it("only prepares a handoff for the exact frozen artifact when Verify says eligible", async () => {
    const { sign, trust } = await signer();
    const input = {
      expected: subject, artifact: { uri: `r2://artifacts/${subject.artifactDigest}`, digest: subject.artifactDigest, sourceRepository: "gmackie/atlas", sourceCommit: "a".repeat(40), buildId: "build-1" },
      targetId: "atlas-staging", environmentDigest: subject.environmentDigest, verifyReceipt: await sign(receipt()),
    };
    const handoff = await prepareBranchlineHandoff(input, trust);
    expect(handoff.binding.verifyReceiptId).toBe("receipt-1");
    expect(handoff.bindingDigest).toBe(await sha256(handoff.binding));
    await expect(prepareBranchlineHandoff({ ...input, verifyReceipt: await sign({ ...receipt(), decision: "held" }) }, trust)).rejects.toMatchObject({ code: "held" });
    await expect(prepareBranchlineHandoff({ ...input, artifact: { ...input.artifact, digest: d("0") } }, trust)).rejects.toMatchObject({ code: "identity_mismatch" });
  });

  it("authenticates complete independent evaluator results including mode and attempt identity", async () => {
    const { sign, trust } = await signer();
    const evaluationSubject = { campaignId: "atlas", candidateDigest: d("a"), trialId: "trial-1", attemptId: "attempt-1", contractDigest: d("b"), suiteDigest: d("c"), environmentDigest: d("d"), evaluatorId: "atlas-eval-v1" };
    const result = { ...evaluationSubject, mode: "fixture", perCase: [{ id: "case-1", score: 1 }] };
    const base = receipt();
    const signed = { kind: EVALUATOR_RESULT_KIND, subject: evaluationSubject, resultDigest: await sha256(result), mode: "fixture", issuer: base.issuer, audience: base.audience, issuedAt: base.issuedAt, expiresAt: base.expiresAt, receiptId: "evaluator-receipt-1" };
    const token = await sign(signed);
    expect((await verifyEvaluatorReceipt(token, result, evaluationSubject, trust)).result).toEqual(result);
    await expect(verifyEvaluatorReceipt(token, { ...result, perCase: [{ id: "case-1", score: 0 }] }, evaluationSubject, trust)).rejects.toThrow("digest");
    await expect(verifyEvaluatorReceipt(token, { ...result, attemptId: "attempt-2" }, evaluationSubject, trust)).rejects.toMatchObject({ code: "identity_mismatch" });
  });
});

describe("Nathan binding authorization", () => {
  const token = `${"a".repeat(20)}.${"b".repeat(20)}.${"c".repeat(20)}`;
  const request = () => new Request("https://autoresearch.example/mcp", { headers: { Authorization: `Bearer ${token}`, "X-Nathan-Subject": "attacker" } });
  const active = { active: true, sub: "owner-1", clientId: "client-1", grantId: "grant-1", scopes: ["campaign:read"], exp: now / 1000 + 60 };
  const base = { resource: "https://autoresearch.example/mcp", requiredScopes: ["campaign:read"], now: () => now };
  it("uses the live verified grant and ignores identity headers", async () => {
    let received;
    const principal = await authenticateNathanMcp(request(), { ...base, binding: { mcpGrant: async (value) => { received = value; return active; } } });
    expect(principal.subject).toBe("owner-1");
    expect(received).toEqual({ token, resource: base.resource });
  });
  it("distinguishes missing scope, revoked grant, issuer outage and missing token", async () => {
    await expect(authenticateNathanMcp(request(), { ...base, requiredScopes: ["campaign:write"], binding: { mcpGrant: async () => active } })).rejects.toMatchObject({ status: 403 });
    await expect(authenticateNathanMcp(request(), { ...base, binding: { mcpGrant: async () => ({ ...active, active: false }) } })).rejects.toMatchObject({ status: 401 });
    await expect(authenticateNathanMcp(request(), { ...base, binding: { mcpGrant: async () => { throw Error("network"); } } })).rejects.toMatchObject({ status: 503 });
    await expect(authenticateNathanMcp(new Request("https://autoresearch.example/mcp", { headers: { "X-Nathan-Subject": "owner-1" } }), { ...base, binding: { mcpGrant: async () => active } })).rejects.toMatchObject({ status: 401 });
  });
});

describe("Promptfoo evidence normalization", () => {
  const coverage = [{ caseId: "case-1", testIdx: 0, promptIdx: 0, repeatIndex: 0 }];
  const output = () => ({ results: { version: 3, stats: { successes: 0, failures: 1, errors: 0, cacheHits: 0 }, results: [{ testIdx: 0, promptIdx: 0, testCase: { metadata: { autoresearchCaseId: "case-1" } }, success: false, failureReason: 1, error: "Expected output to satisfy an assertion", score: 0, latencyMs: 20, namedScores: {} }] } });
  it("preserves failed assertions at exit 100 and missing cost as unknown", () => {
    expect(normalizePromptfooOutput(output(), coverage, 100)).toEqual([{ caseId: "case-1", status: "failed", score: 0, latencyMs: 20, reportedProviderCostMicros: null, namedScores: {} }]);
  });
  it("rejects stale, incomplete, duplicate and contradictory results", () => {
    const stale = output(); stale.results.stats.cacheHits = 1;
    expect(() => normalizePromptfooOutput(stale, coverage, 0)).toThrow("Cached");
    const incomplete = output(); incomplete.results.results = [];
    expect(() => normalizePromptfooOutput(incomplete, coverage, 0)).toThrow("incomplete");
    const duplicate = output(); duplicate.results.results.push(duplicate.results.results[0]);
    expect(() => normalizePromptfooOutput(duplicate, coverage, 0)).toThrow("duplicate");
    const contradictory = output(); contradictory.results.stats.successes = 1;
    expect(() => normalizePromptfooOutput(contradictory, coverage, 0)).toThrow("contradicts");
    expect(() => normalizePromptfooOutput(output(), coverage, 1)).toThrow("complete");
  });
});
