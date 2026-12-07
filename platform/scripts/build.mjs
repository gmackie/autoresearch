import { build } from "esbuild";
import { readdir, readFile, mkdir, writeFile, copyFile } from "node:fs/promises";
import { resolve, relative, extname } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { loadAndParseConfig } from "@cloudflare/config";
import { cleanBuildOutputDir, getWorkerBundleDir, writeWorkerConfig, writeRootConfig, readBuildOutput } from "@cloudflare/build-output-utils";

const root = resolve(import.meta.dirname, "..");
const hash = (value) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const allFiles = async (path) => (await Promise.all((await readdir(path, { withFileTypes: true })).map((entry) => entry.isDirectory() ? allFiles(resolve(path, entry.name)) : [resolve(path, entry.name)]))).flat();
const domainSources = await Promise.all((await allFiles(resolve(root, "src/domain"))).sort().map(async (file) => [relative(root, file), hash(await readFile(file))]));
const info = {
  revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  dirty: execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim().length > 0,
  evaluatorDigest: hash(JSON.stringify(domainSources)),
  environmentDigest: hash(await readFile(resolve(root, "package-lock.json"))),
  builtAt: new Date().toISOString(),
};
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json" };
const assets = {};
for (const path of await allFiles(resolve(root, "dist/web"))) {
  if (path.endsWith(".map")) continue;
  const extension = extname(path);
  if (!types[extension]) throw new Error(`Unsupported embedded asset type: ${extension}`);
  assets[`/${relative(resolve(root, "dist/web"), path).replaceAll("\\", "/")}`] = { body: await readFile(path, "utf8"), contentType: types[extension] };
}
await mkdir(resolve(root, "dist"), { recursive: true });
await build({ entryPoints: [resolve(root, "src/index.ts")], outfile: resolve(root, "dist/worker.js"), bundle: true, format: "esm", platform: "neutral", target: "es2024", conditions: ["workerd", "worker", "browser"], mainFields: ["module", "main"], external: ["cloudflare:workers", "node:*"], minify: true, define: { __BUILD_INFO__: JSON.stringify(info), __STATIC_ASSETS__: JSON.stringify(assets) }, sourcemap: false, logLevel: "warning" });
const code = await readFile(resolve(root, "dist/worker.js"));
await writeFile(resolve(root, "dist/build-info.json"), JSON.stringify({ ...info, workerArtifactDigest: hash(code), workerBytes: code.byteLength }, null, 2));
const context = { isPreview: false, mode: "production" };
const parsed = await loadAndParseConfig(resolve(root, "cloudflare.config.ts"), context);
if (!parsed.result.success) throw parsed.result.error;
await cleanBuildOutputDir(root);
const bundle = getWorkerBundleDir(root);
await mkdir(bundle, { recursive: true });
await copyFile(resolve(root, "dist/worker.js"), resolve(bundle, "worker.js"));
await writeWorkerConfig({ root, config: parsed.result.data.worker, manifest: { type: "complete", mainModule: "worker.js", modules: { "worker.js": { type: "esm" } } } });
await writeRootConfig({ root, settings: { accountId: parsed.result.data.accountId }, buildContext: context, producer: { name: "autoresearch", version: "0.1.0" } });
await readBuildOutput(root);
console.log(JSON.stringify({ built: "autoresearch-control-plane", ...info, workerBytes: code.byteLength, workerArtifactDigest: hash(code) }, null, 2));
