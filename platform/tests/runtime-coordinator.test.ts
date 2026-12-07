/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createAtlasFixtureCampaign, evaluateAtlasFixtureCandidate } from "../src/domain/atlas.js";
import type { PreparedAtlasTrial } from "../src/domain/atlas.js";
import type { CampaignSnapshot, ExecutionAttempt } from "../src/domain/types.js";
import { putSealedArtifact } from "../src/artifacts.js";
import type { Env } from "../src/env.js";

const bindings = env as unknown as Env;
const now = "2026-12-06T12:00:00.000Z";
const later = "2026-12-06T12:01:00.000Z";
const parse = <T>(wire: string): T => JSON.parse(wire) as T;
interface Dispatched { snapshot: CampaignSnapshot; attempt: ExecutionAttempt; execute: boolean }
async function boot(maxTrials = 2) {
  const id = `c-${crypto.randomUUID()}`;
  const coordinator = bindings.CAMPAIGNS.getByName(id);
  const snapshot = await createAtlasFixtureCampaign({ id, name: "Runtime contract exercise", maxTrials, createdAt: now });
  await coordinator.create(JSON.stringify(snapshot));
  await coordinator.command("start", false);
  return { id, coordinator, snapshot, runId: `${id}-run-1` };
}
async function allocated(maxTrials = 2) {
  const state = await boot(maxTrials);
  const prepared = parse<PreparedAtlasTrial>(await state.coordinator.prepareStep(0, now, state.runId));
  return { ...state, prepared };
}
async function executed(maxTrials = 2) {
  const state = await allocated(maxTrials);
  const dispatched = parse<Dispatched>(await state.coordinator.dispatchStep(state.prepared.attempt.id, now, state.runId));
  expect(dispatched.execute).toBe(true);
  const result = await evaluateAtlasFixtureCandidate(dispatched.snapshot, state.prepared.candidate, state.prepared.trial, dispatched.attempt);
  await putSealedArtifact(bindings.EVIDENCE, state.prepared.trial);
  const policyArtifact = { format: "atlas-policy.v1", policy: state.prepared.candidate.parameters, digest: state.prepared.candidate.artifactDigest };
  await putSealedArtifact(bindings.EVIDENCE, policyArtifact);
  await putSealedArtifact(bindings.EVIDENCE, result);
  return { ...state, dispatched, result };
}

