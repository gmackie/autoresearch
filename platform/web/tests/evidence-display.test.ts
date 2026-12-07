import { beforeAll, describe, expect, it } from "vitest";
import { runAtlasFixturePilot } from "../../src/domain/atlas";
import type { CampaignSnapshot, VerifyReceipt } from "../../src/domain/types";
import { eligibilityFor, incumbentFor, phasesFor } from "../src/models";

let fixture: CampaignSnapshot;
const now = Date.parse("2026-12-06T12:00:00Z");

beforeAll(async () => {
  fixture = await runAtlasFixturePilot({ id: "c-ui-contract-check" });
});

function liveReceiptCampaign(): CampaignSnapshot {
  const candidate = incumbentFor(fixture)!;
  const receipt: VerifyReceipt = {
    kind: "autoresearch.verify.release.v1",
    mode: "live",
    authenticated: true,
    tokenDigest: "test-token-digest",
    receiptId: "test-receipt",
    decision: "eligible",
    confirmationEvidenceDigest: fixture.evidence[0]!.digest,
    confirmationRunId: "test-confirmation",
    issuer: "test-verify",
    audience: "test-autoresearch",
    issuedAt: "2026-12-06T11:00:00Z",
    expiresAt: "2026-12-06T13:00:00Z",
    subject: {
      campaignId: fixture.id,
      candidateDigest: candidate.digest,
      artifactDigest: candidate.artifactDigest,
      contractDigest: fixture.contract.digest,
      suiteDigest: fixture.contract.suite.datasetDigest,
      environmentDigest: fixture.contract.environmentDigest,
    },
  };
  return {
    ...fixture,
    evidenceMode: "live",
    confirmation: {
      status: "passed",
      receipt,
      reason: "Unit-test receipt, not a live integration.",
    },
  };
}

describe("release evidence display boundaries", () => {
  it("never paints fixture search success as confirmation, Verify eligibility, or release", () => {
    expect(incumbentFor(fixture)?.metrics?.successRate).toBe(1);
    expect(
      phasesFor(fixture)
        .filter((phase) =>
          ["Confirm", "Verify", "Release"].includes(phase.label),
        )
        .every((phase) => phase.state === "waiting"),
    ).toBe(true);
    expect(eligibilityFor(fixture, now).label).toBe("No receipt");
  });

  it("does not present an expired or differently bound receipt as current eligibility", () => {
    const live = liveReceiptCampaign();
    expect(eligibilityFor(live, now).label).toBe("Eligible");
    expect(eligibilityFor(live, now + 7_200_000).label).toBe("Expired receipt");
    const drifted = {
      ...live,
      contract: {
        ...live.contract,
        digest: `sha256:${"0".repeat(64)}` as const,
      },
    };
    expect(eligibilityFor(drifted, now).label).toBe("Subject changed");
  });

  it("does not accept an eligible-looking receipt on fixture evidence or invalidated confirmation", () => {
    const live = liveReceiptCampaign();
    expect(
      eligibilityFor({ ...live, evidenceMode: "fixture" }, now).label,
    ).toBe("Not eligible");
    expect(
      eligibilityFor(
        {
          ...live,
          confirmation: { ...live.confirmation, status: "invalidated" },
        },
        now,
      ).label,
    ).toBe("Not eligible");
  });
});
