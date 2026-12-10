import assert from 'node:assert/strict';
import {
  SCIENTIFIC_SCHEMA, CANDIDATE_SCHEMA, DATASET_SCHEMA, OBSERVATION_SCHEMA, SCORER_REGISTRY,
  BASELINE_CONFIGURATION, canonicalJson, hashArtifact, createArtifact, verifyArtifact,
  createBenchmarkCampaignInput, createCandidateArtifact, proposeBenchmarkCandidate,
  createScientificContract, verifyScientificContract, parseScientificImport,
} from '../src/scientific-contract.js';
import {
  createBenchmarkCampaignDefinition, evaluateBenchmarkCandidate, importBenchmarkDataset,
  getBenchmarkDatasetManifest, analyzeObservations, benchmarkCapabilities,
} from '../backend/scientific.js';
import { emptySystemLinks, systemLinksDigestInput } from '../src/system-links.js';

const tests = [];
const test = (name, run) => tests.push({ name, run });
const clone = value => JSON.parse(JSON.stringify(value));
const tiny = {
  schema: DATASET_SCHEMA, id: 'manual-retrieval', version: 1,
  documents: [
    { id: 'a', tenant: 'public', title: 'Alpha guide', text: 'alpha bright' },
    { id: 'b', tenant: 'public', title: 'Beta guide', text: 'alpha beta' },
    { id: 'secret', tenant: 'beta', title: 'Alpha bright secret', text: 'alpha bright beta alpha' },
  ],
  splits: {
    development: [
      { id: 'dev-a', query: 'alpha bright', tenant: 'alpha', relevant: ['a'], critical: true },
      { id: 'dev-b', query: 'alpha beta', tenant: 'alpha', relevant: ['b'], critical: false },
    ],
    selection: [{ id: 'sel-a', query: 'bright guide', tenant: 'alpha', relevant: ['a'], critical: false }],
    holdout: [{ id: 'hold-a', query: 'the bright alpha', tenant: 'alpha', relevant: ['a'], critical: false }],
  },
};
const definition = await createBenchmarkCampaignDefinition({}, { dataset: tiny });
const contract = definition.scientificContract;
const candidate = await createCandidateArtifact({ ...BASELINE_CONFIGURATION, topK: 2 }, { parentDigest: definition.baselineArtifact.digest, trialId: 'trial-1' });
const evaluation = await evaluateBenchmarkCandidate({ contract, candidate, dataset: tiny });

test('canonical JSON identity is order independent and rejects non-JSON', async () => {
  assert.equal(await hashArtifact({ a: 1, b: [true, null] }), await hashArtifact({ b: [true, null], a: 1 }));
  assert.equal(canonicalJson({ n: -0 }), '{"n":0}');
  assert.throws(() => canonicalJson({ n: Infinity }), /finite/);
  assert.throws(() => canonicalJson({ n: undefined }), /undefined/);
  assert.throws(() => canonicalJson(JSON.parse('{"__proto__":{}}')), /unsupported key/);
  assert.throws(() => canonicalJson(new Date()), /JSON values/);
});

test('four ordered measured goals and hidden split manifests', async () => {
  assert.deepEqual(definition.objectives.map(goal => goal.metric), ['task_quality', 'retrieval_precision', 'context_terms', 'comparison_count']);
  assert.equal(contract.schema, SCIENTIFIC_SCHEMA);
  assert.equal(contract.dataset.splits.holdout.count, 1);
  assert.ok(!JSON.stringify(contract).includes('the bright alpha'));
  assert.ok(!JSON.stringify(contract).includes('hold-a'));
  assert.ok(Object.isFrozen(contract) && Object.isFrozen(contract.objectives));
  assert.equal(await verifyScientificContract(contract), true);
});