describe("CampaignCoordinator durable boundaries", () => {
  it("fences stale generations after pause and resume", async () => {
    const { coordinator, id, runId } = await boot();
    await coordinator.command("pause", false);
    await coordinator.command("resume", false);
    const stale = await runInDurableObject(coordinator, async (instance) => {
      try { await instance.prepareStep(0, now, runId); return null; }
      catch (error) { return (error as { code: string }).code; }
    });
    expect(stale).toBe("stale_workflow");
    const prepared = parse<PreparedAtlasTrial>(await coordinator.prepareStep(0, now, `${id}-run-2`));
    expect(prepared.attempt.state).toBe("reserved");
    expect(parse<CampaignSnapshot>(await coordinator.read()).trials).toHaveLength(1);
  });

  it("a new workflow does not re-execute a physical attempt already owned by an old workflow", async () => {
    const { coordinator, id, runId, prepared } = await allocated();
    const first = parse<Dispatched>(await coordinator.dispatchStep(prepared.attempt.id, now, runId));
    expect(first.execute).toBe(true);
    await coordinator.command("pause", false);
    await coordinator.command("resume", false);
    const replay = parse<PreparedAtlasTrial>(await coordinator.prepareStep(0, later, `${id}-run-2`));
    expect(replay.attempt.id).toBe(first.attempt.id);
    const second = parse<Dispatched>(await coordinator.dispatchStep(prepared.attempt.id, later, `${id}-run-2`));
    expect(second.execute).toBe(false);
    expect(second.attempt.id).toBe(first.attempt.id);
    const stored = parse<CampaignSnapshot>(await coordinator.read());
    expect(stored.attempts).toHaveLength(1);
    expect(stored.budget.reservations).toHaveLength(1);
    const result = await evaluateAtlasFixtureCandidate(first.snapshot, prepared.candidate, prepared.trial, first.attempt);
    await putSealedArtifact(bindings.EVIDENCE, prepared.trial);
    const policyArtifact = { format: "atlas-policy.v1", policy: prepared.candidate.parameters, digest: prepared.candidate.artifactDigest };
    await putSealedArtifact(bindings.EVIDENCE, policyArtifact);
    await putSealedArtifact(bindings.EVIDENCE, result);
    const accepted = parse<CampaignSnapshot>(await coordinator.acceptResult(JSON.stringify(result), later, runId));
    expect(accepted.search.evaluations).toBe(1);
    const stale = await runInDurableObject(coordinator, async (instance) => {
      try { await instance.prepareStep(1, later, runId); return null; }
      catch (error) { return (error as { code: string }).code; }
    });
    expect(stale).toBe("stale_workflow");
  });

  it("records cancellation's late evidence without changing the incumbent or terminal disposition", async () => {
    const { coordinator, runId, result } = await executed();
    const cancelled = parse<CampaignSnapshot>(await coordinator.command("cancel", false));
    expect(cancelled.status).toBe("cancelled");
    const late = parse<CampaignSnapshot>(await coordinator.acceptResult(JSON.stringify(result), later, runId));
    expect(late.status).toBe("cancelled");
    expect(late.search.incumbentDigest).toBeNull();
    expect(late.search.evaluations).toBe(0);
    expect(late.attempts[0]!.terminal?.disposition).toBe("cancelled");
    expect(late.events.some((event) => event.evidenceDigest === result.digest) || late.evidence.some((evidence) => evidence.digest === result.digest)).toBe(true);
    const replay = parse<CampaignSnapshot>(await coordinator.acceptResult(JSON.stringify(result), later, runId));
    expect(replay).toEqual(late);
  });

  it("commits identical completion once and rejects altered result content", async () => {
    const { coordinator, runId, result } = await executed(1);
    const once = parse<CampaignSnapshot>(await coordinator.acceptResult(JSON.stringify(result), now, runId));
    const twice = parse<CampaignSnapshot>(await coordinator.acceptResult(JSON.stringify(result), later, runId));
    expect(twice).toEqual(once);
    expect(twice.search.evaluations).toBe(1);
    expect(twice.evidence).toHaveLength(1);
    expect(twice.budget.reservations[0]!.status).toBe("settled");
    const forged = await runInDurableObject(coordinator, async (instance) => {
      try { await instance.acceptResult(JSON.stringify({ ...result, candidateDigest: `sha256:${"0".repeat(64)}` }), later, runId); return null; }
      catch (error) { return (error as { code: string }).code; }
    });
    expect(forged).toBe("result_binding_mismatch");
  });

  it("recovers exact state from SQLite after isolate eviction", async () => {
    const { coordinator, runId, result } = await executed();
    const accepted = parse<CampaignSnapshot>(await coordinator.acceptResult(JSON.stringify(result), now, runId));
    const persisted = await runInDurableObject(coordinator, (_instance, state) => state.storage.sql.exec<{ snapshot: string; revision: number }>("SELECT snapshot,revision FROM campaign WHERE singleton=1").one());
    expect(parse<CampaignSnapshot>(persisted.snapshot)).toEqual(accepted);
    expect(persisted.revision).toBeGreaterThan(1);
    await coordinator.flushOutbox();
    await evictDurableObject(coordinator);
    expect(parse<CampaignSnapshot>(await coordinator.read())).toEqual(accepted);
  });

  it("isolates campaigns and serializes overlapping preparation through revisions", async () => {
    const a = await boot(), b = await boot();
    const results = await Promise.allSettled([a.coordinator.prepareStep(0, now, a.runId), a.coordinator.prepareStep(0, now, a.runId)]);
    expect(results.some((result) => result.status === "fulfilled")).toBe(true);
    const first = parse<CampaignSnapshot>(await a.coordinator.read()), second = parse<CampaignSnapshot>(await b.coordinator.read());
    expect(first.trials).toHaveLength(1);
    expect(first.attempts).toHaveLength(1);
    expect(first.budget.reservations).toHaveLength(1);
    expect(second.trials).toHaveLength(0);
    expect(second.evidence).toHaveLength(0);
  });

  it("accepts identical creation retries while rejecting a conflicting source identity", async () => {
    const { id, coordinator, snapshot } = await boot();
    const repeat = await createAtlasFixtureCampaign({ id, name: snapshot.name, maxTrials: 2, createdAt: later });
    const restored = parse<CampaignSnapshot>(await coordinator.create(JSON.stringify(repeat)));
    expect(restored.createdAt).toBe(now);
    expect(restored.status).toBe("running");
    const conflict = await createAtlasFixtureCampaign({ id, name: snapshot.name, maxTrials: 2, createdAt: now, source: { repository: "gmackie/autoresearch", revision: "different-source" } });
    const collision = await runInDurableObject(coordinator, async (instance) => {
      try { await instance.create(JSON.stringify(conflict)); return null; }
      catch (error) { return (error as { code: string }).code; }
    });
    expect(collision).toBe("idempotency_conflict");
  });

  it("a workflow failure closes attempts and preserves uncertain account costs", async () => {
    const { coordinator, runId, prepared } = await allocated();
    const account = bindings.BUDGETS.getByName("account");
    await account.reserve({ id: prepared.attempt.id, attemptId: prepared.attempt.id, category: "compute", scope: "search", allowanceMicrousd: 100 });
    await coordinator.dispatchStep(prepared.attempt.id, now, runId);
    await coordinator.noteFailure("Injected executor failure for accounting verification", runId);
    await coordinator.flushOutbox();
    const stopped = parse<CampaignSnapshot>(await coordinator.read());
    expect(stopped.status).toBe("failed");
    expect(stopped.attempts[0]!.terminal?.disposition).toBe("unknown");
    expect(stopped.trials[0]!.status).toBe("inconclusive");
    expect(stopped.candidates[0]!.status).toBe("inconclusive");
    expect(stopped.budget.reservations[0]!.status).toBe("unknown");
    const cost = (await account.summary()).reservations.find((reservation) => reservation.id === prepared.attempt.id);
    expect(cost).toMatchObject({ status: "unknown", allowanceMicrousd: 100, actualMicrousd: null });
  });
});

