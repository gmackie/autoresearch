/** Reproduce the immutable evaluator from the exact deployed v1 Worker bytes. */
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import traverseModule from '@babel/traverse';

const traverse = traverseModule.default || traverseModule;
const sha256 = value => `sha256:${createHash('sha256').update(value).digest('hex')}`;
export const DEPLOYED_WORKER_DIGEST = 'sha256:3afed61ce9eb6754d5fb67ec09f7ab0c1ccf3741e74d87796704bc2827443ec4';
export const LEGACY_HARNESS_DIGEST = 'sha256:1f451c65032481b2538e80fc6ab9fffff57fee28c685b3b01ff6aca07d0bdba0';
const ROOTS = Object.freeze({ evaluatorEnvironment: 'Rt', evaluateBenchmarkCandidate: 'Ne', getBenchmarkDatasetManifest: 'Ze', analyzeObservations: 'fa', ownedDataset: 'St' });
const GLOBALS = new Set(['Array', 'Error', 'Infinity', 'JSON', 'Map', 'Math', 'Number', 'Object', 'Promise', 'Set', 'String', 'TextEncoder', 'Uint8Array', 'crypto', 'undefined']);

export function extractEvaluatorCapsule(source) {
  if (sha256(source) !== DEPLOYED_WORKER_DIGEST) throw new Error('The source bytes are not the pinned deployed Worker. Refuse to extract a different implementation.');
  const ast = parse(source, { sourceType: 'module' });
  let program;
  traverse(ast, { Program(path) { program = path; path.stop(); } });
  const selected = new Map(), globals = new Set();
  const visit = name => {
    const binding = program.scope.getBinding(name);
    if (!binding || binding.scope !== program.scope) throw new Error(`Missing top-level evaluator dependency: ${name}`);
    const path = binding.path, node = path.node;
    if (selected.has(node.start)) return;
    if (!['FunctionDeclaration', 'VariableDeclarator', 'ClassDeclaration'].includes(node.type)) throw new Error(`Unsupported evaluator dependency ${name}: ${node.type}`);
    if (!binding.constant) throw new Error(`Evaluator dependency is reassigned: ${name}`);
    selected.set(node.start, { name, path });
    path.traverse({ ReferencedIdentifier(reference) {
      const dependency = reference.scope.getBinding(reference.node.name);
      if (dependency?.scope === program.scope) visit(reference.node.name);
      else if (!dependency) globals.add(reference.node.name);
    } });
  };
  for (const name of Object.values(ROOTS)) visit(name);
  for (const name of globals) if (!GLOBALS.has(name)) throw new Error(`Unexpected evaluator global: ${name}`);
  const declarations = [...selected.values()].sort((a, b) => a.path.node.start - b.path.node.start).map(({ name, path }) => {
    const node = path.node, verbatim = source.slice(node.start, node.end);
    const code = node.type === 'VariableDeclarator' ? `${path.parent.kind} ${verbatim};` : verbatim;
    return { name, type: node.type, start: node.start, end: node.end, sourceDigest: sha256(verbatim), code };
  });
  const header = `/**\n * Immutable owned retrieval evaluator, extracted from deployed Worker ${DEPLOYED_WORKER_DIGEST}.\n * Function declarations and expressions below preserve their original source bytes.\n * Do not format, minify, instrument, or bundle this module. Use scripts/build-backend.mjs.\n * Reproduce with scripts/extract-evaluator-capsule.mjs and the exact source Worker.\n */\n`;
  const exports = Object.entries(ROOTS).map(([name, binding]) => `${binding} as ${name}`).join(', ');
  const capsule = `${header}${declarations.map(item => item.code).join('\n')}\nexport { ${exports} };\n`;
  const manifest = {
    schema: 'autoresearch.evaluator-capsule.v1', name: 'owned-retrieval-v1',
    module: 'backend/evaluators/owned-retrieval-v1.mjs', sourceFixture: 'scripts/fixtures/runtime-before-system-links.mjs',
    sourceWorkerDigest: DEPLOYED_WORKER_DIGEST, sourceCommit: '5f08e1d554210c8788de9fd481dc02d6927cfb1d',
    harnessDigest: LEGACY_HARNESS_DIGEST, capsuleDigest: sha256(capsule), bytes: Buffer.byteLength(capsule),
    roots: ROOTS, globals: [...globals].sort(),
    declarations: declarations.map(({ code, ...record }) => record),
  };
  return { capsule, manifest };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('Usage: node scripts/extract-evaluator-capsule.mjs /path/to/exact-deployed-worker.mjs');
  const source = await readFile(resolve(process.argv[2]), 'utf8');
  const { capsule, manifest } = extractEvaluatorCapsule(source);
  const destination = fileURLToPath(new URL('../backend/evaluators/owned-retrieval-v1.mjs', import.meta.url));
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, capsule);
  await writeFile(destination.replace(/\.mjs$/, '.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify({ path: destination, capsuleDigest: manifest.capsuleDigest, harnessDigest: manifest.harnessDigest, bytes: manifest.bytes, declarations: manifest.declarations.length }));
}
