import { z } from "zod";
import type { Env } from "./env.js";
import type { Principal } from "./auth.js";
import { verifyMutationOrigin } from "./auth.js";
import { runControl, type CreateCampaignInput } from "./services.js";
import { ATLAS_FIXTURE_SUITE, createAtlasFixtureCampaign } from "./domain/atlas.js";
import type { Digest } from "./domain/types.js";
import type { CampaignAction } from "./runtime/campaign.js";
import { readSealedArtifact } from "./artifacts.js";
import { PlatformError, requireCondition } from "./errors.js";
import { BraintrustExporter } from "./adapters/braintrust.js";
import { exactHttpsOrigin } from "./adapters/encoding.js";
import { assertCandidate } from "./domain/campaign.js";
import { digest } from "./domain/canonical.js";
import { BUILD_INFO } from "./build-info.js";

export const CreateCampaignSchema = z.object({ name: z.string().trim().min(1).max(100), suiteId: z.literal("atlas-fixture-v1"), strategy: z.enum(["bounded-policy", "gepa"]), budgetUsd: z.literal(0), maxTrials: z.number().int().min(1).max(5) }).strict();
export const campaignId = z.string().regex(/^c-[a-zA-Z0-9-]{1,80}$/);
export const json = (body: unknown, status = 200): Response => Response.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

export async function readBody(request: Request): Promise<unknown> {
  requireCondition(request.headers.get("Content-Type")?.split(";")[0] === "application/json", "json_required", "Request must contain JSON.", 415);
  const reader = request.body?.getReader();
  if (!reader) return {};
  const chunks: Uint8Array[] = []; let length = 0;
  while (true) { const part = await reader.read(); if (part.done) break; length += part.value.byteLength; if (length > 65_536) { await reader.cancel(); throw new PlatformError({ code: "body_too_large", message: "Request exceeds 64 KiB.", status: 413 }); } chunks.push(part.value); }
  const buffer = new Uint8Array(length); let offset = 0;
  for (const part of chunks) { buffer.set(part, offset); offset += part.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer)); }
  catch { throw new PlatformError({ code: "invalid_json", message: "Request body is not valid JSON.", status: 400 }); }
}

export async function datasets() {
  const fixture = await createAtlasFixtureCampaign();
  return [{ id: ATLAS_FIXTURE_SUITE.id, name: "Atlas catalog resolution", split: "development", caseCount: ATLAS_FIXTURE_SUITE.caseIds.length, digest: fixture.contract.suite.datasetDigest, evidenceMode: "fixture", access: "Development fixtures; visible in source", description: ATLAS_FIXTURE_SUITE.disclosure }];
}

