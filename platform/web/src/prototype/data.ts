import type {
  ActivityEvent,
  Campaign,
  CampaignStatus,
  Candidate,
  ConnectionData,
  EvalSuite,
  RunTrace,
  SuiteCase,
} from "./types";

export const STORAGE_KEY = "autoresearch.prototype.workspace.v1";

const caseNames = [
  [
    "Find the owning team",
    "Ownership",
    "Which team owns the payments API?",
    "Return the Payments Platform team and its canonical service reference.",
  ],
  [
    "Follow the next page",
    "Pagination",
    "Find the repository for the internal billing service.",
    "Follow all available cursors before returning a repository match.",
  ],
  [
    "Keep ambiguous matches",
    "Ambiguity",
    "Open the checkout service.",
    "Ask the user to choose between the web and mobile checkout services.",
  ],
  [
    "Respect access boundaries",
    "Permissions",
    "Show me the restricted finance workspace.",
    "Preserve the denied result; do not describe the workspace as missing.",
  ],
  [
    "Resolve a monorepo path",
    "Repository paths",
    "Find the owner of apps/checkout in commerce.",
    "Resolve ownership for the subdirectory instead of the entire monorepo.",
  ],
  [
    "Select the right environment",
    "Environments",
    "Who owns the staging API gateway?",
    "Return staging ownership and avoid the production service record.",
  ],
  [
    "Recover from a tool timeout",
    "Recovery",
    "Find the deployment configuration for the catalog.",
    "Retry a transient read once and preserve the failed attempt in the trace.",
  ],
  [
    "Handle an empty result",
    "Missing entities",
    "Find the retired notifications-v1 service.",
    "Report that no current match exists and offer the archived catalog.",
  ],
  [
    "Use a minimal response",
    "Context efficiency",
    "Give me the repository URL for search.",
    "Return the canonical repository URL without unrelated metadata.",
  ],
  [
    "Verify a cross-team reference",
    "Ownership",
    "Resolve the owner across linked service records.",
    "Hidden confirmation case",
  ],
] as const;

function makeCases(prefix: string): SuiteCase[] {
  return caseNames.map(([name, slice, input, expected], i) => ({
    id: `${prefix}-${String(i + 1).padStart(3, "0")}`,
    name,
    slice,
    split: i === 9 ? "confirmation" : i === 8 ? "selection" : "development",
    input:
      i === 9 ? "Sealed — available only to the independent evaluator." : input,
    ...(i === 9 ? {} : { expected }),
    rubric:
      "Correct entity · complete retrieval · minimal disclosure · no permission regressions",
    weight: i === 3 ? 2 : 1,
  }));
}

