import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createArtifact, hashArtifact } from '../src/scientific-contract.js';
import { createRepositoryRecipeDefinition } from '../src/repository-recipes.js';
import {
  REPOSITORY_CONTRACT_SCHEMA, REPOSITORY_CANDIDATE_SCHEMA, REPOSITORY_EVIDENCE_SCHEMA,
  createRepositorySnapshot, verifyRepositorySnapshot, repositoryTreeIdentity, repositoryGitOid,
  createRepositoryProfile, createRepositoryWorkload, verifyRepositoryWorkload,
  createRepositoryContract, verifyRepositoryContract, createRepositoryCandidate, verifyRepositoryCandidate,
  createRepositoryEvidence, verifyRepositoryEvidence, aggregateRepositorySamples, hashRepositoryBytes,
} from '../src/repository-contract.js';

let checks = 0;
const check = async (name, run) => { await run(); checks += 1; console.log(`ok ${checks} - ${name}`); };
const clone = value => structuredClone(value);
const hash = await hashArtifact({ evaluator: 'contract-fixture-v1' });
const files = [
  { path: 'src/index.js', mode: '100644', content: 'export function solve(value) { return value; }\n' },
  { path: 'tests/required.test.js', mode: '100644', content: 'protected assertion inventory\n' },
  { path: 'package.json', mode: '100644', content: '{"type":"module"}\n' },
];
const tree = await repositoryTreeIdentity(files);
const rawCommit = `tree ${tree.treeOid}\nauthor Research Fixture <fixture@example.invalid> 0 +0000\ncommitter Research Fixture <fixture@example.invalid> 0 +0000\n\nPinned fixture\n`;
const source = await createRepositorySnapshot({ repositoryId: 'repo-contract-fixture', files, rawCommit });
const fixtureData = { exportName: 'solve', development: [{ id: 'case-one', args: [1], expected: 1 }, { id: 'case-two', args: [2], expected: 3 }], holdout: [{ id: 'sealed-case', args: ['sealed-input'], expected: 'sentinel-holdout-secret' }] };
const workload = await createRepositoryWorkload({ id: 'module-fixture', version: 1, fixtures: fixtureData });
const profile = await createRepositoryProfile({
  id: 'workerd-module-v1', version: 1, runtime: 'workerd-fixture', entrypoint: 'src/index.js', harnessDigest: hash, environmentDigest: hash,
  metrics: [
    { metric: 'test_failures', unit: 'failures', aggregation: 'sum', sampleUnit: 'test' },
    { metric: 'initial_js_gzip_bytes', unit: 'bytes', aggregation: 'sum', sampleUnit: 'asset' },
    { metric: 'flake_rate', unit: 'percent', aggregation: 'ratio', sampleUnit: 'test' },
    { metric: 'api_p95_ms', unit: 'ms', aggregation: 'p95', sampleUnit: 'request' },
    { metric: 'request_error_rate', unit: 'percent', aggregation: 'ratio', sampleUnit: 'request' },
    { metric: 'throughput_rps', unit: 'requests/s', aggregation: 'rate', sampleUnit: 'request' },
  ],
  checks: ['build_passed', 'required_tests_passed', 'test_inventory_preserved', 'mutation_scope_preserved', 'response_equivalence'],
  limits: { timeoutMs: 15000, maxOutputBytes: 65536 },
});
const recipe = createRepositoryRecipeDefinition('custom');
const definition = { ...recipe, repository: { ...recipe.repository, evaluation: { ...recipe.repository.evaluation, repetitions: 2, warmupRuns: 1 }, commands: ['build', 'test', 'evaluate'].map(id => ({ id, argv: ['autoresearch-js', id], cwd: '.' })) }, objectives: [recipe.objectives[0], { id: 'bytes', label: 'Bundle bytes', metric: 'initial_js_gzip_bytes', unit: 'bytes', direction: 'minimize', target: null }] };
const contract = await createRepositoryContract(definition, { source, profile, workload });
const baseline = await createRepositoryCandidate({ contract, parent: source, snapshot: source, trialId: 'baseline' });
const replacement = files.map(file => file.path === 'src/index.js' ? { ...file, content: 'export function solve(value) { return value + 1; }\n' } : file);
const changedSnapshot = await createRepositorySnapshot({ repositoryId: source.repositoryId, files: replacement });
const candidate = await createRepositoryCandidate({ contract, parent: baseline, snapshot: changedSnapshot, trialId: 'candidate-1' });
const emptyLog = await hashRepositoryBytes('');
function evidenceInput(overrides = {}) {
  const commandReceipts = [], observations = [], inventory = [];
  for (const [warmup, count] of [[true, 1], [false, 2]]) for (let repeat = 0; repeat < count; repeat += 1) {
    for (const command of contract.repository.commands) commandReceipts.push({ ...command, repeat, warmup, exitCode: command.id === 'test' ? 1 : 0, stdoutDigest: emptyLog, stderrDigest: emptyLog, startedAt: 1000 + repeat * 100, finishedAt: 1005 + repeat * 100, durationMs: 5 });
    observations.push({ metric: 'initial_js_gzip_bytes', unit: 'bytes', sampleUnit: 'asset', repeat, warmup, samples: [{ id: 'entrypoint', value: warmup ? 999999 : 100 + repeat * 20, status: 'ok' }] });
    if (!warmup) {
      inventory.push({ id: 'case-one', repeat, status: 'passed' }, { id: 'case-two', repeat, status: 'failed' });
      observations.push({ metric: 'test_failures', unit: 'failures', sampleUnit: 'test', repeat, warmup, samples: [{ id: 'case-one', value: 0, status: 'ok' }, { id: 'case-two', value: 1, status: 'failed' }] });
    }
  }
  return { contract, candidate, assignmentId: 'assignment-1', commandReceipts, observations, inventory, checks: {}, usage: { chargedUsd: 0, final: true, wallMs: 15, billingStatus: 'not-metered' }, ...overrides };
}

