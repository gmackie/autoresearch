/// <reference types="@cloudflare/vitest-plugin/types" />
import { beforeAll } from "vitest";
import { env } from "cloudflare:workers";
import type { Env as RuntimeEnv } from "../src/env.js";

beforeAll(async () => {
  const bindings = env as unknown as RuntimeEnv;
  await bindings.PROJECTIONS.exec("CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, snapshot TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL);");
  await bindings.PROJECTIONS.exec("CREATE TABLE IF NOT EXISTS integration_exports (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, provider TEXT NOT NULL, receipt TEXT NOT NULL, created_at TEXT NOT NULL);");
});