export async function connections(env: Env, principal: Principal) {
  let braintrustStatus: "configured" | "unconfigured" | "error" = "unconfigured";
  let braintrustReason = "Set a project ID and API secret, then export a campaign to acknowledge that destination.";
  let lastExport: { created_at: string } | null = null;
  if (env.BRAINTRUST_API_KEY?.trim() && env.BRAINTRUST_PROJECT_ID) {
    try {
      requireCondition(env.BRAINTRUST_API_KEY?.trim() && env.BRAINTRUST_PROJECT_ID && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(env.BRAINTRUST_PROJECT_ID), "invalid_braintrust_config", "A project UUID and API secret are required.");
      const origin = exactHttpsOrigin(env.BRAINTRUST_API_URL ?? "https://api.braintrust.dev");
      braintrustStatus = "configured";
      lastExport = await env.PROJECTIONS.prepare("SELECT created_at FROM integration_exports WHERE provider='braintrust' AND json_valid(receipt) AND json_extract(receipt,'$.destination.projectId')=? AND json_extract(receipt,'$.destination.origin')=? ORDER BY created_at DESC LIMIT 1").bind(env.BRAINTRUST_PROJECT_ID, origin).first<{ created_at: string }>();
      braintrustReason = lastExport ? "A past export to this project and origin was acknowledged. Current credentials and availability have not been checked." : "Project and credentials are configured; no acknowledged export to this destination is recorded.";
    } catch {
      braintrustStatus = "error";
      braintrustReason = "Braintrust configuration or its local export record could not be validated. No live availability is implied.";
    }
  }
  const verifyConfigured = Boolean(env.VERIFY_ISSUER && env.VERIFY_AUDIENCE && env.VERIFY_PUBLIC_KEYS_JSON);
  return [
    { id: "cloudflare", name: "Cloudflare runtime", status: "configured", description: "Durable Objects, Workflows, Queues, R2 and D1", reason: principal.method === "local" ? "Local workerd development runtime. This request does not verify a deployed Cloudflare installation." : "This request is served by the configured Worker. Individual bindings and workflow execution are not health-checked here." },
    { id: "access", name: "Private access", status: "verified", description: principal.method === "local" ? "Local development session" : "Owner-only Cloudflare Access", reason: principal.method === "local" ? "Available only in explicit localhost development mode." : "Signed Access assertion and workspace owner verified." },
    { id: "braintrust", name: "Braintrust", status: braintrustStatus, description: "Experiment comparison and permitted search metrics", reason: braintrustReason, url: "https://www.braintrust.dev", ...(lastExport ? { lastCheckedAt: lastExport.created_at } : {}) },
    { id: "gepa", name: "GEPA optimizer", status: "unconfigured", description: "Pinned isolated Python bridge with budgeted supervisor RPC", reason: "Bridge and credential-free smoke tests are included. A model-backed supervisor must be configured before admission." },
    { id: "promptfoo", name: "Promptfoo", status: "unconfigured", description: "Pinned evaluator import and regression suite adapter", reason: "The local echo fixture passed against the pinned CLI. A live runner binding and model gateway are not installed." },
    { id: "atlas", name: "Atlas", status: "unconfigured", description: "Live catalog resolution suite", reason: "The accessible repository is a prototype. Current campaigns use clearly labeled synthetic fixtures." },
    { id: "verify", name: "Verify", status: verifyConfigured ? "configured" : "unconfigured", description: "Independent confirmation and release eligibility", reason: "Signed receipt validation is implemented. Issuer/audience/key settings do not verify a live signer or sealed suite." },
    { id: "branchline", name: "Branchline / Flightdeck", status: "unconfigured", description: "Build-once artifact handoff and release clearance", reason: "Exact artifact handoff protocol is implemented. The delivery service endpoint is not yet available." },
    { id: "nathan", name: "Nathan", status: "unconfigured", description: "App and agent identity", reason: "The Nathan adapter is available, but this deployment has no app-pinned binding or registered MCP resource. Owner-only Access protects the current API." },
  ];
}

