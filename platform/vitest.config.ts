import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/domain*.test.ts", "tests/adapters*.test.ts", "tests/unit*.test.ts"],
    environment: "node",
    testTimeout: 15_000,
  },
});
