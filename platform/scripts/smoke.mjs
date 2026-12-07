import { strict as assert } from "node:assert";
import { createLocalRuntime } from "./local-runtime.mjs";
const runtime = await createLocalRuntime();
try {
  const origin = (await runtime.ready).origin;
  const call = async (path, options = {}) => {
    const response = await fetch(`${origin}${path}`, options);
    const body = await response.json();
    return { response, body };
  };
  const created = await call("/api/campaigns", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "pipeline-smoke-v1" }, body: JSON.stringify({ name: "Atlas pipeline smoke", suiteId: "atlas-fixture-v1", strategy: "bounded-policy", budgetUsd: 0, maxTrials: 5 }) });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  const id = created.body.id;
  const started = await call(`/api/campaigns/${id}/start`, { method: "POST" });
  assert.equal(started.response.status, 200, JSON.stringify(started.body));
  let state;
  for (let index = 0; index < 100; index++) {
    state = (await call(`/api/campaigns/${id}`)).body;
    if (["completed", "failed", "cancelled"].includes(state.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.equal(state.status, "completed", JSON.stringify(state));
  assert.deepEqual(state.evidence.map((e) => e.metrics.successes), [2, 3, 4, 5, 8]);
  assert.equal(state.budget.spentMicrousd, 0);
  assert.equal(state.confirmation.status, "not_requested");
  assert.equal(state.release.status, "not_requested");
  const artifact = await call(`/api/evidence/${state.evidence.at(-1).digest}`);
  assert.equal(artifact.body.digest, state.evidence.at(-1).digest);
  const confirmation = await call(`/api/campaigns/${id}/confirm`, { method: "POST" });
  assert.equal(confirmation.response.status, 409, JSON.stringify(confirmation.body));
  const crossOrigin = await call(`/api/campaigns/${id}/cancel`, { method: "POST", headers: { Origin: "https://other.example" } });
  assert.equal(crossOrigin.response.status, 403);
  const mcp = await call("/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } }) });
  assert.equal(mcp.body.result.serverInfo.name, "autoresearch");
  console.log(JSON.stringify({ status: "passed", campaignId: id, successes: state.evidence.map((e) => e.metrics.successes), caseCount: 8, providerSpendMicrousd: 0, canonicalEvidence: state.evidence.length, confirmationRejected: confirmation.response.status, crossOriginRejected: crossOrigin.response.status, mcpInitialized: true }, null, 2));
} finally { await runtime.dispose(); }