test('hand-computed retrieval measurements match actual ranked documents', async () => {
  assert.equal(evaluation.metrics.task_quality, 100);
  assert.equal(evaluation.metrics.retrieval_precision, 50);
  assert.equal(evaluation.metrics.context_terms, 8);
  assert.equal(evaluation.metrics.comparison_count, 4);
  assert.equal(evaluation.baselineMetrics.context_terms, 4);
  assert.equal(evaluation.metrics.permissions_preserved, true);
  assert.equal(evaluation.metrics.harness_immutable, true);
  assert.equal(evaluation.eligible, true);
  assert.deepEqual(evaluation.caseScores[0].retrieved, ['a', 'b']);
  assert.ok(evaluation.caseScores.every(row => !row.retrieved.includes('secret')));
  assert.equal(evaluation.usage.modelCalls, 0);
  assert.equal(evaluation.usage.infrastructureUsd, null);
  assert.equal(Object.hasOwn(evaluation.metrics, 'cost_usd'), false);
  assert.equal(Object.hasOwn(evaluation.metrics, 'p95_latency_ms'), false);
});

test('reruns reproduce the entire evaluation artifact', async () => {
  const repeated = await evaluateBenchmarkCandidate({ contract, candidate, dataset: tiny });
  assert.equal(repeated.digest, evaluation.digest);
  assert.equal(canonicalJson(repeated), canonicalJson(evaluation));
  assert.equal(await verifyArtifact(evaluation), true);
  const artifact = await createArtifact('autoresearch.observation-batch.v1', { contractDigest: contract.digest, candidateDigest: candidate.digest, split: 'development', observations: evaluation.observations, baselineObservations: evaluation.baselineObservations });
  assert.equal(artifact.digest, evaluation.artifacts[0].digest);
});

test('operational limits do not rewrite scientific identity', async () => {
  const changed = await createBenchmarkCampaignDefinition({ stop: { maxIterations: null, budgetUsd: 99 }, swarm: { mode: 'parallel', agents: 4, maxInFlight: 2, strategy: 'hill-climb' } }, { dataset: tiny });
  assert.equal(changed.scientificContract.digest, contract.digest);
  assert.equal(changed.stop.maxIterations, null);
});

test('empty external references retain legacy digests and labels do not change pinned identity', async () => {
  const empty = await createBenchmarkCampaignDefinition({ systemLinks: emptySystemLinks() }, { dataset: tiny });
  assert.equal(empty.scientificContract.digest, contract.digest);
  assert.equal(Object.hasOwn(empty.scientificContract, 'systemLinks'), false);
  assert.equal(Object.hasOwn(empty.scientificContract, 'systemLinksDigest'), false);
  const links = { kanbanger: { workspaceId: 'project-workspace', projectId: 'project-one', name: 'Display name' }, source: { repositoryId: 'repo-one', revision: '1'.repeat(40), treeOid: '2'.repeat(40), manifestDigest: `sha256:${'3'.repeat(64)}`, repositoryName: 'Display repository' }, runway: { workspaceId: 'delivery-workspace', planId: 'preview-plan', planRevision: `sha256:${'4'.repeat(64)}` } };
  const linked = await createBenchmarkCampaignDefinition({ systemLinks: links }, { dataset: tiny });
  assert.deepEqual(linked.scientificContract.systemLinks, systemLinksDigestInput(links));
  assert.equal(linked.scientificContract.systemLinks.source.repositoryName, undefined);
  assert.equal(linked.scientificContract.systemLinksDigest, await hashArtifact(systemLinksDigestInput(links)));
  assert.notEqual(linked.scientificContract.digest, contract.digest);
  const renamed = await createBenchmarkCampaignDefinition({ systemLinks: { ...links, source: { ...links.source, repositoryName: 'Corrected display name' } } }, { dataset: tiny });
  assert.equal(renamed.scientificContract.digest, linked.scientificContract.digest);
  const changed = await createBenchmarkCampaignDefinition({ systemLinks: { ...links, source: { ...links.source, revision: '5'.repeat(40) } } }, { dataset: tiny });
  assert.notEqual(changed.scientificContract.digest, linked.scientificContract.digest);
  const evidence = await evaluateBenchmarkCandidate({ contract: linked.scientificContract, candidate, dataset: tiny });
  assert.equal(evidence.systemLinksDigest, linked.scientificContract.systemLinksDigest);
  assert.ok(evidence.observations.every(row => row.contractDigest === linked.scientificContract.digest));
  const forged = await createArtifact(SCIENTIFIC_SCHEMA, { ...linked.scientificContract, systemLinksDigest: `sha256:${'6'.repeat(64)}` });
  await assert.rejects(() => verifyScientificContract(forged), /System links digest/);
  await assert.rejects(() => createBenchmarkCampaignDefinition({ systemLinks: { source: { repositoryId: 'repo-one', revision: 'main' } } }), /System links/);
});

