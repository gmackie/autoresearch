import { bindings, defineConfig, exports, triggers } from "cf/config";

const worker = "autoresearch-control-plane";
export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  worker: {
    name: worker,
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-12-06",
    compatibilityFlags: ["nodejs_compat"],
    workersDev: false,
    observability: { enabled: true, traces: { enabled: true } },
    env: {
      CAMPAIGNS: bindings.durableObject({ worker, exportName: "CampaignCoordinator" }),
      BUDGETS: bindings.durableObject({ worker, exportName: "BudgetCoordinator" }),
      EVIDENCE: bindings.r2({ name: "autoresearch-evidence" }),
      PROJECTIONS: bindings.d1({ name: "autoresearch-projections" }),
      DISPATCH: bindings.queue({ name: "autoresearch-dispatch" }),
      CAMPAIGN_WORKFLOW: bindings.workflow({ name: "autoresearch-campaign", worker, exportName: "CampaignWorkflow" }),
      ENVIRONMENT: bindings.text("production"),
      OWNER_EMAIL: bindings.text(process.env.AUTORESEARCH_OWNER_EMAIL ?? ""),
      ACCESS_ISSUER: bindings.text(process.env.AUTORESEARCH_ACCESS_ISSUER ?? ""),
      ACCESS_AUDIENCE: bindings.text(process.env.AUTORESEARCH_ACCESS_AUDIENCE ?? ""),
      ACCOUNT_BUDGET_MICROUSD: bindings.text("0"),
    },
    exports: {
      CampaignCoordinator: exports.durableObject({ storage: "sqlite" }),
      BudgetCoordinator: exports.durableObject({ storage: "sqlite" }),
      CampaignWorkflow: exports.workflow({ name: "autoresearch-campaign", concurrency: { limit: 2 }, limits: { steps: 200 } }),
    },
    triggers: [triggers.queue({ name: "autoresearch-dispatch", maxBatchSize: 1, maxBatchTimeout: 1, maxConcurrency: 2, maxRetries: 5, retryDelay: 30, deadLetterQueue: "autoresearch-dispatch-dlq" })],
  },
});
