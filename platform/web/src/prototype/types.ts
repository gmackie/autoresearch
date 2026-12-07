export type CampaignStatus =
  | "draft"
  | "running"
  | "paused"
  | "review"
  | "completed"
  | "cancelled"
  | "failed";
export type CampaignAction =
  | "start"
  | "pause"
  | "resume"
  | "cancel"
  | "confirm"
  | "duplicate";
export type PrototypePage =
  | "overview"
  | "campaigns"
  | "suites"
  | "compare"
  | "traces"
  | "connections";

export interface CaseResult {
  caseId: string;
  title: string;
  slice: string;
  baselinePassed: boolean;
  passed: boolean;
  durationMs: number;
  expected: string;
  actual: string;
}
export interface Candidate {
  id: string;
  iteration: number;
  name: string;
  score: number;
  costUsd: number;
  latencyMs: number;
  disposition: "baseline" | "retained" | "rejected" | "running";
  hypothesis: string;
  changes: { path: string; before: string; after: string }[];
  caseResults: CaseResult[];
  createdAt: string;
  model: string;
  tokens: number;
  parentId?: string;
}
export interface ActivityEvent {
  id: string;
  campaignId?: string;
  candidateId?: string;
  title: string;
  detail: string;
  time: string;
  tone: "success" | "warning" | "info" | "error" | "neutral";
  type: "candidate" | "review" | "budget" | "run" | "suite" | "system";
}
export interface Campaign {
  id: string;
  name: string;
  description: string;
  project: string;
  repository: string;
  branch: string;
  objective: string;
  owner: string;
  model: string;
  strategy: string;
  suiteId: string;
  status: CampaignStatus;
  trialLimit: number;
  budgetUsd: number;
  spentUsd: number;
  baselineScore: number;
  bestScore: number;
  targetScore: number;
  candidates: Candidate[];
  stages: {
    label: string;
    status: "complete" | "active" | "pending" | "blocked";
  }[];
  lastActivity: string;
  startedAt: string;
  elapsed: string;
  confirmationStatus: "not_requested" | "pending" | "held" | "passed";
  events: ActivityEvent[];
  tags: string[];
}
export interface SuiteCase {
  id: string;
  name: string;
  slice: string;
  split: "development" | "selection" | "confirmation";
  input: string;
  expected?: string;
  rubric: string;
  weight: number;
}
export interface EvalSuite {
  id: string;
  name: string;
  description: string;
  version: string;
  caseCount: number;
  developmentCount: number;
  selectionCount: number;
  confirmationCount: number;
  slices: { name: string; count: number; passRate: number }[];
  cases: SuiteCase[];
  updatedAt: string;
  owner: string;
  evaluator: string;
  coverage: number;
  digest: string;
}
export interface TraceStep {
  id: string;
  name: string;
  type: "system" | "model" | "tool" | "grader";
  status: "success" | "running" | "error" | "pending";
  durationMs: number;
  tokens?: number;
  input?: unknown;
  output?: unknown;
  message?: string;
  timestamp: string;
}
export interface RunTrace {
  id: string;
  campaignId: string;
  campaignName: string;
  candidateId: string;
  iteration: number;
  status: "completed" | "running" | "failed" | "cancelled";
  startedAt: string;
  durationMs: number;
  costUsd: number;
  model: string;
  steps: TraceStep[];
  tokens: number;
  result: string;
}
export interface ConnectionData {
  id: string;
  name: string;
  category: string;
  description: string;
  icon: string;
  status: "available" | "needs_setup" | "configured" | "blocked";
  role: string;
  endpoint?: string;
  docsUrl?: string;
  capabilities: string[];
  color: string;
  setupFields: {
    id: string;
    label: string;
    placeholder: string;
    required?: boolean;
  }[];
}