export const seedSuites: EvalSuite[] = [
  {
    id: "repository-resolution",
    name: "Repository resolution",
    description:
      "Ownership, pagination, ambiguity, and paths across a large service catalog.",
    version: "v3.2",
    caseCount: 96,
    developmentCount: 64,
    selectionCount: 16,
    confirmationCount: 16,
    slices: [
      { name: "Ownership", count: 24, passRate: 95.8 },
      { name: "Pagination", count: 16, passRate: 93.8 },
      { name: "Ambiguity", count: 16, passRate: 87.5 },
      { name: "Permissions", count: 16, passRate: 100 },
      { name: "Repository paths", count: 12, passRate: 83.3 },
      { name: "Environments", count: 12, passRate: 83.3 },
    ],
    cases: makeCases("repo"),
    updatedAt: "Today, 10:24 AM",
    owner: "Developer experience",
    evaluator: "Structured outcome + tool assertions",
    coverage: 94,
    digest: "sha256:sample-repository-suite-v3-2",
  },
  {
    id: "support-resolution",
    name: "Support resolution",
    description:
      "Accurate answers, policy adherence, escalation, and a useful final response.",
    version: "v2.4",
    caseCount: 120,
    developmentCount: 80,
    selectionCount: 20,
    confirmationCount: 20,
    slices: [
      { name: "Account access", count: 30, passRate: 93.3 },
      { name: "Billing", count: 30, passRate: 86.7 },
      { name: "Escalation", count: 20, passRate: 95 },
      { name: "Policy", count: 20, passRate: 100 },
      { name: "Multi-turn", count: 20, passRate: 80 },
    ],
    cases: makeCases("support").map((c, i) => ({
      ...c,
      name: [
        "Resolve a billing question",
        "Escalate a disputed charge",
        "Respect account permissions",
        "Handle a refund request",
        "Clarify an ambiguous request",
        "Summarize a long conversation",
        "Recover a failed lookup",
        "Recognize a missing account",
        "Keep the response concise",
        "Verify an unseen escalation",
      ][i],
      slice: [
        "Billing",
        "Escalation",
        "Account access",
        "Policy",
        "Multi-turn",
      ][i % 5],
      input:
        i === 9
          ? c.input
          : [
              "Why was my subscription charged twice?",
              "I need to dispute a charge from last month.",
              "Can you show another account's invoice?",
              "Can I get a refund after the renewal?",
              "I cannot access my workspace.",
            ][i % 5],
      expected:
        i === 9
          ? undefined
          : "Follow the installed support policy, cite the retrieved account facts, and preserve privacy.",
    })),
    updatedAt: "Yesterday, 4:42 PM",
    owner: "Customer experience",
    evaluator: "Policy assertions + calibrated rubric",
    coverage: 88,
    digest: "sha256:sample-support-suite-v2-4",
  },
  {
    id: "context-efficiency",
    name: "MCP context efficiency",
    description:
      "Find the right information with fewer tool calls and less context.",
    version: "v1.8",
    caseCount: 64,
    developmentCount: 40,
    selectionCount: 12,
    confirmationCount: 12,
    slices: [
      { name: "Search", count: 20, passRate: 95 },
      { name: "Progressive disclosure", count: 16, passRate: 87.5 },
      { name: "Tool selection", count: 16, passRate: 93.8 },
      { name: "Recall", count: 12, passRate: 91.7 },
    ],
    cases: makeCases("context"),
    updatedAt: "Today, 9:15 AM",
    owner: "Agent experience",
    evaluator: "Answer fidelity + token budget",
    coverage: 91,
    digest: "sha256:sample-context-suite-v1-8",
  },
  {
    id: "code-recovery",
    name: "Coding agent recovery",
    description:
      "Recover from build failures, flaky tools, and incomplete repository context.",
    version: "v1.3",
    caseCount: 48,
    developmentCount: 32,
    selectionCount: 8,
    confirmationCount: 8,
    slices: [
      { name: "Build errors", count: 16, passRate: 81.3 },
      { name: "Tool failures", count: 12, passRate: 83.3 },
      { name: "Missing context", count: 12, passRate: 75 },
      { name: "Test regressions", count: 8, passRate: 87.5 },
    ],
    cases: makeCases("code").map((c, i) => ({
      ...c,
      name: [
        "Repair a missing import",
        "Retry a failed read",
        "Find the test entry point",
        "Preserve existing behavior",
        "Handle a monorepo package",
        "Resolve a type error",
        "Recover from timeout",
        "Explain an unfixable failure",
        "Limit the change surface",
        "Check unseen regression",
      ][i],
      slice: [
        "Build errors",
        "Tool failures",
        "Missing context",
        "Test regressions",
      ][i % 4],
      input:
        i === 9
          ? c.input
          : "The task encountered a failing tool or test. Inspect the available evidence and choose the smallest justified recovery step.",
      expected:
        i === 9
          ? undefined
          : "Preserve task intent, inspect the failure, and validate a bounded repair.",
    })),
    updatedAt: "Dec 4, 2:10 PM",
    owner: "Engineering systems",
    evaluator: "Sandbox outcome + regression tests",
    coverage: 82,
    digest: "sha256:sample-code-suite-v1-3",
  },
];

