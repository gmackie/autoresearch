import { Miniflare } from "miniflare";
import { loadAndParseConfig } from "@cloudflare/config";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export async function createLocalRuntime({ port = 0, persist = false, localAuth = true } = {}) {
  const root = resolve(import.meta.dirname, "..");
  const loaded = await loadAndParseConfig(resolve(root, "cloudflare.config.ts"), { isPreview: false, mode: "development" });
  if (!loaded.result.success) throw loaded.result.error;
  const { entrypoint, ...config } = loaded.result.data.worker;
  const runtime = new Miniflare({
    host: "127.0.0.1", port, cf: false,
    ...(persist ? { resourcePersistencePath: resolve(root, ".cloudflare/local") } : {}),
    workers: [{ config: { ...config,
      manifest: { mainModule: "worker.js", modulesRoot: resolve(root, "dist"), modules: { "worker.js": { type: "esm", contents: await readFile(resolve(root, "dist/worker.js"), "utf8") } } },
      env: { ...config.env, ENVIRONMENT: { type: "text", value: localAuth ? "local" : "production" }, DEV_AUTH: { type: "text", value: localAuth ? "local-only" : "" }, OWNER_EMAIL: { type: "text", value: "local@localhost" } },
    } }],
  });
  await runtime.ready;
  const db = await runtime.getD1Database("PROJECTIONS");
  const sql = await readFile(resolve(root, "migrations/0001_projections.sql"), "utf8");
  for (const statement of sql.split(";").map((s) => s.trim()).filter(Boolean)) await db.prepare(statement).run();
  return runtime;
}