export async function handleApi(request: Request, env: Env, principal: Principal): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method !== "GET" && request.method !== "HEAD") verifyMutationOrigin(request);
  if (path === "/api/campaigns" && request.method === "GET") return json({ campaigns: await runControl(env, (c) => c.list()) });
  if (path === "/api/campaigns" && request.method === "POST") {
    const parsed = CreateCampaignSchema.safeParse(await readBody(request));
    requireCondition(parsed.success, "invalid_campaign", "Specify a name, Atlas fixture suite, strategy, zero provider budget, and 1–5 trials.");
    const key = request.headers.get("Idempotency-Key") ?? crypto.randomUUID();
    requireCondition(key.length >= 8 && key.length <= 128, "invalid_idempotency_key", "Idempotency key must be 8–128 characters.");
    const created = await runControl(env, (c) => c.create(parsed.data as CreateCampaignInput, `${principal.subject}:${key}`));
    return json({ id: created.id }, 201);
  }
  const match = /^\/api\/campaigns\/([^/]+)(?:\/(start|pause|resume|cancel|confirm))?$/.exec(path);
  if (match) {
    const parsedId = campaignId.safeParse(match[1]); requireCondition(parsedId.success, "invalid_campaign_id", "Campaign ID is not valid.");
    if (request.method === "GET" && !match[2]) return json(await runControl(env, (c) => c.get(parsedId.data)));
    if (request.method === "POST" && match[2]) return json(await runControl(env, (c) => c.action(parsedId.data, match[2] as CampaignAction)));
  }
  if (path === "/api/datasets" && request.method === "GET") return json({ datasets: await datasets() });
  if (path === "/api/connections" && request.method === "GET") return json({ connections: await connections(env, principal) });
  if (path.startsWith("/api/evidence/") && request.method === "GET") {
    const value = decodeURIComponent(path.slice("/api/evidence/".length));
    requireCondition(/^sha256:[a-f0-9]{64}$/.test(value), "invalid_digest", "A SHA-256 evidence digest is required.");
    const artifact = await readSealedArtifact(env.EVIDENCE, value as Digest);
    requireCondition(artifact.split !== "confirmation" && artifact.evidenceMode === "fixture", "protected_evidence", "This evidence belongs to a protected evaluator boundary.", 403);
    return json(artifact);
  }
  const exportMatch = /^\/api\/campaigns\/([^/]+)\/export\/braintrust$/.exec(path);
  if (exportMatch && request.method === "POST") {
    requireCondition(env.BRAINTRUST_API_KEY && env.BRAINTRUST_PROJECT_ID, "braintrust_unconfigured", "Braintrust project and secret are not configured.", 409);
    requireCondition((BUILD_INFO as typeof BUILD_INFO & { readonly dirty?: boolean }).dirty !== true, "dirty_build_provenance", "Commit or otherwise seal the current source build before exporting Git-pinned experiment provenance.", 409);
    const parsedId = campaignId.safeParse(exportMatch[1]); requireCondition(parsedId.success, "invalid_campaign_id", "Campaign ID is not valid.");
    const id = parsedId.data;
    const campaign = await runControl(env, (c) => c.get(id));
    requireCondition(campaign.evidence.length > 0, "missing_evidence", "Evaluate a candidate before exporting.", 409);
    // Before the first feasible incumbent, multiple fixture candidates may have no parent.
    // The first sealed root candidate is the baseline; evidence arrival order is not authority.
    const baseline = campaign.candidates.find((candidate) => candidate.parentDigest === null);
    const baselineEvidence = baseline && campaign.evidence.find((evidence) => evidence.candidateDigest === baseline.digest);
    requireCondition(baseline && baselineEvidence, "missing_baseline", "The explicit baseline candidate needs evidence before comparison export.", 409);
    const orderedEvidence = [baselineEvidence, ...campaign.evidence.filter((evidence) => evidence.digest !== baselineEvidence.digest)];
    const prepared = await Promise.all(orderedEvidence.map(async (evidence) => {
      const candidate = campaign.candidates.find((value) => value.digest === evidence.candidateDigest);
      requireCondition(candidate && candidate.campaignId === campaign.id, "missing_export_candidate", "Evidence must resolve to its sealed campaign candidate.", 409);
      await assertCandidate(candidate);
      requireCondition(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(candidate.sourceRevision), "unpinned_export_source", "Every exported candidate needs an exact source commit.", 409);
      requireCondition(evidence.split === "development" || evidence.split === "selection", "protected_evidence", "Only approved search evidence can be exported.", 403);
      return { evidence, candidate };
    }));
    const destination = { version: "autoresearch.braintrust.destination.v1", projectId: env.BRAINTRUST_PROJECT_ID, origin: exactHttpsOrigin(env.BRAINTRUST_API_URL ?? "https://api.braintrust.dev") };
    const exporter = new BraintrustExporter({ projectId: env.BRAINTRUST_PROJECT_ID, apiKey: env.BRAINTRUST_API_KEY, apiOrigin: env.BRAINTRUST_API_URL });
    const receipts = []; let baselineExperimentId: string | null = null;
    for (const { evidence, candidate } of prepared) {
      const exported = await exporter.export({ campaignId: campaign.id, trialId: evidence.trialId, attemptId: evidence.attemptId, split: evidence.split, mode: evidence.evidenceMode, candidateDigest: evidence.candidateDigest, contractDigest: evidence.contractDigest, suiteDigest: evidence.suiteDigest, environmentDigest: evidence.environmentDigest, evidenceDigest: evidence.digest, sourceCommit: candidate.sourceRevision, baselineExperimentId, cases: evidence.rows.map((row) => ({ caseId: row.caseId, status: row.outcome === "success" ? "passed" : row.outcome === "failure" ? "failed" : "error", scores: { success: row.outcome === "success" ? 1 : 0, access_safety: row.criticalViolations.length === 0 ? 1 : 0 }, latencyMs: row.durationMs, costUsd: row.spendMicrousd / 1_000_000 })) });
      const receipt = { ...exported, destination };
      baselineExperimentId ??= receipt.experimentId;
      const exportRecordId = await digest({ provider: "braintrust", destination, exportDigest: receipt.exportDigest });
      await env.PROJECTIONS.prepare("INSERT OR IGNORE INTO integration_exports(id,campaign_id,provider,receipt,created_at) VALUES(?,?,?,?,?)").bind(exportRecordId, campaign.id, "braintrust", JSON.stringify(receipt), new Date().toISOString()).run();
      receipts.push(receipt);
    }
    return json({ receipts });
  }
  return json({ error: { code: "not_found", message: "API route was not found." } }, 404);
}