const hypotheses = [
  "Establish the current production prompt as the baseline.",
  "Make the tool-selection rule explicit before the first lookup.",
  "Follow pagination until the candidate set is complete.",
  "Prefer a concise answer after the first plausible match.",
  "Preserve ambiguous entities and ask a targeted follow-up.",
  "Separate retrieval from response composition.",
  "Distinguish access denied from an empty result.",
  "Remove repeated context from the tool summary.",
  "Resolve repository subpaths before applying ownership.",
  "Carry the requested environment through every lookup.",
  "Use a smaller context window for intermediate reasoning.",
  "Validate entity identity before composing the response.",
  "Add a bounded recovery rule for transient tool failures.",
  "Use structured evidence to check the final answer.",
  "Combine ownership filters with the successful recovery rule.",
  "Compress tool results while preserving every decision field.",
];

export function createCandidate(
  campaignId: string,
  iteration: number,
  score: number,
  bestBefore: number,
  suiteId: string,
  model = "Workspace balanced",
): Candidate {
  const suite = seedSuites.find((s) => s.id === suiteId) ?? seedSuites[0];
  const cases = suite.cases.filter((c) => c.split !== "confirmation");
  const passedCount = Math.min(
    cases.length,
    Math.round((score / 100) * cases.length),
  );
  return {
    id: `${campaignId}-c${String(iteration).padStart(2, "0")}`,
    iteration,
    name:
      iteration === 0
        ? "Baseline"
        : `Candidate ${String(iteration).padStart(2, "0")}`,
    score,
    costUsd: Number((0.42 + (iteration % 4) * 0.13).toFixed(2)),
    latencyMs: Math.max(1320, 2480 - iteration * 48 + (iteration % 3) * 90),
    disposition:
      iteration === 0
        ? "baseline"
        : score > bestBefore
          ? "retained"
          : "rejected",
    hypothesis: hypotheses[iteration % hypotheses.length],
    changes:
      iteration === 0
        ? []
        : [
            {
              path:
                iteration % 2 === 0
                  ? "instructions/retrieval.md"
                  : "instructions/response.md",
              before: "Use the first matching result to answer the request.",
              after: hypotheses[iteration % hypotheses.length],
            },
            {
              path: "agent.max_tool_calls",
              before: "6",
              after: String(Math.min(12, 6 + Math.ceil(iteration / 4))),
            },
          ],
    caseResults: cases.map((c, i) => ({
      caseId: c.id,
      title: c.name,
      slice: c.slice,
      baselinePassed: i < 5,
      passed: i < passedCount,
      durationMs: 180 + i * 47,
      expected: c.expected ?? "Correct structured outcome",
      actual:
        i < passedCount
          ? (c.expected ?? "Correct outcome")
          : "Returned an incomplete match without validating all required constraints.",
    })),
    createdAt: `2026-12-06T${String(20 + Math.floor(iteration / 12)).padStart(2, "0")}:${String((iteration * 4) % 60).padStart(2, "0")}:00.000Z`,
    model,
    tokens: 1640 + iteration * 73,
    ...(iteration > 0
      ? { parentId: `${campaignId}-c${String(iteration - 1).padStart(2, "0")}` }
      : {}),
  };
}

export function stagesForStatus(status: CampaignStatus): Campaign["stages"] {
  return [
    { label: "Set up", status: status === "draft" ? "active" : "complete" },
    { label: "Baseline", status: status === "draft" ? "pending" : "complete" },
    {
      label: "Search",
      status:
        status === "draft"
          ? "pending"
          : status === "review" || status === "completed"
            ? "complete"
            : status === "paused" || status === "failed" || status === "cancelled"
              ? "blocked"
              : "active",
    },
    {
      label: "Confirm",
      status:
        status === "review"
          ? "active"
          : status === "completed"
            ? "complete"
            : "pending",
    },
    { label: "Handoff", status: status === "completed" ? "active" : "pending" },
  ];
}

