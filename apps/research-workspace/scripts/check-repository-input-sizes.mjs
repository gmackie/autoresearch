import assert from 'node:assert/strict';
import { repositoryExampleInput, prepareRepositoryInput, assertRepositoryAssignmentSize, REPOSITORY_RUNTIME_LIMITS } from '../backend/repository-inputs.js';
import { createRepositorySnapshot, repositoryTreeIdentity, REPOSITORY_LIMITS } from '../src/repository-contract.js';
import { repositoryFilesForConfiguration } from '../src/repository-search.js';
import { createRepositoryAssignment } from '../runner/protocol.js';
import { OWNED_WORKLOAD } from '../runner/owned-fixtures.js';

// Synthetic boundary inputs count serialized bytes; they are not benchmark results.
const bytes = value => new TextEncoder().encode(JSON.stringify(value)).byteLength;
const utf8Bytes = value => new TextEncoder().encode(value).byteLength;
const original = (await repositoryExampleInput()).input;
const originalFiles = original.source.files.map(({ path, mode, content }) => ({ path, mode, content }));
let checks = 0;
async function check(name, run) { await run(); console.log(`PASS repository input sizing: ${name}`); checks++; }
const tooLarge = pattern => error => error.status === 413 && pattern.test(error.message);
async function inputFor(files, { coordinates = original.domain.coordinates, workload } = {}) {
  const input = structuredClone(original), tree = await repositoryTreeIdentity(files);
  input.source = { repositoryId: original.source.repositoryId, files,
    rawCommit: `tree ${tree.treeOid}\nauthor Size Fixture <size@invalid.test> 1796947200 +0000\ncommitter Size Fixture <size@invalid.test> 1796947200 +0000\n\nRepository input boundary fixture\n` };
  input.definition.repository.allowedPaths = ['src/**'];
  input.domain = { coordinates };
  if (workload) input.workload = workload;
  assert.ok(bytes({ name: 'Size fixture', input, idempotencyKey: 'size-fixture' }) < REPOSITORY_RUNTIME_LIMITS.requestBytes, 'Reproduction must fit the incoming HTTP limit');
  return input;
}
function paddedFiles(totalBytes, extra = [], wide = false) {
  const files = [...structuredClone(originalFiles), ...extra];
  const remaining = totalBytes - files.reduce((sum, file) => sum + utf8Bytes(file.content), 0);
  assert.ok(remaining >= 0 && remaining <= 2 * REPOSITORY_LIMITS.maxFileBytes);
  const first = Math.min(1000000, remaining);
  files.push({ path: 'docs/fixed-a.txt', mode: '100644', content: 'a'.repeat(first) });
  if (remaining > first) files.push({ path: 'docs/fixed-b.txt', mode: '100644', content: 'b'.repeat(remaining - first) });
  if (wide) for (let index = files.length; index < REPOSITORY_LIMITS.maxFiles; index++) {
    files.push({ path: `docs/${'d'.repeat(120)}/${'e'.repeat(120)}/${'f'.repeat(120)}/${String(index).padStart(3, '0')}-${'x'.repeat(120)}.txt`, mode: '100644', content: '' });
  }
  return files;
}

await check('ordinary inputs stay immutable and their exact baseline envelope fits', async () => {
  const input = structuredClone(original), before = JSON.stringify(input);
  const material = await prepareRepositoryInput(input);
  assert.equal(JSON.stringify(input), before);
  assert.equal(REPOSITORY_RUNTIME_LIMITS.documentBytes, 6 * 1024 * 1024);
  assert.equal(REPOSITORY_RUNTIME_LIMITS.maxRuntimeMs, 60000);
  assert.equal(REPOSITORY_RUNTIME_LIMITS.maxAssignmentMs, 300000);
  assert.ok(bytes(material) < REPOSITORY_RUNTIME_LIMITS.documentBytes);
  const jobKey = 'baseline:development:1';
  const assignment = await createRepositoryAssignment({ id: `sizing:${jobKey}`, workspaceId: 'size-workspace', campaignId: 'sizing', trialId: 'baseline', contract: material.contract, candidate: material.baseline, deadline: Date.now() + 60000 });
  assert.equal(assertRepositoryAssignmentSize(assignment, material.fixtures, jobKey), bytes({ assignment, fixtures: material.fixtures, jobKey }));
});

