import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.ts";
import type { CampaignSnapshot } from "../src/domain/types.ts";
import { runAtlasFixturePilot } from "../src/domain/atlas.ts";
import { digest } from "../src/domain/canonical.ts";

const state = vi.hoisted(() => ({ campaign: null as unknown, build: { revision: "a".repeat(40), evaluatorDigest: `sha256:${"a".repeat(64)}`, environmentDigest: `sha256:${"b".repeat(64)}`, builtAt: "2026-12-06T00:00:00.000Z", dirty: false } }));
vi.mock("../src/services.js", () => ({ runControl: async () => state.campaign }));
vi.mock("../src/build-info.js", () => ({ BUILD_INFO: state.build }));
import { connections, handleApi } from "../src/api.ts";

const projectA = "12345678-1234-1234-1234-123456789012";
const projectB = "12345678-1234-1234-1234-123456789099";
const owner = { subject: "owner", email: "owner@example.com", method: "local" as const };
interface StoredExport { id: string; receipt: string; created_at: string }

function environment(history: StoredExport[] = [], values: Partial<Env> = {}) {
  const writes: unknown[][] = [];
  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      const statement = {
        bind(...input: unknown[]) { params = input; return statement; },
        async first() {
          expect(sql).toContain("destination.projectId");
          return history.find((entry) => {
            const destination = JSON.parse(entry.receipt).destination;
            return destination?.projectId === params[0] && destination?.origin === params[1];
          }) ?? null;
        },
        async run() { writes.push(params); history.push({ id: String(params[0]), receipt: String(params[3]), created_at: String(params[4]) }); return { success: true }; },
      };
      return statement;
    },
  };
  return { env: { PROJECTIONS: db, ...values } as unknown as Env, writes, history };
}

beforeEach(() => { state.build.dirty = false; state.campaign = null; });
afterEach(() => vi.unstubAllGlobals());

describe("Truthful connection state", () => {
  const previous: StoredExport = { id: "old", created_at: "2026-01-01T00:00:00.000Z", receipt: JSON.stringify({ destination: { projectId: projectA, origin: "https://api.braintrust.dev" } }) };
  it("does not claim old exports verify a missing or changed connection", async () => {
    for (const values of [{}, { BRAINTRUST_PROJECT_ID: projectA }]) {
      const rows = await connections(environment([previous], values).env, owner);
      expect(rows.find((row) => row.id === "braintrust")).toMatchObject({ status: "unconfigured" });
    }
    for (const values of [
      { BRAINTRUST_PROJECT_ID: projectB, BRAINTRUST_API_KEY: "new-secret" },
      { BRAINTRUST_PROJECT_ID: projectA, BRAINTRUST_API_KEY: "new-secret", BRAINTRUST_API_URL: "https://api-eu.braintrust.dev" },
    ]) {
      const rows = await connections(environment([previous], values).env, owner);
      const connection = rows.find((row) => row.id === "braintrust")!;
      expect(connection.status).toBe("configured");
      expect(connection).not.toHaveProperty("lastCheckedAt");
    }
  });

  it("shows a matching acknowledgment as history while leaving current health unverified", async () => {
    const rows = await connections(environment([previous], { BRAINTRUST_PROJECT_ID: projectA, BRAINTRUST_API_KEY: "rotated-secret" }).env, owner);
    expect(rows.find((row) => row.id === "braintrust")).toMatchObject({ status: "configured", lastCheckedAt: previous.created_at });
    expect(rows.find((row) => row.id === "braintrust")?.reason).toContain("Current credentials and availability have not been checked");
    expect(JSON.stringify(rows)).not.toContain("rotated-secret");
  });

  it("does not label included adapters or a local runtime as live connections", async () => {
    const rows = await connections(environment([], { NATHAN_ISSUER: "https://login.example.com/api/auth", VERIFY_PUBLIC_KEYS_JSON: "{}" }).env, owner);
    for (const id of ["gepa", "promptfoo", "nathan", "verify"]) expect(rows.find((row) => row.id === id)?.status).toBe("unconfigured");
    expect(rows.find((row) => row.id === "cloudflare")).toMatchObject({ status: "configured" });
    expect(rows.find((row) => row.id === "cloudflare")?.reason).toContain("Local workerd");
  });
});