test('goal order and scientific inputs create new immutable identities', async () => {
  const input = createBenchmarkCampaignInput();
  [input.objectives[0], input.objectives[1]] = [input.objectives[1], input.objectives[0]];
  const changed = await createBenchmarkCampaignDefinition(input, { dataset: tiny, version: 2, parentDigest: contract.digest });
  assert.notEqual(changed.scientificContract.digest, contract.digest);
  assert.equal(changed.scientificContract.parentDigest, contract.digest);
  assert.equal(contract.objectives[0].metric, 'task_quality');
  const updatedDataset = clone(tiny); updatedDataset.documents[0].text += ' additional';
  const updated = await createBenchmarkCampaignDefinition({}, { dataset: updatedDataset });
  assert.notEqual(updated.scientificContract.digest, contract.digest);
});

test('unbound objectives and hard guardrails reject before execution', async () => {
  const unbound = createBenchmarkCampaignInput(); unbound.objectives[0].metric = 'unimplemented_metric';
  await assert.rejects(createBenchmarkCampaignDefinition(unbound, { dataset: tiny }), /no executable scorer/);
  const unpriced = createBenchmarkCampaignInput(); unpriced.objectives[0].metric = 'cost_usd'; unpriced.objectives[0].unit = 'USD';
  await assert.rejects(createBenchmarkCampaignDefinition(unpriced, { dataset: tiny }), /no executable scorer/);
  const guardrail = createBenchmarkCampaignInput(); guardrail.constraints.push({ id: 'unknown', label: 'Unknown', metric: 'unknown_measurement', operator: '<=', value: 1, unit: 'units', severity: 'hard' });
  await assert.rejects(createBenchmarkCampaignDefinition(guardrail, { dataset: tiny }), /no executable scorer/);
});

test('custom metric labels can bind only to installed numeric scorers', async () => {
  const custom = createBenchmarkCampaignInput(); custom.objectives[0].metric = 'my_recall'; custom.objectives[0].measurement = { scorerId: 'retrieval.recall@1' };
  const created = await createBenchmarkCampaignDefinition(custom, { dataset: tiny });
  assert.equal(created.baselineMetrics.my_recall, 100);
  const measured = await evaluateBenchmarkCandidate({ contract: created.scientificContract, candidate: created.baselineArtifact, dataset: tiny });
  assert.ok(measured.observations.some(row => row.metric === 'my_recall' && row.value === 100));
  custom.objectives[0].unit = 'tokens';
  await assert.rejects(createBenchmarkCampaignDefinition(custom, { dataset: tiny }), /must use unit/);
});

test('tampered contract, candidate, dataset and scorer identities fail closed', async () => {
  const tampered = clone(contract); tampered.objectives[0].direction = 'minimize';
  await assert.rejects(evaluateBenchmarkCandidate({ contract: tampered, candidate, dataset: tiny }), /digest/);
  const changedCandidate = clone(candidate); changedCandidate.configuration.topK = 5;
  await assert.rejects(evaluateBenchmarkCandidate({ contract, candidate: changedCandidate, dataset: tiny }), /digest/);
  const changedDataset = clone(tiny); changedDataset.documents[0].text = 'replacement';
  await assert.rejects(evaluateBenchmarkCandidate({ contract, candidate, dataset: changedDataset }), /dataset differs/);
  const wrongScorer = clone(contract); wrongScorer.objectives[0].measurement.scorerDigest = `sha256:${'0'.repeat(64)}`;
  const forged = await createArtifact(SCIENTIFIC_SCHEMA, wrongScorer);
  await assert.rejects(evaluateBenchmarkCandidate({ contract: forged, candidate, dataset: tiny }), /Scorer identity/);
  const wrongHarness = clone(contract); wrongHarness.environment.harnessDigest = `sha256:${'1'.repeat(64)}`;
  await assert.rejects(evaluateBenchmarkCandidate({ contract: await createArtifact(SCIENTIFIC_SCHEMA, wrongHarness), candidate, dataset: tiny }), /implementation differs/);
});

