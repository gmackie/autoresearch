#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runPromptfoo } from "./promptfoo_runner.mjs";

const root = fileURLToPath(new URL("./promptfoo/fixtures/", import.meta.url));
const digest = async (name) => `sha256:${createHash("sha256").update(await readFile(new URL(`./promptfoo/fixtures/${name}`, import.meta.url))).digest("hex")}`;
const job = {
  protocol: "autoresearch.promptfoo.v1", mode: "fixture", timeoutMs: 30_000, maxConcurrency: 1,
  configPath: "config.json", configDigest: await digest("config.json"), promptPath: "prompt.txt", promptDigest: await digest("prompt.txt"),
};
const result = await runPromptfoo(job, { PATH: process.env.PATH, AUTORESEARCH_EVALUATOR_ROOT: root, AUTORESEARCH_CANDIDATE_ROOT: root });
assert.equal(result.status, "completed", JSON.stringify(result));
assert.equal(result.promptfooVersion, "0.127.0");
assert.equal(result.exitCode, 100, "The intentional assertion failure must be retained");
assert.equal(result.output.results.version, 3);
assert.equal(result.output.results.stats.successes, 1);
assert.equal(result.output.results.stats.failures, 1);
assert.equal(result.output.results.stats.errors, 0);
assert.equal(result.output.results.results.length, 2);
assert.deepEqual(result.output.results.results.map((row) => row.testCase.metadata.autoresearchCaseId).sort(), ["fixture-fail", "fixture-pass"]);
process.stdout.write(JSON.stringify(process.argv.includes("--export") ? result.output : { provider: "promptfoo", version: result.promptfooVersion, mode: "fixture", providerCalls: 0, passed: 1, failed: 1, errors: 0, exitCode: result.exitCode, releaseEligible: false }) + "\n");