describe("BudgetCoordinator durable accounting", () => {
  it("a stop tombstone prevents late admission and uncertain charges reconcile without losing history", async () => {
    const budget = bindings.BUDGETS.getByName(`account-test-${crypto.randomUUID()}`);
    await budget.stop("stopped-before-reservation", true, "proof:no-dispatch");
    const blocked = await runInDurableObject(budget, async (instance) => {
      try { instance.reserve({ id: "stopped-before-reservation", attemptId: "stopped-before-reservation", category: "target", scope: "search", allowanceMicrousd: 100 }); return null; }
      catch (error) { return (error as { code: string }).code; }
    });
    expect(blocked).toBe("reservation_stopped");
    await budget.reserve({ id: "lost-response", attemptId: "lost-response", category: "target", scope: "search", allowanceMicrousd: 100 });
    await budget.unknown("lost-response", "provider:request-1");
    expect(await budget.summary()).toMatchObject({ spentMicrousd: 0, reservedMicrousd: 0, uncertainMicrousd: 100, availableMicrousd: 999_900 });
    await budget.settle("lost-response", 30, "invoice:request-1");
    await budget.settle("lost-response", 30, "invoice:request-1");
    expect(await budget.summary()).toMatchObject({ spentMicrousd: 30, uncertainMicrousd: 0, availableMicrousd: 999_970 });
    expect((await budget.summary()).reservations).toHaveLength(1);
    await evictDurableObject(budget);
    expect(await budget.summary()).toMatchObject({ spentMicrousd: 30, uncertainMicrousd: 0 });
  });
});