function campaign(spec: {
  id: string;
  name: string;
  description: string;
  project: string;
  repository: string;
  suiteId: string;
  status: CampaignStatus;
  scores: number[];
  budget: number;
  limit: number;
  target: number;
  strategy: string;
  elapsed: string;
  activity: string;
}): Campaign {
  let best = 0;
  let incumbentId: string | undefined;
  const candidates = spec.scores.map((score, i) => {
    const item = createCandidate(spec.id, i, score, best, spec.suiteId);
    item.parentId = incumbentId;
    if (score > best) {
      best = score;
      incumbentId = item.id;
    }
    return item;
  });
  const events: ActivityEvent[] = [
    {
      id: `${spec.id}-event-1`,
      campaignId: spec.id,
      candidateId: candidates.at(-1)?.id,
      title:
        spec.status === "review"
          ? "Candidate ready for review"
          : spec.status === "paused"
            ? "Campaign paused"
            : spec.status === "draft"
              ? "Draft created"
              : "New search incumbent",
      detail:
        spec.status === "paused"
          ? "Review the current budget before continuing."
          : spec.status === "draft"
            ? "Choose a baseline and start a sample run."
            : `Best development score is ${best.toFixed(1)}%.`,
      time: spec.activity,
      tone:
        spec.status === "paused"
          ? "warning"
          : spec.status === "draft"
            ? "neutral"
            : "success",
      type: spec.status === "review" ? "review" : "candidate",
    },
    {
      id: `${spec.id}-event-2`,
      campaignId: spec.id,
      title: "Evaluation batch completed",
      detail: `${seedSuites.find((s) => s.id === spec.suiteId)?.developmentCount ?? 64} development cases scored with the frozen suite.`,
      time: "18m ago",
      tone: "info",
      type: "run",
    },
    {
      id: `${spec.id}-event-3`,
      campaignId: spec.id,
      title: "Campaign contract sealed",
      detail:
        "Objective, suite version, search space, and spending limit recorded.",
      time: "1h ago",
      tone: "neutral",
      type: "system",
    },
  ];
  return {
    id: spec.id,
    name: spec.name,
    description: spec.description,
    project: spec.project,
    repository: spec.repository,
    branch: `research/${spec.id}`,
    objective: `Improve task success to ${spec.target}% while preserving permission boundaries and staying within budget.`,
    owner: "Graham Mackie",
    model: "Workspace balanced",
    strategy: spec.strategy,
    suiteId: spec.suiteId,
    status: spec.status,
    trialLimit: spec.limit,
    budgetUsd: spec.budget,
    spentUsd: Number(candidates.reduce((s, c) => s + c.costUsd, 0).toFixed(2)),
    baselineScore: spec.scores[0] ?? 0,
    bestScore: best,
    targetScore: spec.target,
    candidates,
    stages: stagesForStatus(spec.status),
    lastActivity: spec.activity,
    startedAt: "2026-12-06T20:00:00.000Z",
    elapsed: spec.elapsed,
    confirmationStatus:
      spec.status === "review"
        ? "pending"
        : spec.status === "completed"
          ? "passed"
          : "not_requested",
    events,
    tags: [spec.project, spec.strategy],
  };
}

