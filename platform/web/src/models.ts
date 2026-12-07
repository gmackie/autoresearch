import type {
  CampaignSnapshot,
  Candidate,
  JsonValue,
} from "../../src/domain/types";
import type { Phase, Tone, ScorePoint } from "./components";

export interface Dataset {
  id: string;
  name: string;
  split: string;
  caseCount: number;
  digest: string;
  evidenceMode: "fixture" | "live";
  access: string;
  description: string;
}

export interface Connection {
  id: string;
  name: string;
  status: "unconfigured" | "configured" | "verified" | "error";
  description: string;
  url?: string;
  reason?: string;
  lastCheckedAt?: string;
}

export type CampaignAction =
  | "start"
  | "pause"
  | "resume"
  | "cancel"
  | "confirm";
export type Page = "campaigns" | "datasets" | "evidence" | "connections";

export interface ParameterChange {
  path: string;
  before: JsonValue | undefined;
  after: JsonValue | undefined;
}

export function parameterChanges(
  before: JsonValue | undefined,
  after: JsonValue | undefined,
  path = "$",
): ParameterChange[] {
  const isObject = (
    value: JsonValue | undefined,
  ): value is { readonly [key: string]: JsonValue } =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .sort()
      .flatMap((key) =>
        parameterChanges(
          before[key],
          after[key],
          `${path}[${JSON.stringify(key)}]`,
        ),
      );
  }
  return JSON.stringify(before) === JSON.stringify(after)
    ? []
    : [{ path, before, after }];
}

export function humanize(value: string): string {
  return value
    .replace(/[_-]/g, " ")
    .replace(/^\w/, (letter) => letter.toUpperCase());
}

export function statusTone(status: string): Tone {
  if (["running", "deploying", "observing"].includes(status)) return "blue";
  if (["passed", "released", "verified"].includes(status)) return "green";
  if (
    ["failed", "invalidated", "rolled_back", "error", "invalid"].includes(
      status,
    )
  )
    return "red";
  if (
    [
      "paused",
      "inconclusive",
      "held",
      "unknown",
      "awaiting_clearance",
    ].includes(status)
  )
    return "amber";
  if (["selected", "configured"].includes(status)) return "purple";
  return "neutral";
}

export function campaignStatus(campaign: CampaignSnapshot): string {
  return campaign.status === "completed"
    ? "Search complete"
    : humanize(campaign.status);
}

/** Display-only guard. The server remains the authority for receipt authentication. */
export function eligibilityFor(
  campaign: CampaignSnapshot,
  now = Date.now(),
): { label: string; tone: Tone; state: Phase["state"] } {
  const receipt = campaign.confirmation.receipt;
  if (!receipt)
    return { label: "No receipt", tone: "neutral", state: "waiting" };
  if (receipt.decision === "held")
    return { label: "Held", tone: "amber", state: "blocked" };
  if (
    campaign.evidenceMode !== "live" ||
    campaign.confirmation.status !== "passed"
  )
    return { label: "Not eligible", tone: "neutral", state: "blocked" };
  const expires = Date.parse(receipt.expiresAt);
  if (!Number.isFinite(expires) || expires <= now)
    return { label: "Expired receipt", tone: "amber", state: "blocked" };
  const candidate = incumbentFor(campaign);
  const subject = receipt.subject;
  if (
    !candidate ||
    subject.campaignId !== campaign.id ||
    subject.candidateDigest !== candidate.digest ||
    subject.artifactDigest !== candidate.artifactDigest ||
    subject.contractDigest !== campaign.contract.digest ||
    subject.suiteDigest !== campaign.contract.suite.datasetDigest ||
    subject.environmentDigest !== campaign.contract.environmentDigest
  ) {
    return { label: "Subject changed", tone: "amber", state: "blocked" };
  }
  return { label: "Eligible", tone: "green", state: "complete" };
}

/** Search completion never implies confirmation, verification, or release. */
export function phasesFor(campaign: CampaignSnapshot): Phase[] {
  const hasCandidate = campaign.candidates.length > 0;
  const evaluated = campaign.search.evaluations > 0;
  const terminal = ["completed", "cancelled", "failed"].includes(
    campaign.status,
  );
  const running = campaign.status === "running";
  const confirmation = campaign.confirmation;
  const release = campaign.release;
  const eligibility = eligibilityFor(campaign);
  return [
    {
      label: "Propose",
      state: hasCandidate ? "complete" : running ? "active" : "waiting",
      detail: `${campaign.candidates.length} candidates`,
    },
    {
      label: "Run",
      state: running
        ? "active"
        : evaluated
          ? "complete"
          : campaign.status === "failed"
            ? "failed"
            : "waiting",
      detail: `${campaign.search.evaluations} of ${campaign.search.maxTrials} evaluations`,
    },
    {
      label: "Compare",
      state:
        terminal && evaluated ? "complete" : evaluated ? "active" : "waiting",
      detail: campaign.search.reason || "Awaiting evaluation",
    },
    {
      label: "Confirm",
      state:
        confirmation.status === "passed"
          ? "complete"
          : confirmation.status === "running"
            ? "active"
            : ["failed", "invalidated"].includes(confirmation.status)
              ? "failed"
              : "waiting",
      detail: humanize(confirmation.status),
    },
    { label: "Verify", state: eligibility.state, detail: eligibility.label },
    {
      label: "Release",
      state:
        release.status === "released"
          ? "complete"
          : ["deploying", "observing"].includes(release.status)
            ? "active"
            : release.status === "rolled_back"
              ? "failed"
              : release.status === "awaiting_clearance"
                ? "blocked"
                : "waiting",
      detail: humanize(release.status),
    },
  ];
}

export function baselineFor(campaign: CampaignSnapshot): Candidate | undefined {
  return (
    campaign.candidates.find((candidate) => candidate.parentDigest === null) ??
    campaign.candidates[0]
  );
}

export function incumbentFor(
  campaign: CampaignSnapshot,
): Candidate | undefined {
  return campaign.candidates.find(
    (candidate) => candidate.id === campaign.search.incumbentCandidateId,
  );
}

export function pointsFor(campaign: CampaignSnapshot): ScorePoint[] {
  const baseline = baselineFor(campaign);
  return campaign.candidates.flatMap((candidate) =>
    candidate.metrics
      ? [
          {
            id: candidate.id,
            label: candidate.id,
            value: candidate.metrics.successRate,
            samples: candidate.metrics.allocated,
            selected: candidate.id === campaign.search.incumbentCandidateId,
            baseline: candidate.id === baseline?.id,
          },
        ]
      : [],
  );
}

export function formatRate(value: number | undefined): string {
  return value === undefined ? "—" : `${(value * 100).toFixed(1)}%`;
}

export function routeFromHash(): { page: Page; campaignId?: string } {
  const [page, id] = window.location.hash.slice(1).split("/");
  const known: Page[] = ["campaigns", "datasets", "evidence", "connections"];
  if (!known.includes(page as Page)) return { page: "campaigns" };
  try {
    return {
      page: page as Page,
      ...(page === "campaigns" && id
        ? { campaignId: decodeURIComponent(id) }
        : {}),
    };
  } catch {
    return { page: "campaigns" };
  }
}