async function campaignWithDifferentCandidateCommits(): Promise<CampaignSnapshot> {
  const campaign = structuredClone(await runAtlasFixturePilot({ id: "c-export-review", maxTrials: 2, source: { repository: "gmackie/autoresearch", revision: "a".repeat(40) } }));
  const candidate = campaign.candidates[1];
  const { digest: oldDigest, status, metrics, ...input } = candidate;
  const revisedInput = { ...input, sourceRevision: "b".repeat(40) };
  const newDigest = await digest(revisedInput);
  const revised = { ...revisedInput, digest: newDigest, status, ...(metrics ? { metrics } : {}) };
  const evidence = await Promise.all(campaign.evidence.map(async (entry) => {
    if (entry.candidateDigest !== oldDigest) return entry;
    const { digest: _, ...payload } = entry;
    const changed = { ...payload, candidateDigest: newDigest };
    return { ...changed, digest: await digest(changed) };
  }));
  return { ...campaign, candidates: [campaign.candidates[0], revised], evidence: evidence.reverse() };
}

function httpMock() {
  let created = 0;
  const creates: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    if (url.endsWith("/v1/experiment")) {
      creates.push(body); created += 1;
      return Response.json({ ...body, id: `12345678-1234-1234-1234-${String(created).padStart(12, "0")}` });
    }
    return Response.json({ row_ids: body.events.map((event: { id: string }) => event.id) });
  }));
  return { creates };
}
const exportRequest = () => new Request("https://autoresearch.example/api/campaigns/c-export-review/export/braintrust", { method: "POST", headers: { Origin: "https://autoresearch.example" } });

describe("Braintrust export provenance", () => {
  it("chooses the sealed root baseline before reordered evidence and uses each candidate's source commit", async () => {
    const campaign = await campaignWithDifferentCandidateCommits(); state.campaign = campaign;
    const { creates } = httpMock();
    const env = environment([], { BRAINTRUST_PROJECT_ID: projectA, BRAINTRUST_API_KEY: "secret" });
    const response = await handleApi(exportRequest(), env.env, owner);
    expect(response.status).toBe(200);
    expect((creates[0].metadata as Record<string, unknown>).candidate_digest).toBe(campaign.candidates[0].digest);
    expect(creates[0].base_exp_id).toBeNull();
    expect(creates[1].base_exp_id).toBe("12345678-1234-1234-1234-000000000001");
    expect(creates.map((row) => (row.repo_info as Record<string, unknown>).commit)).toEqual(["a".repeat(40), "b".repeat(40)]);
    expect(JSON.parse(env.history[0].receipt).destination).toEqual({ version: "autoresearch.braintrust.destination.v1", projectId: projectA, origin: "https://api.braintrust.dev" });
  });

  it("scopes persisted export identity by destination without storing credential hashes", async () => {
    state.campaign = await campaignWithDifferentCandidateCommits(); httpMock();
    const db = environment([], { BRAINTRUST_PROJECT_ID: projectA, BRAINTRUST_API_KEY: "first-secret" });
    await handleApi(exportRequest(), db.env, owner);
    await handleApi(exportRequest(), { ...db.env, BRAINTRUST_PROJECT_ID: projectB, BRAINTRUST_API_KEY: "second-secret" }, owner);
    expect(db.writes[0][0]).not.toBe(db.writes[2][0]);
    expect(JSON.stringify(db.history)).not.toContain("first-secret");
    expect(JSON.stringify(db.history)).not.toContain("second-secret");
  });

  it("rejects dirty builds, missing baselines and unpinned sources before any external write", async () => {
    const campaign = await campaignWithDifferentCandidateCommits(); state.campaign = campaign;
    httpMock();
    const { env } = environment([], { BRAINTRUST_PROJECT_ID: projectA, BRAINTRUST_API_KEY: "secret" });
    state.build.dirty = true;
    await expect(handleApi(exportRequest(), env, owner)).rejects.toMatchObject({ code: "dirty_build_provenance", status: 409 });
    state.build.dirty = false;
    state.campaign = { ...campaign, evidence: campaign.evidence.filter((row) => row.candidateDigest !== campaign.candidates[0].digest) };
    await expect(handleApi(exportRequest(), env, owner)).rejects.toMatchObject({ code: "missing_baseline", status: 409 });
    state.campaign = await runAtlasFixturePilot({ id: "c-export-review", maxTrials: 2 });
    await expect(handleApi(exportRequest(), env, owner)).rejects.toMatchObject({ code: "unpinned_export_source", status: 409 });
    expect(fetch).not.toHaveBeenCalled();
  });
});