await check('the final envelope guard counts exact UTF-8 bytes at the 3 MiB boundary', async () => {
  const jobKey = 'baseline:development:1', fixtures = {}, assignment = { padding: '' };
  const overhead = bytes({ assignment, fixtures, jobKey });
  assignment.padding = 'x'.repeat(REPOSITORY_RUNTIME_LIMITS.requestBytes - overhead);
  assert.equal(assertRepositoryAssignmentSize(assignment, fixtures, jobKey), REPOSITORY_RUNTIME_LIMITS.requestBytes);
  assignment.padding += 'x';
  assert.throws(() => assertRepositoryAssignmentSize(assignment, fixtures, jobKey), tooLarge(/execution envelope/));
  assignment.padding = assignment.padding.slice(0, -2) + 'é';
  assert.throws(() => assertRepositoryAssignmentSize(assignment, fixtures, jobKey), tooLarge(/execution envelope/));
});

await check('escaped source duplicated in normalized domain and baseline is rejected before persistence', async () => {
  const files = [...structuredClone(originalFiles), ...[0, 1].map(index => ({ path: `src/data-${index}.txt`, mode: '100644', content: '\u0001'.repeat(240000) }))];
  const coordinates = [0, 1].map(index => ({ id: `data-${index}`, path: `src/data-${index}.txt`, alternatives: [{ id: 'empty', content: '' }] }));
  const input = await inputFor(files, { coordinates });
  assert.ok(bytes(input) < 3 * 1024 * 1024);
  await assert.rejects(prepareRepositoryInput(input), tooLarge(/material exceeds the 6 MiB/));
});

await check('individually valid replacements cannot jointly exceed the source capacity', async () => {
  const extra = [0, 1].map(index => ({ path: `src/data-${index}.txt`, mode: '100644', content: 'x'.repeat(50000) }));
  const coordinates = [0, 1].map(index => ({ id: `data-${index}`, path: `src/data-${index}.txt`, alternatives: [{ id: 'larger', content: 'y'.repeat(128000) }] }));
  const input = await inputFor(paddedFiles(2000000, extra), { coordinates });
  assert.ok(2000000 - 50000 + 128000 <= REPOSITORY_LIMITS.maxSourceBytes);
  assert.ok(2000000 - 100000 + 256000 > REPOSITORY_LIMITS.maxSourceBytes);
  await assert.rejects(prepareRepositoryInput(input), tooLarge(/Combined repository alternatives/));
});

await check('a domain whose largest combined source exactly fits remains executable', async () => {
  const extra = [0, 1].map(index => ({ path: `src/data-${index}.txt`, mode: '100644', content: 'x'.repeat(50000) }));
  const coordinates = [0, 1].map(index => ({ id: `data-${index}`, path: `src/data-${index}.txt`, alternatives: [{ id: 'larger', content: 'y'.repeat(128000) }] }));
  const baselineBytes = REPOSITORY_LIMITS.maxSourceBytes - 156000;
  const input = await inputFor(paddedFiles(baselineBytes, extra), { coordinates });
  const material = await prepareRepositoryInput(input);
  const combined = await createRepositorySnapshot({ repositoryId: material.source.repositoryId, files: repositoryFilesForConfiguration(material.source, material.domain, [1, 1]) });
  assert.equal(combined.totalBytes, REPOSITORY_LIMITS.maxSourceBytes);
});

await check('expanded file manifests and private fixtures are included in baseline admission', async () => {
  const workload = structuredClone(OWNED_WORKLOAD);
  for (let index = 0; index < 4; index++) workload.fixtures.development.push({ id: `large-input-${index}`, args: ['x'.repeat(60000)], expected: '' });
  const input = await inputFor(paddedFiles(2000000, [], true), { workload });
  await assert.rejects(prepareRepositoryInput(input), tooLarge(/baseline, contract and private fixtures/));
});

await check('candidate preflight uses escaped JSON size independently of raw source size', async () => {
  const extra = [{ path: 'src/data.txt', mode: '100644', content: 'x' }];
  const coordinates = [{ id: 'data', path: 'src/data.txt', alternatives: [{ id: 'larger-utf8', content: 'y'.repeat(200000) }, { id: 'larger-json', content: '\u0001'.repeat(50000) }] }];
  assert.ok(utf8Bytes(coordinates[0].alternatives[0].content) > utf8Bytes(coordinates[0].alternatives[1].content));
  assert.ok(bytes(coordinates[0].alternatives[0].content) < bytes(coordinates[0].alternatives[1].content));
  const input = await inputFor(paddedFiles(1850000, extra, true), { coordinates });
  await assert.rejects(prepareRepositoryInput(input), tooLarge(/candidate, pinned contract and private fixtures/));
});

console.log(`Repository input sizing: ${checks} scenarios passed.`);
