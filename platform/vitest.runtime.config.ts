import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [cloudflareTest({
    config: "./cloudflare.config.ts",
    miniflare: { bindings: { ENVIRONMENT: "local", DEV_AUTH: "local-only", OWNER_EMAIL: "local@localhost", ACCOUNT_BUDGET_MICROUSD: "1000000" } },
  })],
  test: { include: ["tests/runtime*.test.ts"], setupFiles: ["./tests/runtime-setup.ts"], testTimeout: 30_000, fileParallelism: false },
});
