import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { runControl } from "./services.js";
import { campaignId, CreateCampaignSchema } from "./api.js";
import { verifyMutationOrigin } from "./auth.js";
import type { Env } from "./env.js";

export async function handleMcp(request: Request, env: Env): Promise<Response> {
  verifyMutationOrigin(request);
  const server = new McpServer({ name: "autoresearch", version: "0.1.0" });
  const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
  server.registerTool("campaigns_list", { description: "List private eval campaigns and their actual evidence modes.", annotations: { readOnlyHint: true } }, async () => result(await runControl(env, (c) => c.list())));
  server.registerTool("campaigns_get", { description: "Read a campaign, search evidence, cost ledger, and independent confirmation status.", inputSchema: { id: campaignId }, annotations: { readOnlyHint: true } }, async ({ id }) => result(await runControl(env, (c) => c.get(id))));
  server.registerTool("campaigns_create", { description: "Seal a zero-provider-spend Atlas fixture campaign. Synthetic results cannot confer release eligibility.", inputSchema: { ...CreateCampaignSchema.shape, idempotencyKey: z.string().min(8).max(128) } }, async ({ idempotencyKey, ...input }) => result(await runControl(env, (c) => c.create(input, `mcp:${idempotencyKey}`))));
  server.registerTool("campaigns_control", { description: "Start, pause, resume or cancel the campaign. No deployment or confirmation authority is exposed.", inputSchema: { id: campaignId, action: z.enum(["start", "pause", "resume", "cancel"]) } }, async ({ id, action }) => result(await runControl(env, (c) => c.action(id, action))));
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}
