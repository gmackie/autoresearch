/**
 * Owned evaluator boundary. The immutable capsule executes the exact deployed
 * evaluator bytes; application bundling must never rewrite its function source.
 * Sealed case inputs remain server-side in that capsule.
 */
import {
  BENCHMARK_ID, BENCHMARK_VERSION, CANDIDATE_SCHEMA, SCORER_REGISTRY,
  BASELINE_CONFIGURATION, createArtifact, createCandidateArtifact,
  createScientificContract, verifyScientificContract, createBenchmarkCampaignInput,
  parseScientificImport, ScientificContractError,
} from '../src/scientific-contract.js';
import {
  evaluatorEnvironment, evaluateBenchmarkCandidate as evaluateOwnedV1,
  getBenchmarkDatasetManifest as datasetManifestV1,
  analyzeObservations as analyzeOwnedV1, ownedDataset,
} from './evaluators/owned-retrieval-v1.mjs';

export const getBenchmarkDatasetManifest = (dataset = ownedDataset) => datasetManifestV1(dataset);
export const analyzeObservations = input => analyzeOwnedV1(input);

export async function importBenchmarkDataset(input) {
  const dataset = parseScientificImport(input, 'dataset');
  return { dataset, manifest: await getBenchmarkDatasetManifest(dataset) };
}

export async function createBenchmarkCampaignDefinition(raw = {}, { dataset = ownedDataset, version = 1, parentDigest = null } = {}) {
  if (raw.repository || raw.optimization?.repository || raw.optimizationContract?.repository || ['planning','repository-plan'].includes(raw.runner?.kind)) throw new ScientificContractError('Repository plans require a repository evaluator; the owned retrieval benchmark cannot execute repository workloads.');
  const definition = createBenchmarkCampaignInput(raw);
  const manifest = await getBenchmarkDatasetManifest(dataset);
  const baselineArtifact = await createCandidateArtifact(BASELINE_CONFIGURATION);
  const environment = await evaluatorEnvironment();
  const scientificContract = await createScientificContract(definition, { dataset: manifest, baselineCandidate: baselineArtifact, environment, version, parentDigest });
  const baseline = await evaluateBenchmarkCandidate({ contract: scientificContract, candidate: baselineArtifact, dataset });
  return {
    ...definition, scientificContract, scientificContractDigest: scientificContract.digest,
    baselineArtifact, baselineMetrics: baseline.metrics, baseline: baseline.metrics[scientificContract.objectives[0].metric],
    cases: manifest.splits.development.count, holdoutCases: manifest.splits.holdout.count,
    dataset: `${manifest.id}@${manifest.version}`, scorer: 'owned-retrieval@1',
    harness: environment.harnessDigest, runner: { kind: 'benchmark', id: BENCHMARK_ID, version: BENCHMARK_VERSION },
    evidenceMode: 'measured-benchmark', mode: 'measured-benchmark',
  };
}
export const createBenchmarkContract = async (raw = {}, options = {}) => (await createBenchmarkCampaignDefinition(raw, options)).scientificContract;

export async function evaluateBenchmarkCandidate(input) {
  // Current contract validation covers the optional project/repository/Runway
  // pins. The capsule then independently verifies its full evaluator environment,
  // dataset, scorer bindings, candidate, and split admission before execution.
  await verifyScientificContract(input.contract);
  const evidence = await evaluateOwnedV1(input);
  // Historical evidence is returned byte-for-byte. New linked contracts add a
  // separately hashed context descriptor; no score or environment is rewritten.
  return input.contract.systemLinksDigest || input.contract.searchPolicyDigest
    ? createArtifact(evidence.schema, { ...evidence, ...(input.contract.systemLinksDigest ? { systemLinksDigest: input.contract.systemLinksDigest } : {}), ...(input.contract.searchPolicyDigest ? { searchPolicyDigest: input.contract.searchPolicyDigest } : {}) })
    : evidence;
}

/** Public projection: no dataset cases, queries, relevance labels, or private corpus. */
export async function benchmarkCapabilities() {
  return { id: BENCHMARK_ID, version: BENCHMARK_VERSION, name: 'Owned retrieval benchmark', dataset: await getBenchmarkDatasetManifest(), environment: await evaluatorEnvironment(), scorers: SCORER_REGISTRY, candidateSchema: CANDIDATE_SCHEMA, allowsUploadedCode: false, productionTaskQualityClaim: false };
}