test('critical regressions block selection and soft missing measurements stay visible', async () => {
  const empty = await createCandidateArtifact({ ...BASELINE_CONFIGURATION, minScore: 4 });
  const blocked = await evaluateBenchmarkCandidate({ contract, candidate: empty, dataset: tiny });
  assert.equal(blocked.metrics.critical_regressions, 1);
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.gates.find(row => row.id === 'critical-regressions').result, 'failed');
  const raw = createBenchmarkCampaignInput(); raw.constraints.push({ id: 'unavailable', metric: 'unknown', label: 'Unknown metric', severity: 'soft', operator: '<=', value: 1, unit: 'units' });
  const soft = await createBenchmarkCampaignDefinition(raw, { dataset: tiny });
  const measured = await evaluateBenchmarkCandidate({ contract: soft.scientificContract, candidate: soft.baselineArtifact, dataset: tiny });
  assert.equal(measured.gates.find(row => row.id === 'unavailable').result, 'unmeasured');
  assert.equal(measured.eligible, true);
});

test('holdout and selection require explicit evaluator authorization', async () => {
  await assert.rejects(evaluateBenchmarkCandidate({ contract, candidate, dataset: tiny, split: 'holdout' }), /server-authorized/);
  await assert.rejects(evaluateBenchmarkCandidate({ contract, candidate, dataset: tiny, split: 'selection' }), /server-authorized/);
  const held = await evaluateBenchmarkCandidate({ contract, candidate, dataset: tiny, split: 'holdout', authorizeHoldout: true });
  assert.equal(held.split, 'holdout');
  assert.equal(held.observations[0].caseId, 'hold-a');
  assert.equal(contract.dataset.splits.holdout.digest, held.observations[0].splitDigest);
  assert.ok(!evaluation.observations.some(row => row.caseId === 'hold-a'));
});

test('candidate proposals are bounded and contain no case inputs', async () => {
  const first = await proposeBenchmarkCandidate({ seq: 1, parent: definition.baselineArtifact, trialId: 'trial-2' });
  const replay = await proposeBenchmarkCandidate({ seq: 1, parent: definition.baselineArtifact, trialId: 'trial-2' });
  assert.equal(first.digest, replay.digest);
  assert.equal(first.parentDigest, definition.baselineArtifact.digest);
  assert.equal(first.schema, CANDIDATE_SCHEMA);
  await assert.rejects(createCandidateArtifact({ topK: 99 }), /topK/);
  await assert.rejects(createCandidateArtifact({ topK: 1, disableAuthorization: true }), /Unsupported candidate parameter/);
  await assert.rejects(createCandidateArtifact({ code: 'process.exit()' }), /Unsupported candidate parameter/);
  assert.ok(!JSON.stringify(first).includes('query'));
});

test('dataset import validates limits, split overlap and access relevance', async () => {
  const imported = await importBenchmarkDataset(JSON.stringify(tiny));
  assert.equal(imported.manifest.digest, contract.dataset.digest);
  const duplicate = clone(tiny); duplicate.splits.holdout[0].id = 'dev-a';
  assert.throws(() => parseScientificImport(duplicate, 'dataset'), /unique across splits/);
  const queryLeak = clone(tiny); queryLeak.splits.holdout[0].query = tiny.splits.development[0].query;
  assert.throws(() => parseScientificImport(queryLeak, 'dataset'), /repeats a query identity/);
  const privateLabel = clone(tiny); privateLabel.splits.development[0].relevant = ['secret'];
  assert.throws(() => parseScientificImport(privateLabel, 'dataset'), /access boundary/);
  const related = clone(tiny); related.splits.development[0].clusterId = 'same'; related.splits.holdout[0].clusterId = 'same';
  assert.throws(() => parseScientificImport(related, 'dataset'), /cluster cannot cross/);
  assert.throws(() => parseScientificImport('x'.repeat(262145), 'dataset'), /too large/);
});