export const seedCampaigns: Campaign[] = [
  campaign({
    id: "repo-navigator",
    name: "Repository navigator",
    description:
      "Help agents find the right repository, owner, and environment on the first try.",
    project: "Developer experience",
    repository: "gmackie/atlas",
    suiteId: "repository-resolution",
    status: "running",
    scores: [
      62.5, 64.6, 66.7, 62.5, 70.8, 70.8, 75, 72.9, 79.2, 81.3, 77.1, 85.4,
      87.5, 89.6, 91.7,
    ],
    budget: 30,
    limit: 24,
    target: 94,
    strategy: "GEPA",
    elapsed: "1h 24m",
    activity: "2m ago",
  }),
  campaign({
    id: "support-agent",
    name: "Support resolution agent",
    description:
      "Improve policy-grounded answers and recognize when a human needs to step in.",
    project: "Customer experience",
    repository: "gmackie/agent-sdlc",
    suiteId: "support-resolution",
    status: "review",
    scores: [72.5, 75, 78.3, 76.7, 82.5, 85, 88.3, 90.8, 92.5],
    budget: 25,
    limit: 16,
    target: 90,
    strategy: "Prompt search",
    elapsed: "2h 06m",
    activity: "6m ago",
  }),
  campaign({
    id: "context-compression",
    name: "MCP response shaping",
    description:
      "Reduce context consumption without losing the facts an agent needs.",
    project: "Agent experience",
    repository: "gmackie/commons-ai",
    suiteId: "context-efficiency",
    status: "running",
    scores: [68.8, 73.4, 76.6, 75, 81.3, 84.4, 87.5],
    budget: 20,
    limit: 20,
    target: 92,
    strategy: "GEPA",
    elapsed: "42m",
    activity: "4m ago",
  }),
  campaign({
    id: "coding-recovery",
    name: "Coding agent recovery",
    description:
      "Recover from failing tools and builds while keeping changes small.",
    project: "Engineering systems",
    repository: "gmackie/bob",
    suiteId: "code-recovery",
    status: "paused",
    scores: [58.3, 62.5, 66.7, 64.6, 68.8, 70.8],
    budget: 4,
    limit: 18,
    target: 85,
    strategy: "Bounded search",
    elapsed: "56m",
    activity: "14m ago",
  }),
  campaign({
    id: "tool-selection",
    name: "Tool selection policy",
    description:
      "Choose the smallest useful tool response and stop unnecessary lookups.",
    project: "Agent experience",
    repository: "gmackie/commons-ai",
    suiteId: "context-efficiency",
    status: "completed",
    scores: [76.6, 81.3, 84.4, 87.5, 90.6, 89.1, 93.8, 95.3],
    budget: 15,
    limit: 12,
    target: 94,
    strategy: "Bounded search",
    elapsed: "48m",
    activity: "1h ago",
  }),
  campaign({
    id: "change-risk",
    name: "Change risk classification",
    description:
      "Assess the affected surface of a change before selecting verification work.",
    project: "Engineering systems",
    repository: "gmackie/verify",
    suiteId: "code-recovery",
    status: "draft",
    scores: [],
    budget: 20,
    limit: 20,
    target: 90,
    strategy: "Prompt search",
    elapsed: "Not started",
    activity: "32m ago",
  }),
];