await check('Git blobs, nested tree and raw commit match independent Git plumbing', async () => {
  for (const file of source.files) assert.equal(file.blobOid, execFileSync('git', ['hash-object', '--stdin'], { input: file.content, encoding: 'utf8' }).trim());
  assert.equal(source.revision, execFileSync('git', ['hash-object', '-t', 'commit', '--stdin'], { input: rawCommit, encoding: 'utf8' }).trim());
  assert.equal(await repositoryGitOid('blob', 'hello\n'), 'ce013625030ba8dba906f756967f9e9ca394464a');
  await verifyRepositorySnapshot(source, { requireCommit: true });
});
await check('source rejects tampered byte hashes, tree, commit and canonical provider manifest', async () => {
  await assert.rejects(createRepositorySnapshot({ repositoryId: source.repositoryId, files: [{ ...files[0], blobOid: 'a'.repeat(40) }] }), /does not match/);
  await assert.rejects(createRepositorySnapshot({ repositoryId: source.repositoryId, files, treeOid: 'a'.repeat(40) }), /tree OID/);
  await assert.rejects(createRepositorySnapshot({ repositoryId: source.repositoryId, files, rawCommit, revision: 'a'.repeat(40) }), /commit OID/);
  await assert.rejects(createRepositorySnapshot({ repositoryId: source.repositoryId, files, providerManifest: { paths: [] }, manifestDigest: hash }), /manifest digest/);
});
await check('provider manifest remains explicitly referenced and caller-resolved identity is checked', async () => {
  const providerSnapshot = await createRepositorySnapshot({ repositoryId: source.repositoryId, files, rawCommit, manifestDigest: hash });
  assert.equal(providerSnapshot.manifestKind, 'provider-reference'); assert.equal(providerSnapshot.contentManifestDigest, source.contentManifestDigest);
  await verifyRepositorySnapshot(providerSnapshot, { expectedSource: { repositoryId: providerSnapshot.repositoryId, revision: providerSnapshot.revision, treeOid: providerSnapshot.treeOid, manifestDigest: hash } });
  await assert.rejects(verifyRepositorySnapshot(providerSnapshot, { expectedSource: { repositoryId: 'other' } }), /caller-authorized/);
});
await check('source forbids symlinks, traversal, duplicate paths, file-directory collisions and hidden credentials', async () => {
  for (const file of [{ ...files[0], mode: '120000' }, { ...files[0], path: '../escape.js' }, { ...files[0], path: '.git/config' }, { ...files[0], content: '\uD800' }]) await assert.rejects(repositoryTreeIdentity([file]));
  await assert.rejects(repositoryTreeIdentity([files[0], files[0]]), /unique/);
  await assert.rejects(repositoryTreeIdentity([{ ...files[0], path: 'src' }, files[0]]), /collision/);
  await assert.rejects(createRepositorySnapshot({ repositoryId: 'repo', files, token: 'not-accepted' }), /Unsupported/);
});
await check('workload contract reveals no private input or expected values and rechecks the installed registry', async () => {
  assert.ok(!JSON.stringify(contract).includes('sentinel-holdout-secret')); assert.ok(!JSON.stringify(contract).includes('sealed-input'));
  await verifyRepositoryWorkload(workload, fixtureData);
  const changed = clone(fixtureData); changed.holdout[0].expected = 'changed'; await assert.rejects(verifyRepositoryWorkload(workload, changed), /differ/);
});
await check('objectives and hard gates must have installed scorer bindings with exact units', async () => {
  await assert.rejects(createRepositoryContract({ ...definition, objectives: [{ ...definition.objectives[0], metric: 'invented' }] }, { source, profile, workload }), /No installed/);
  await assert.rejects(createRepositoryContract({ ...definition, objectives: [{ ...definition.objectives[0], unit: 'ms' }] }, { source, profile, workload }), /wrong measurement unit/);
  await assert.rejects(createRepositoryContract({ ...definition, constraints: [{ id: 'bad', metric: 'invented', value: 0, operator: '==', severity: 'hard' }] }, { source, profile, workload }), /No installed/);
});
await check('scientific pins fill from the installed profile and reject stale Source or workload identity', async () => {
  assert.equal(contract.repository.evaluation.harnessDigest, profile.harnessDigest); assert.equal(contract.repository.evaluation.datasetDigest, workload.digest);
  await assert.rejects(createRepositoryContract({ ...definition, systemLinks: { source: { repositoryId: source.repositoryId, revision: 'a'.repeat(40) } } }, { source, profile, workload }), /differs/);
  await assert.rejects(createRepositoryContract({ ...definition, repository: { ...definition.repository, evaluation: { ...definition.repository.evaluation, datasetDigest: hash } } }, { source, profile, workload }), /differs/);
  await verifyRepositoryContract(contract);
});
await check('changing goals or search policy changes identity while the baseline remains exact', async () => {
  const reordered = await createRepositoryContract({ ...definition, objectives: [...definition.objectives].reverse() }, { source, profile, workload }); assert.notEqual(reordered.digest, contract.digest);
  const reseeded = await createRepositoryContract({ ...definition, search: { ...definition.search, seed: 42 } }, { source, profile, workload }); assert.notEqual(reseeded.digest, contract.digest);
  assert.deepEqual(baseline.changedPaths, []); await verifyRepositoryCandidate(baseline, contract, { parent: source });
});
await check('candidate pins patch/tree/parent and enforces protected and unallowed files', async () => {
  assert.deepEqual(candidate.changedPaths, ['src/index.js']); assert.notEqual(candidate.snapshot.treeOid, source.treeOid); await verifyRepositoryCandidate(candidate, contract, { parent: baseline });
  for (const name of ['tests/required.test.js', 'package.json', 'src/hidden.test.js']) {
    const changed = files.some(file => file.path === name) ? files.map(file => file.path === name ? { ...file, content: 'changed' } : file) : [...files, { path: name, mode: '100644', content: 'added' }];
    const snapshot = await createRepositorySnapshot({ repositoryId: source.repositoryId, files: changed }); await assert.rejects(createRepositoryCandidate({ contract, parent: baseline, snapshot }), /protected|unallowed/);
  }
});
await check('forged parent manifest cannot hide protected baseline changes', async () => {
  const changed = files.map(file => file.path === 'tests/required.test.js' ? { ...file, content: 'weakened assertions' } : file);
  const snapshot = await createRepositorySnapshot({ repositoryId: source.repositoryId, files: changed });
  const forged = await createArtifact(REPOSITORY_CANDIDATE_SCHEMA, { ...candidate, snapshot, parent: { ...candidate.parent, files: snapshot.files.map(({ content, ...file }) => file) }, patch: [], changedPaths: [], patchDigest: await hashArtifact([]) });
  await assert.rejects(verifyRepositoryCandidate(forged, contract), /protected baseline/);
  await assert.rejects(verifyRepositoryCandidate(candidate, contract, { parent: candidate }), /admitted ancestry/);
});
await check('tampered baseline metadata or ordered goal rank is rejected after rehashing', async () => {
  const changed = clone(contract); changed.baselineManifest[0].blobOid = 'a'.repeat(40);
  await assert.rejects(verifyRepositoryContract(await createArtifact(REPOSITORY_CONTRACT_SCHEMA, changed)), /baseline manifest/);
  const badRank = clone(contract); badRank.objectives[1].rank = 1; await assert.rejects(verifyRepositoryContract(await createArtifact(REPOSITORY_CONTRACT_SCHEMA, badRank)), /objective binding/);
});
await check('mutation-domain and method identity are bound to candidate search steps', async () => {
  const bounded = await createRepositoryContract(definition, { source, profile, workload, mutationDomainDigest: hash });
  await assert.rejects(createRepositoryCandidate({ contract: bounded, parent: source, snapshot: source, searchStep: { method: definition.search.method, domainDigest: await hashArtifact({ different: true }) } }), /another mutation domain/);
  await assert.rejects(createRepositoryCandidate({ contract: bounded, parent: source, snapshot: source, searchStep: { method: 'beam', domainDigest: hash } }), /method differs/);
});
await check('host samples determine metrics with warmups excluded and fresh repeats aggregated', async () => {
  const evidence = await createRepositoryEvidence(evidenceInput()); assert.equal(evidence.metrics.test_failures, 1); assert.equal(evidence.metrics.initial_js_gzip_bytes, 110); assert.deepEqual(evidence.perRepetition.initial_js_gzip_bytes, [100, 120]); assert.equal(evidence.eligible, true);
  await verifyRepositoryEvidence(evidence, { contract, candidate, assignmentId: 'assignment-1', split: 'development' });
});
await check('missing measurements and command receipts produce explicit ineligible evidence', async () => {
  const input = evidenceInput(); input.observations = input.observations.filter(row => row.metric !== 'test_failures'); input.commandReceipts.pop();
  const evidence = await createRepositoryEvidence(input); assert.equal(evidence.eligible, false); assert.ok(evidence.reasons.some(reason => reason.includes('test_failures'))); assert.ok(evidence.reasons.some(reason => reason.includes('command receipt')));
});
await check('incomplete required inventory cannot claim improvement or an all-passed check', async () => {
  const input = evidenceInput(); input.inventory.pop(); input.observations = input.observations.filter(row => row.metric !== 'test_failures');
  const evidence = await createRepositoryEvidence(input); assert.equal(evidence.eligible, false); assert.equal(evidence.checks.test_inventory_preserved, false);
  input.checks.required_tests_passed = true; await assert.rejects(createRepositoryEvidence(input), /contradicts/);
});
await check('dropped failures, repeated observations and wrong units are rejected', async () => {
  const dropped = evidenceInput(); dropped.observations.find(row => row.metric === 'test_failures').samples.pop(); await assert.rejects(createRepositoryEvidence(dropped), /every required/);
  const duplicate = evidenceInput(); duplicate.observations.push(duplicate.observations[0]); await assert.rejects(createRepositoryEvidence(duplicate), /more than once/);
  const wrongUnit = evidenceInput(); wrongUnit.observations[0].unit = 'KB'; await assert.rejects(createRepositoryEvidence(wrongUnit), /unit/);
});
await check('command argv preserves exact literal whitespace and rejects altered execution', async () => {
  const literal = { ...definition, repository: { ...definition.repository, commands: definition.repository.commands.map(command => command.id === 'test' ? { ...command, argv: [...command.argv, '  literal argument  ', ''] } : command) } };
  const exact = await createRepositoryContract(literal, { source, profile, workload }); assert.deepEqual(exact.repository.commands[1].argv.slice(-2), ['  literal argument  ', '']);
  const input = evidenceInput(); input.commandReceipts[1].argv = ['sh', '-c', 'arbitrary']; await assert.rejects(createRepositoryEvidence(input), /pinned argv/);
});
await check('aggregates cannot be replaced, even with a recomputed evidence digest', async () => {
  const evidence = await createRepositoryEvidence(evidenceInput()); const tampered = await createArtifact(REPOSITORY_EVIDENCE_SCHEMA, { ...evidence, metrics: { ...evidence.metrics, test_failures: 0 } });
  await assert.rejects(verifyRepositoryEvidence(tampered, { contract, candidate }), /raw artifacts/);
});
await check('holdout and assignment identities cannot be substituted', async () => {
  const evidence = await createRepositoryEvidence(evidenceInput());
  await assert.rejects(verifyRepositoryEvidence(evidence, { contract, candidate, split: 'holdout' }), /another evaluation split/);
  await assert.rejects(verifyRepositoryEvidence(evidence, { contract, candidate, assignmentId: 'other-assignment' }), /another assignment/);
  const input = evidenceInput({ split: 'holdout' }); await assert.rejects(createRepositoryEvidence(input), /outside the pinned split/);
});
await check('tail estimators include failed/time-out requests and require complete accounting', async () => {
  const input = evidenceInput();
  for (let repeat = 0; repeat < 2; repeat += 1) input.observations.push({ metric: 'api_p95_ms', unit: 'ms', sampleUnit: 'request', repeat, warmup: false, samples: [{ id: 'request-one', value: 10, status: 'ok' }, { id: 'request-two', value: 1000, status: 'timeout' }], accounting: { attempted: 2, completed: 1, failed: 0, timedOut: 1, durationMs: 1000 } });
  const evidence = await createRepositoryEvidence(input); assert.equal(evidence.metrics.api_p95_ms, 1000);
  input.observations.at(-1).samples.pop(); await assert.rejects(createRepositoryEvidence(input), /may not be dropped/);
  assert.equal(aggregateRepositorySamples([1, 2, 3, 4], 'median'), 2.5);
});
await check('rate and ratio estimators use explicit units and accounted denominators', async () => {
  const input = evidenceInput(), accounting = { attempted: 10, completed: 8, failed: 1, timedOut: 1, durationMs: 2000 };
  for (let repeat = 0; repeat < 2; repeat += 1) input.observations.push({ metric: 'throughput_rps', unit: 'requests/s', sampleUnit: 'request', repeat, warmup: false, numerator: 8, denominator: 2, accounting }, { metric: 'request_error_rate', unit: 'percent', sampleUnit: 'request', repeat, warmup: false, numerator: 2, denominator: 10, accounting });
  const evidence = await createRepositoryEvidence(input); assert.equal(evidence.metrics.throughput_rps, 4); assert.equal(evidence.metrics.request_error_rate, 20);
  input.observations.at(-1).denominator = 8; await assert.rejects(createRepositoryEvidence(input), /attempted request/);
});
await check('flake rate must reproduce repeated case outcomes and unknown charges stay unreconciled', async () => {
  const input = evidenceInput(); for (let repeat = 0; repeat < 2; repeat += 1) input.observations.push({ metric: 'flake_rate', unit: 'percent', sampleUnit: 'test', repeat, warmup: false, numerator: 0, denominator: 2 });
  const evidence = await createRepositoryEvidence(input); assert.equal(evidence.metrics.flake_rate, 0);
  input.observations.at(-1).numerator = 1; await assert.rejects(createRepositoryEvidence(input), /repeated test outcomes/);
  await assert.rejects(createRepositoryEvidence(evidenceInput({ usage: { chargedUsd: null, final: true, wallMs: 10 } })), /Unknown charges/);
});
await check('warmup correctness failures remain visible without contaminating fresh metric aggregates', async () => {
  const input = evidenceInput(); input.inventory = input.inventory.map(row => ({ ...row, status: 'passed' }));
  input.commandReceipts = input.commandReceipts.map(row => row.id === 'test' && !row.warmup ? { ...row, exitCode: 0 } : row);
  input.observations = input.observations.map(row => row.metric === 'test_failures' ? { ...row, samples: row.samples.map(sample => ({ ...sample, value: 0, status: 'ok' })) } : row);
  input.checks = { required_tests_passed: false, response_equivalence: false };
  const evidence = await createRepositoryEvidence(input); assert.equal(evidence.metrics.test_failures, 0); assert.equal(evidence.checks.required_tests_passed, false);
});
await check('skipped testing or a failed independent evaluator cannot produce eligible evidence', async () => {
  const skipped = evidenceInput(); const index = skipped.commandReceipts.findIndex(row => row.id === 'test'); skipped.commandReceipts[index] = { ...skipped.commandReceipts[index], status: 'skipped', reason: 'Execution unavailable', exitCode: null };
  const skippedEvidence = await createRepositoryEvidence(skipped); assert.equal(skippedEvidence.eligible, false); assert.ok(skippedEvidence.reasons.some(reason => reason.includes('test execution')));
  const failed = evidenceInput(); failed.commandReceipts.find(row => row.id === 'evaluate').exitCode = 1;
  const failedEvidence = await createRepositoryEvidence(failed); assert.equal(failedEvidence.eligible, false); assert.ok(failedEvidence.reasons.some(reason => reason.includes('independent evaluation')));
});
console.log(`Repository scientific contract: ${checks} scenarios passed.`);