test('observation import rejects duplicate, nonfinite and incomplete provenance', async () => {
  assert.equal(parseScientificImport(evaluation.observations, 'observations').length, evaluation.observations.length);
  assert.throws(() => parseScientificImport([...evaluation.observations, evaluation.observations[0]], 'observations'), /duplicate scientific identity/);
  const nonfinite = clone(evaluation.observations); nonfinite[0].value = Infinity;
  assert.throws(() => parseScientificImport(nonfinite, 'observations'), /finite/);
  const missingIdentity = clone(evaluation.observations); delete missingIdentity[0].scorerDigest;
  assert.throws(() => parseScientificImport(missingIdentity, 'observations'), /provenance/);
});

test('paired evidence is repeatable and does not count reruns as independent cases', async () => {
  const base = evaluation.baselineObservations.filter(row => row.metric === 'context_terms');
  const next = evaluation.observations.filter(row => row.metric === 'context_terms');
  const first = analyzeObservations({ baseline: base, candidate: next, metric: 'context_terms', direction: 'minimize', seed: 'same' });
  const again = analyzeObservations({ baseline: base, candidate: next, metric: 'context_terms', direction: 'minimize', seed: 'same' });
  assert.equal(canonicalJson(first), canonicalJson(again));
  assert.equal(first.n, 2); assert.equal(first.mean, 4); assert.deepEqual(first.interval, [4, 4]);
  const repeatedBase = [...base, ...base.map(row => ({ ...row, repeat: 1 }))];
  const repeatedNext = [...next, ...next.map(row => ({ ...row, repeat: 1 }))];
  const repeated = analyzeObservations({ baseline: repeatedBase, candidate: repeatedNext, metric: 'context_terms' });
  assert.equal(repeated.n, 2); assert.equal(repeated.mean, 4);
  const unmatched = analyzeObservations({ baseline: repeatedBase, candidate: next, metric: 'context_terms' });
  assert.equal(unmatched.n, 0); assert.equal(unmatched.excluded, 2);
});

test('analysis separates provenance and excludes missing paired observations', async () => {
  const base = evaluation.baselineObservations.filter(row => row.metric === 'task_quality');
  const next = evaluation.observations.filter(row => row.metric === 'task_quality');
  const missing = next.map((row, index) => index === 0 ? { ...row, status: 'missing', value: null, reason: 'Worker interruption' } : row);
  const summary = analyzeObservations({ baseline: base, candidate: missing });
  assert.equal(summary.n, 1); assert.equal(summary.excluded, 1); assert.equal(summary.interval, null);
  const mixed = next.map((row, index) => index === 0 ? { ...row, contractDigest: `sha256:${'a'.repeat(64)}` } : row);
  assert.throws(() => analyzeObservations({ baseline: base, candidate: mixed }), /same contract/);
  const otherTrial = next.map((row, index) => index === 0 ? { ...row, candidateDigest: `sha256:${'b'.repeat(64)}` } : row);
  assert.throws(() => analyzeObservations({ baseline: base, candidate: otherTrial }), /one candidate identity/);
});

test('related cases resample by cluster and cannot silently mismatch cluster membership', async () => {
  const base = evaluation.baselineObservations.filter(row => row.metric === 'context_terms').map(row => ({ ...row, clusterId: 'related' }));
  const next = evaluation.observations.filter(row => row.metric === 'context_terms').map(row => ({ ...row, clusterId: 'related' }));
  const grouped = analyzeObservations({ baseline: base, candidate: next, metric: 'context_terms' });
  assert.equal(grouped.n, 1); assert.equal(grouped.mean, 4); assert.equal(grouped.interval, null);
  const mismatch = analyzeObservations({ baseline: base, candidate: next.slice(1), metric: 'context_terms' });
  assert.equal(mismatch.n, 0); assert.equal(mismatch.excluded, 1);
});

test('public capabilities include definitions without held-out cases', async () => {
  const capabilities = await benchmarkCapabilities();
  assert.equal(capabilities.allowsUploadedCode, false);
  assert.equal(capabilities.productionTaskQualityClaim, false);
  assert.equal(capabilities.dataset.splits.development.count, 12);
  assert.equal(capabilities.dataset.splits.holdout.count, 8);
  assert.ok(!JSON.stringify(capabilities).includes('hold-password'));
  assert.equal(capabilities.scorers.task_quality.id, SCORER_REGISTRY.task_quality.id);
});

for (const { name, run } of tests) { await run(); console.log(`PASS ${name}`); }
console.log(`Scientific contracts: ${tests.length} scenarios passed.`);
