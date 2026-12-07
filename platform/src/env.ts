import type { CampaignCoordinator } from "./runtime/campaign.js";
import type { BudgetCoordinator } from "./runtime/budget.js";

export interface DispatchMessage {
  readonly version: "autoresearch.dispatch.v1";
  readonly campaignId: string;
  readonly workflowId: string;
}

export interface CampaignWorkflowParams {
  readonly campaignId: string;
  readonly bootstrap?: { readonly name: string; readonly maxTrials: number; readonly enqueue?: boolean };
}

export interface Env {
  CAMPAIGNS: DurableObjectNamespace<CampaignCoordinator>;
  BUDGETS: DurableObjectNamespace<BudgetCoordinator>;
  EVIDENCE: R2Bucket;
  PROJECTIONS: D1Database;
  DISPATCH: Queue<DispatchMessage>;
  CAMPAIGN_WORKFLOW: Workflow<CampaignWorkflowParams>;
  ENVIRONMENT: "local" | "production";
  OWNER_EMAIL: string;
  ACCESS_ISSUER: string;
  ACCESS_AUDIENCE: string;
  DEV_AUTH?: string;
  ACCOUNT_BUDGET_MICROUSD: string;
  BRAINTRUST_API_KEY?: string;
  BRAINTRUST_PROJECT_ID?: string;
  BRAINTRUST_API_URL?: string;
  BRAINTRUST_ORGANIZATION?: string;
  NATHAN_ISSUER?: string;
  VERIFY_ISSUER?: string;
  VERIFY_AUDIENCE?: string;
  VERIFY_PUBLIC_KEYS_JSON?: string;
  EXECUTOR_ENDPOINT?: string;
  EXECUTOR_TOKEN?: string;
}
