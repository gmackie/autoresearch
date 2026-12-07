#!/usr/bin/env node
/** Linux sandbox entrypoint. Inputs/configs come from a trusted evaluator supervisor. */
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const PROMPTFOO_VERSION = "0.127.0";
const here = dirname(fileURLToPath(import.meta.url));

async function trustedFile(root, path, digest) {
  if (!root || typeof path !== "string" || isAbsolute(path) || !/^sha256:[a-f0-9]{64}$/.test(digest)) throw Error("Invalid sealed input identity");
  const actualRoot = await realpath(root);
  const actualPath = await realpath(resolve(actualRoot, path));
  const part = relative(actualRoot, actualPath);
  if (part === ".." || part.startsWith(".." + sep) || isAbsolute(part)) throw Error("Input escaped the installed artifact root");
  const info = await stat(actualPath);
  if (!info.isFile() || info.size > 10_000_000) throw Error("Invalid input file size");
  const content = await readFile(actualPath);
  if (`sha256:${createHash("sha256").update(content).digest("hex")}` !== digest) throw Error("Input bytes changed after sealing");
  return { path: actualPath, content };
}

export async function runPromptfoo(job, environment = process.env) {
  if (process.platform === "win32") throw Error("This runner requires a Linux or Unix sandbox process group");
  if (job?.protocol !== "autoresearch.promptfoo.v1" || !["fixture", "live"].includes(job.mode)) throw Error("Unsupported Promptfoo job protocol");
  if (!Number.isInteger(job.timeoutMs) || job.timeoutMs < 1 || job.timeoutMs > 900_000) throw Error("Invalid execution deadline");
  if (!Number.isInteger(job.maxConcurrency) || job.maxConcurrency < 1 || job.maxConcurrency > 16) throw Error("Invalid concurrency bound");
  if (job.mode === "live" && (!environment.AUTORESEARCH_MODEL_GATEWAY_URL || !environment.AUTORESEARCH_MODEL_GATEWAY_TOKEN)) throw Error("Live evaluations require the budget-enforcing model gateway");
  const packageRoot = join(here, "promptfoo", "node_modules", "promptfoo");
  const pkg = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"));
  if (pkg.version !== PROMPTFOO_VERSION) throw Error("Install the locked Promptfoo version");
  const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin.promptfoo;
  if (typeof bin !== "string") throw Error("Promptfoo has no CLI entrypoint");
  const config = await trustedFile(environment.AUTORESEARCH_EVALUATOR_ROOT, job.configPath, job.configDigest);
  const prompt = await trustedFile(environment.AUTORESEARCH_CANDIDATE_ROOT, job.promptPath, job.promptDigest);
  const temporary = await mkdtemp(join(tmpdir(), "autoresearch-promptfoo-"));
  try {
    // Copy the hashed prompt bytes so a writable candidate mount cannot race the CLI read.
    const promptPath = join(temporary, "candidate.txt");
    await writeFile(promptPath, prompt.content, { flag: "wx", mode: 0o400 });
    const outputPath = join(temporary, "output.json");
    const childEnvironment = {
      PATH: environment.PATH ?? "", CI: "true", NO_COLOR: "1",
      PROMPTFOO_CONFIG_DIR: join(temporary, "config"),
      PROMPTFOO_DISABLE_TELEMETRY: "true", PROMPTFOO_DISABLE_REMOTE_GENERATION: "true",
      PROMPTFOO_FAILED_TEST_EXIT_CODE: "100",
      ...(environment.AUTORESEARCH_MODEL_GATEWAY_URL ? { AUTORESEARCH_MODEL_GATEWAY_URL: environment.AUTORESEARCH_MODEL_GATEWAY_URL } : {}),
      ...(environment.AUTORESEARCH_MODEL_GATEWAY_TOKEN ? { AUTORESEARCH_MODEL_GATEWAY_TOKEN: environment.AUTORESEARCH_MODEL_GATEWAY_TOKEN } : {}),
    };
    const args = [join(packageRoot, bin), "eval", "--config", config.path, "--prompts", promptPath, "--output", outputPath,
      "--no-cache", "--no-write", "--no-share", "--no-progress-bar", "--no-table", "--max-concurrency", String(job.maxConcurrency)];
    const child = spawn(process.execPath, args, { cwd: temporary, env: childEnvironment, detached: true, shell: false, stdio: ["ignore", "ignore", "ignore"] });
    let timedOut = false;
    let killTimer;
    const killGroup = (signal) => { if (child.pid) { try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== "ESRCH") throw error; } } };
    const timer = setTimeout(() => { timedOut = true; killGroup("SIGTERM"); killTimer = setTimeout(() => killGroup("SIGKILL"), 2_000); }, job.timeoutMs);
    let exitCode;
    try {
      exitCode = await new Promise((resolveExit, reject) => { child.once("error", reject); child.once("close", (code) => resolveExit(code)); });
    } finally {
      clearTimeout(timer); if (killTimer) clearTimeout(killTimer); killGroup("SIGKILL");
    }
    if (timedOut) return { protocol: job.protocol, status: "unknown", reason: "deadline", costStatus: "uncertain" };
    if (exitCode !== 0 && exitCode !== 100) return { protocol: job.protocol, status: "failed", exitCode, costStatus: "uncertain" };
    const outputInfo = await stat(outputPath);
    if (outputInfo.size > 20_000_000) throw Error("Promptfoo output exceeded the evidence limit");
    const output = JSON.parse(await readFile(outputPath, "utf8"));
    // Full output belongs only in the trusted evaluator lane; normalize before search export.
    return { protocol: job.protocol, status: "completed", exitCode, promptfooVersion: PROMPTFOO_VERSION, costStatus: "requires_ledger_reconciliation", output };
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

async function main() {
  try {
    const inputPath = process.argv[2];
    if (!inputPath || (await stat(inputPath)).size > 100_000) throw Error("Supply a bounded job JSON file");
    const result = await runPromptfoo(JSON.parse(await readFile(inputPath, "utf8")));
    process.stdout.write(JSON.stringify(result) + "\n");
    if (result.status !== "completed") process.exitCode = 1;
  } catch {
    process.stdout.write(JSON.stringify({ protocol: "autoresearch.promptfoo.v1", status: "failed", reason: "invalid_job_or_runner", costStatus: "uncertain" }) + "\n");
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