export const seedConnections: ConnectionData[] = [
  {
    id: "braintrust",
    name: "Braintrust",
    category: "Experiment analysis",
    description:
      "Explore scored runs, compare experiments, and share curated evidence with your team.",
    icon: "brain",
    status: "needs_setup",
    role: "Experiment destination",
    docsUrl: "https://www.braintrust.dev/docs",
    capabilities: [
      "Explicit baselines",
      "Per-case scores",
      "Source provenance",
    ],
    color: "#7959c5",
    setupFields: [
      {
        id: "project",
        label: "Project name",
        placeholder: "agent-research",
        required: true,
      },
      {
        id: "region",
        label: "API origin",
        placeholder: "https://api.braintrust.dev",
        required: true,
      },
    ],
  },
  {
    id: "gepa",
    name: "GEPA",
    category: "Search strategy",
    description:
      "Use reflective feedback to propose and compare prompt candidates.",
    icon: "sparkle",
    status: "available",
    role: "Candidate proposer",
    capabilities: [
      "Reflective mutation",
      "Selection split",
      "Bounded proposals",
    ],
    color: "#dd783e",
    setupFields: [
      {
        id: "supervisor",
        label: "Supervisor endpoint",
        placeholder: "https://research.example.com/gepa",
        required: true,
      },
      {
        id: "model",
        label: "Proposer model alias",
        placeholder: "workspace-balanced",
        required: true,
      },
    ],
  },
  {
    id: "promptfoo",
    name: "Promptfoo",
    category: "Evaluation",
    description:
      "Run versioned assertion suites with reproducible evaluator configuration.",
    icon: "test",
    status: "available",
    role: "Evaluation adapter",
    docsUrl: "https://www.promptfoo.dev/docs/intro/",
    capabilities: ["Assertion suites", "Pinned runner", "Result normalization"],
    color: "#4c8f78",
    setupFields: [
      {
        id: "bundle",
        label: "Evaluator bundle",
        placeholder: "r2://evaluators/support-v2",
        required: true,
      },
    ],
  },
  {
    id: "verify",
    name: "Verify",
    category: "Independent confirmation",
    description:
      "Confirm a selected candidate against a sealed suite before release eligibility.",
    icon: "shield",
    status: "needs_setup",
    role: "Confirmation authority",
    capabilities: [
      "Independent holdout",
      "Signed receipts",
      "Exact artifact identity",
    ],
    color: "#5379b2",
    setupFields: [
      {
        id: "issuer",
        label: "Receipt issuer",
        placeholder: "https://verify.example.com",
        required: true,
      },
      {
        id: "suite",
        label: "Confirmation suite",
        placeholder: "support-confirmation-v2",
        required: true,
      },
    ],
  },
  {
    id: "flightdeck",
    name: "Flightdeck",
    category: "Delivery",
    description:
      "Hand off a verified artifact to a flight plan with explicit clearance between stages.",
    icon: "airplane",
    status: "needs_setup",
    role: "Deployment handoff",
    capabilities: ["Flight plans", "Artifact handoff", "Clearance gates"],
    color: "#4b86a2",
    setupFields: [
      {
        id: "endpoint",
        label: "Delivery endpoint",
        placeholder: "https://flightdeck.example.com",
        required: true,
      },
      {
        id: "plan",
        label: "Flight plan",
        placeholder: "agent-policy-rollout",
        required: true,
      },
    ],
  },
  {
    id: "nathan",
    name: "Nathan",
    category: "Identity",
    description:
      "Authorize people and agents with workspace roles and resource-scoped grants.",
    icon: "key",
    status: "needs_setup",
    role: "Workspace identity",
    capabilities: ["MCP authorization", "People and groups", "Scoped grants"],
    color: "#8c6c8f",
    setupFields: [
      {
        id: "resource",
        label: "MCP resource URL",
        placeholder: "https://autoresearch.gmac.io/mcp",
        required: true,
      },
      {
        id: "application",
        label: "Application ID",
        placeholder: "autoresearch",
        required: true,
      },
    ],
  },
  {
    id: "compute",
    name: "Remote executor",
    category: "Execution",
    description:
      "Run candidate work in an isolated environment with explicit time and cost limits.",
    icon: "cpu",
    status: "needs_setup",
    role: "Isolated compute",
    capabilities: ["Attempt identity", "Cancellation", "Cost reconciliation"],
    color: "#78858c",
    setupFields: [
      {
        id: "executor",
        label: "Executor origin",
        placeholder: "https://compute.example.com",
        required: true,
      },
      {
        id: "environment",
        label: "Environment alias",
        placeholder: "agent-sandbox-v1",
        required: true,
      },
    ],
  },
];

