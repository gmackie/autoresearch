/** Bundle application code while preserving the deployed evaluator as an external ES module. */
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export const EVALUATOR_MODULE = 'evaluators/owned-retrieval-v1.mjs';
export const EXPECTED_HARNESS_DIGEST = 'sha256:1f451c65032481b2538e80fc6ab9fffff57fee28c685b3b01ff6aca07d0bdba0';
const sourcePath = join(projectRoot, 'backend', EVALUATOR_MODULE);
const sha256 = value => `sha256:${createHash('sha256').update(value).digest('hex')}`;

export async function buildBackendModules({ entryPoint = join(projectRoot, 'backend/worker.js'), outdir = join(projectRoot, 'dist/runtime'), minify = true, external = ['cloudflare:workers'], plugins = [] } = {}) {
  outdir = resolve(outdir);
  const capsule = await readFile(sourcePath, 'utf8');
  const provenance = JSON.parse(await readFile(sourcePath.replace(/\.mjs$/, '.json'), 'utf8'));
  if (sha256(capsule) !== provenance.capsuleDigest || provenance.harnessDigest !== EXPECTED_HARNESS_DIGEST) throw new Error('The immutable evaluator capsule differs from its provenance.');
  const evaluator = await import(pathToFileURL(sourcePath).href);
  if ((await evaluator.evaluatorEnvironment()).harnessDigest !== EXPECTED_HARNESS_DIGEST) throw new Error('The evaluator source no longer computes the deployed harness identity.');
  const bundle = await build({
    entryPoints: [resolve(entryPoint)], outfile: join(outdir, 'worker.js'),
    bundle: true, write: false, minify, format: 'esm', platform: 'browser',
    target: 'es2022', external, metafile: true,
    plugins: [{ name: 'immutable-evaluator', setup(builder) {
      builder.onResolve({ filter: /owned-retrieval-v1\.mjs$/ }, args => {
        if (resolve(args.resolveDir, args.path) !== sourcePath) throw new Error('Unexpected evaluator module location.');
        return { path: `./${EVALUATOR_MODULE}`, external: true };
      });
    } }, ...plugins],
  });
  if (Object.keys(bundle.metafile.inputs).some(path => resolve(path) === sourcePath)) throw new Error('The evaluator was bundled into application code.');
  const script = bundle.outputFiles[0].text;
  const modules = [
    { type: 'ESModule', path: join(outdir, 'worker.js'), contents: script },
    { type: 'ESModule', path: join(outdir, EVALUATOR_MODULE), contents: capsule },
  ];
  const manifest = {
    schema: 'autoresearch.runtime-build.v1', entrypoint: 'worker.js',
    modules: modules.map((module, index) => ({ name: index === 0 ? 'worker.js' : EVALUATOR_MODULE, type: module.type, bytes: Buffer.byteLength(module.contents), digest: sha256(module.contents) })),
    evaluator: { module: EVALUATOR_MODULE, capsuleDigest: provenance.capsuleDigest, harnessDigest: EXPECTED_HARNESS_DIGEST, sourceWorkerDigest: provenance.sourceWorkerDigest, sourceCommit: provenance.sourceCommit },
  };
  return { script, modules, modulesRoot: outdir, manifest };
}

export async function writeBackendModules(result) {
  for (const module of result.modules) { await mkdir(dirname(module.path), { recursive: true }); await writeFile(module.path, module.contents); }
  const manifestPath = join(result.modulesRoot, 'manifest.json');
  await writeFile(manifestPath, JSON.stringify(result.manifest, null, 2) + '\n');
  return { directory: result.modulesRoot, manifestPath, ...result.manifest };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await writeBackendModules(await buildBackendModules())));
}
