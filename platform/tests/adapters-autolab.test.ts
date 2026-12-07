import { describe, expect, it } from "vitest";
import { AUTOLAB_COMPATIBILITY_SOURCE, captureAutolabRunnerObservation, prepareAutolabCompatibilityPlan } from "../src/adapters/autolab.js";
import { digest } from "../src/domain/canonical.js";

describe("source-pinned Autolab compatibility", () => {
  it("builds only the actual baseline API body and fixed argv without dispatch admission", async () => {
    const plan = await prepareAutolabCompatibilityPlan({ environment: "protocolgym", baseline: true });
    expect(plan.request).toEqual({ method: "POST", path: "/v1/research/runs", body: { env: "protocolgym", baseline: true, priority: 100 } });
    expect(plan.runnerPreview.argv).toEqual(["uv", "run", "--project", "/home/macki/autolab-core", "autolab", "baseline", "--env", "/home/macki/autolab-envs/protocolgym"]);
    expect(plan.admission).toMatchObject({ dispatchAllowed: false, endpoint: null });
    expect(plan.provenance).toMatchObject({ sharedCoreRecovered: false, coreRevision: null, exactCandidateBindingVerified: false });
    const { digest: expected, ...payload } = plan;
    expect(await digest(payload)).toBe(expected);
    expect(plan.source.commit).toBe(AUTOLAB_COMPATIBILITY_SOURCE.commit);
  });
  it("keeps hypothesis text a single argv element and cannot choose an executable or filesystem root", async () => {
    const hypothesis = "Compare learning-rate schedules; $(touch /tmp/not-executed)";
    const plan = await prepareAutolabCompatibilityPlan({ environment: "dronesplat-nvs", baseline: false, hypothesis, priority: 12 });
    expect(plan.runnerPreview.argv.slice(-2)).toEqual(["-H", hypothesis]);
    expect(plan.runnerPreview.allowNetwork).toBe(false);
    await expect(prepareAutolabCompatibilityPlan({ environment: "../escape", baseline: true })).rejects.toThrow();
    await expect(prepareAutolabCompatibilityPlan({ environment: "protocolgym", baseline: true, command: ["bash", "-c", "bad"] })).rejects.toThrow();
    await expect(prepareAutolabCompatibilityPlan({ environment: "protocolgym", baseline: true, projectPath: "/tmp/other" })).rejects.toThrow();
  });
  it("rejects misleading seeds and mutation fields absent from the manual run API", async () => {
    for (const extra of [{ seeds: [999] }, { file_edits: { "train.py": "changed" } }, { bob_branch: "bob/12345678/change" }, { allow_network: true }]) {
      await expect(prepareAutolabCompatibilityPlan({ environment: "protocolgym", baseline: false, hypothesis: "Evaluate fixed configuration", ...extra })).rejects.toThrow();
    }
    await expect(prepareAutolabCompatibilityPlan({ environment: "protocolgym", baseline: true, hypothesis: "silently ignored" })).rejects.toThrow();
    await expect(prepareAutolabCompatibilityPlan({ environment: "protocolgym", baseline: false, hypothesis: " " })).rejects.toThrow();
  });
  it("an external promoted record remains unverified development evidence with unknown cost", async () => {
    const observation = await captureAutolabRunnerObservation({ artifacts: [], latency_ms: 12, result: { record: { experiment_id: "protocolgym-00001", result: "promoted", aggregate_metrics: { success: 1 }, commit: "example" }, candidate_files: {} } });
    expect(observation).toMatchObject({ externalDecision: "promoted", evidenceClass: "external-unverified", confirmationStatus: "not_requested", releaseEligible: false, costStatus: "unknown" });
  });
  it("preserves failed decisions and withholds independent promotion records", async () => {
    const rejected = await captureAutolabRunnerObservation({ result: { record: { experiment_id: "case-2", result: "rejected", reason: "gate failed" } } });
    expect(rejected.externalDecision).toBe("rejected");
    await expect(captureAutolabRunnerObservation({ result: { record: { experiment_id: "case-2.promo", result: "promotion_pass" } } })).rejects.toMatchObject({ code: "autolab_confirmation_withheld" });
    await expect(captureAutolabRunnerObservation({ result: { record: { experiment_id: "case-3", result: "invented-success" } } })).rejects.toThrow();
    await expect(captureAutolabRunnerObservation({ result: {} })).rejects.toThrow();
  });
});
