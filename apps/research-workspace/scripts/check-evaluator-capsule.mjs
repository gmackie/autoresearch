import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extractEvaluatorCapsule, LEGACY_HARNESS_DIGEST } from './extract-evaluator-capsule.mjs';
import { evaluatorEnvironment } from '../backend/evaluators/owned-retrieval-v1.mjs';

const source = await readFile(new URL('./fixtures/runtime-before-system-links.mjs', import.meta.url), 'utf8');
const actual = await readFile(new URL('../backend/evaluators/owned-retrieval-v1.mjs', import.meta.url), 'utf8');
const recorded = JSON.parse(await readFile(new URL('../backend/evaluators/owned-retrieval-v1.json', import.meta.url), 'utf8'));
const reproduced = extractEvaluatorCapsule(source);
assert.equal(actual, reproduced.capsule, 'The evaluator must reproduce exactly from its recorded deployed source ranges.');
assert.deepEqual(recorded, reproduced.manifest, 'Evaluator provenance must match the exact dependency closure.');
assert.equal((await evaluatorEnvironment()).harnessDigest, LEGACY_HARNESS_DIGEST, 'The unbundled evaluator must retain the deployed environment.');
assert.throws(() => extractEvaluatorCapsule(source + '\n'), /not the pinned deployed Worker/);
console.log(JSON.stringify({ ok: true, declarations: recorded.declarations.length, bytes: recorded.bytes, capsuleDigest: recorded.capsuleDigest, harnessDigest: LEGACY_HARNESS_DIGEST, checks: ['exact deployed source hash', 'verbatim dependency closure reproduction', 'no unresolved execution or network globals', 'Node evaluator identity'] }));