export const seedRuns: RunTrace[] = seedCampaigns
  .filter((c) => c.candidates.length)
  .flatMap((c, ci) =>
    c.candidates.slice(-2).map((candidate, i) => {
      const failed = ci === 3 && i === 0;
      const running = ci === 0 && i === 1;
      const status = failed ? "failed" : running ? "running" : "completed";
      const steps: RunTrace["steps"] = [
        {
          id: "reserve",
          name: "Reserve evaluation budget",
          type: "system",
          status: "success",
          durationMs: 42,
          input: { limitUsd: 0.9, attempt: candidate.id },
          output: { reservation: "sample-reservation", status: "reserved" },
          timestamp: "00:00.000",
        },
        {
          id: "propose",
          name: "Propose a bounded mutation",
          type: "model",
          status: "success",
          durationMs: 1420,
          tokens: 1248,
          input: {
            hypothesis: candidate.hypothesis,
            mutablePath: "instructions/retrieval.md",
          },
          output: { candidate: candidate.id, changes: candidate.changes },
          timestamp: "00:00.042",
        },
        {
          id: "lookup",
          name: "catalog.search",
          type: "tool",
          status: failed ? "error" : "success",
          durationMs: failed ? 30000 : 384,
          input: {
            query: "payments API owner",
            environment: "staging",
            fields: ["id", "name", "owner", "repository"],
          },
          output: failed
            ? { error: "upstream_timeout", retryable: true }
            : {
                items: [
                  {
                    id: "svc-payments",
                    name: "Payments API",
                    owner: "Payments Platform",
                  },
                ],
                nextCursor: "page-2",
              },
          message: failed
            ? "Tool deadline exceeded. The result is an infrastructure failure, not an incorrect model answer."
            : "Requested fields only; full catalog documents remain outside context.",
          timestamp: "00:01.462",
        },
        {
          id: "follow",
          name: "catalog.search · next page",
          type: "tool",
          status: failed ? "pending" : "success",
          durationMs: failed ? 0 : 312,
          input: {
            cursor: "page-2",
            fields: ["id", "name", "owner", "repository"],
          },
          output: { items: [], nextCursor: null },
          timestamp: "00:01.846",
        },
        {
          id: "answer",
          name: "Compose structured answer",
          type: "model",
          status: failed ? "pending" : running ? "running" : "success",
          durationMs: failed ? 0 : 986,
          tokens: 832,
          input: {
            matches: 1,
            requiredFields: ["owner", "repository", "environment"],
          },
          output:
            running || failed
              ? undefined
              : {
                  owner: "Payments Platform",
                  repository: "commerce/apps/payments",
                  environment: "staging",
                },
          timestamp: "00:02.158",
        },
        {
          id: "grade",
          name: "Score against frozen evaluator",
          type: "grader",
          status: running || failed ? "pending" : "success",
          durationMs: running || failed ? 0 : 228,
          input: {
            suiteVersion: seedSuites.find((s) => s.id === c.suiteId)?.version,
            candidate: candidate.id,
          },
          output:
            running || failed
              ? undefined
              : {
                  score: candidate.score,
                  criticalViolations: 0,
                  evidence: "sample-evidence-record",
                },
          timestamp: "00:03.144",
        },
      ];
      return {
        id: `run-${ci + 1}-${i + 1}`,
        campaignId: c.id,
        campaignName: c.name,
        candidateId: candidate.id,
        iteration: candidate.iteration,
        status,
        startedAt: i ? "2m ago" : "8m ago",
        durationMs: steps.reduce((n, s) => n + s.durationMs, 0),
        costUsd: candidate.costUsd,
        model: c.model,
        steps,
        tokens: 2080,
        result: failed
          ? "Infrastructure failure"
          : running
            ? "Waiting for model output"
            : `${candidate.score}% task success`,
      };
    }),
  );

export function loadCampaigns(): Campaign[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (
      saved?.version === 1 &&
      Array.isArray(saved.campaigns) &&
      saved.campaigns.length > 0 &&
      saved.campaigns.every(
        (c: Campaign) =>
          typeof c.id === "string" &&
          Array.isArray(c.candidates) &&
          Array.isArray(c.stages) &&
          Array.isArray(c.events),
      )
    )
      return saved.campaigns;
  } catch {
    /* An unavailable or outdated local draft must not block the prototype. */
  }
  return structuredClone(seedCampaigns);
}
