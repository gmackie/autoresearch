import { authenticate } from "./auth.js";
import { handleApi, json } from "./api.js";
import { handleMcp } from "./mcp.js";
import { serveStatic } from "./static.js";
import { platformError } from "./errors.js";
import { consumeDispatch } from "./runtime/workflow.js";
import type { DispatchMessage, Env } from "./env.js";
export { CampaignCoordinator } from "./runtime/campaign.js";
export { BudgetCoordinator } from "./runtime/budget.js";
export { CampaignWorkflow } from "./runtime/workflow.js";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const principal = await authenticate(request, env);
      const path = new URL(request.url).pathname;
      if (path.startsWith("/api/")) return await handleApi(request, env, principal);
      if (path === "/mcp") return await handleMcp(request, env);
      if (path === "/health") return json({ status: "ok", component: "autoresearch", evidenceMode: "fixture" });
      if (request.method === "GET" || request.method === "HEAD") return serveStatic(path);
      return json({ error: { code: "method_not_allowed", message: "Method is not allowed." } }, 405);
    } catch (error) {
      const failure = platformError(error);
      return json({ error: { code: failure.code, message: failure.message } }, failure.status);
    }
  },
  async queue(batch: MessageBatch<DispatchMessage>, env: Env): Promise<void> { await consumeDispatch(batch, env); },
} satisfies ExportedHandler<Env, DispatchMessage>;
