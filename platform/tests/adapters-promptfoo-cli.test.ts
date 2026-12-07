import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { normalizePromptfooOutput } from "../src/adapters/promptfoo.ts";

const runner = fileURLToPath(new URL("../optimizers/promptfoo_smoke.mjs", import.meta.url));
const installed = existsSync(fileURLToPath(new URL("../optimizers/promptfoo/node_modules/promptfoo/package.json", import.meta.url)));

it.skipIf(!installed)("normalizes actual pinned Promptfoo assertion failures instead of misclassifying their error text", async () => {
  const result = await promisify(execFile)(process.execPath, [runner, "--export"], { timeout: 45_000, maxBuffer: 1_000_000 });
  const observations = normalizePromptfooOutput(JSON.parse(result.stdout), [
    { caseId: "fixture-pass", testIdx: 0, promptIdx: 0, repeatIndex: 0 },
    { caseId: "fixture-fail", testIdx: 1, promptIdx: 0, repeatIndex: 0 },
  ], 100);
  expect(observations.map((row) => row.status)).toEqual(["passed", "failed"]);
  expect(observations.every((row) => row.reportedProviderCostMicros === 0)).toBe(true);
}, 50_000);
