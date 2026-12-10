import { normalizeGoalContract, validateGoalContract } from '../src/goal-catalog.js';
import { createRepositoryRecipeDefinition } from '../src/repository-recipes.js';
import { canonicalJson, hashArtifact } from '../src/scientific-contract.js';
import { createRepositorySnapshot, verifyRepositorySnapshot, repositoryTreeIdentity, createRepositoryContract, createRepositoryCandidate, verifyRepositoryCandidate, createRepositoryWorkload, REPOSITORY_LIMITS } from '../src/repository-contract.js';
import { normalizeRepositoryDomain, repositoryFilesForConfiguration } from '../src/repository-search.js';
import { installedWorkerdProfile, ownedRepositoryWorkload, WORKERD_MODULE_COMMANDS, WORKERD_MODULE_PROFILE_ID } from '../runner/profile.js';
import { OWNED_WORKLOAD, OWNED_REPOSITORY_FILES, OWNED_IMPROVEMENT_SOURCE, OWNED_REGRESSION_SOURCE } from '../runner/owned-fixtures.js';

export const REPOSITORY_INPUT_SCHEMA = 'autoresearch.repository-execution-input.v1';
export const REPOSITORY_RUNTIME_LIMITS = Object.freeze({ maxRuns: 200, maxTrials: 128, maxInFlight: 8, requestBytes: 3 * 1024 * 1024, documentBytes: 6 * 1024 * 1024, eventRetention: 512, maxRuntimeMs: 60000, maxAssignmentMs: 300000 });
const check = (condition, message) => { if (!condition) throw Object.assign(new Error(message), { status: 422 }); };
const encoder = new TextEncoder();
const serializedBytes = value => encoder.encode(JSON.stringify(value)).byteLength;
const capacity = (condition, message) => { if (!condition) throw Object.assign(new Error(message), { status: 413 }); };
const ASSIGNMENT_METADATA_RESERVE = 16 * 1024;

/** Size-only admission guard; protocol and artifact verification remain separate. */
export function assertRepositoryAssignmentSize(assignment, fixtures, jobKey) {
  const bytes = serializedBytes({ assignment, fixtures, jobKey });
  capacity(bytes <= REPOSITORY_RUNTIME_LIMITS.requestBytes, 'The repository assignment and private fixtures exceed the 3 MiB execution envelope. Reduce source, fixture or manifest size before preparing this experiment.');
  return bytes;
}

/** Independent file coordinates permit a direct bound without enumerating combinations. */
function domainSizeBounds(source, domain) {
  const files = new Map(source.files.map(file => [file.path, file]));
  const maximumFileBytes = new Map();
  let maximumSourceBytes = source.totalBytes;
  const configuration = domain.coordinates.map(coordinate => {
    const original = files.get(coordinate.path);
    let largestJsonBytes = -1, largestJsonIndex = 0, maximumBytes = 0;
    coordinate.alternatives.forEach((alternative, index) => {
      const size = encoder.encode(alternative.content).byteLength;
      maximumBytes = Math.max(maximumBytes, size);
      // SHA and Git OID lengths are fixed; only content and the size integer vary.
      const bytes = serializedBytes({ ...original, content: alternative.content, size });
      if (bytes > largestJsonBytes) { largestJsonBytes = bytes; largestJsonIndex = index; }
    });
    maximumSourceBytes += maximumBytes - original.size;
    maximumFileBytes.set(coordinate.path, maximumBytes);
    return largestJsonIndex;
  });
  capacity(maximumSourceBytes <= REPOSITORY_LIMITS.maxSourceBytes, 'Combined repository alternatives can exceed the 2 MiB source limit. Reduce the baseline or replacement sizes so every admitted combination fits.');
  return { configuration, maximumFileBytes, maximumSourceBytes };
}

async function preflightExecutionSizes(material, bounds) {
  capacity(serializedBytes(material) <= REPOSITORY_RUNTIME_LIMITS.documentBytes, 'The prepared repository material exceeds the 6 MiB durable document limit after JSON encoding. Reduce source, mutation-domain, fixture or manifest size.');
  const baselineBytes = serializedBytes({ assignment: { contract: material.contract, candidate: material.baseline }, fixtures: material.fixtures, jobKey: '' });
  capacity(baselineBytes + ASSIGNMENT_METADATA_RESERVE <= REPOSITORY_RUNTIME_LIMITS.requestBytes, 'The repository baseline, contract and private fixtures exceed the 3 MiB execution envelope. Reduce source, fixture or manifest size before preparing this experiment.');
  const snapshot = await createRepositorySnapshot({ repositoryId: material.source.repositoryId, files: repositoryFilesForConfiguration(material.source, material.domain, bounds.configuration) });
  const candidate = await createRepositoryCandidate({ contract: material.contract, parent: material.source, snapshot, trialId: `candidate-${REPOSITORY_RUNTIME_LIMITS.maxTrials}`, hypothesis: 'Repository size preflight.' });
  // This descriptor is used only to count bytes. It is never an admitted artifact.
  // Any parent may have the largest size integer; any child may change every path.
  const paths = material.domain.coordinates.map(coordinate => coordinate.path);
  const baselineFiles = new Map(material.source.files.map(file => [file.path, file]));
  const descriptor = { ...candidate, hypothesis: '', snapshot: { ...snapshot, totalBytes: bounds.maximumSourceBytes },
    parent: { ...candidate.parent, files: candidate.parent.files.map(file => ({ ...file, size: bounds.maximumFileBytes.get(file.path) ?? file.size })) },
    changedPaths: paths,
    patch: paths.map(path => { const file = baselineFiles.get(path); return { path, before: { mode: file.mode, blobOid: file.blobOid }, after: { mode: file.mode, blobOid: file.blobOid } }; }),
  };
  // A hypothesis has at most 2,000 UTF-16 units (at most six JSON bytes each).
  // A search step is bounded at 16 KiB and appears in both candidate and assignment.
  const candidateMetadata = 2000 * 6 + 2 * 16384;
  const candidateBytes = serializedBytes({ assignment: { contract: material.contract, candidate: descriptor }, fixtures: material.fixtures, jobKey: '' });
  capacity(candidateBytes + candidateMetadata + ASSIGNMENT_METADATA_RESERVE <= REPOSITORY_RUNTIME_LIMITS.requestBytes, 'A repository candidate, pinned contract and private fixtures can exceed the 3 MiB execution envelope after JSON encoding. Reduce replacement, source, fixture or manifest size.');
}
export function repositoryEnvironment(env = {}) {
  const compatibilityDate = env.REPOSITORY_COMPATIBILITY_DATE || '2026-12-06';
  check(/^\d{4}-\d{2}-\d{2}$/.test(compatibilityDate), 'The repository runtime compatibility date is invalid.');
  return { runtime: 'cloudflare-worker-loader', compatibilityDate, cpuMs: 10, subRequests: 0, externalNetwork: false, compression: 'CompressionStream/gzip' };
}

export function repositoryRuntimeCapabilities(env = {}) {
  const configured = typeof env.REPOSITORY_LOADER?.get === 'function' && !!env.REPOSITORY_CAMPAIGNS && !!env.REPOSITORY_TRIALS;
  return { schema: 'autoresearch.repository-runtime.v1', configured, supportsExecution: configured, supportsPlans: true, sourceAcquisition: 'verified-snapshot-import', providerCatalogs: 'reference-only', reason: configured ? 'Isolated JavaScript module execution is available. Shell, browser and database profiles still require adapters.' : 'Connect the Worker Loader and repository Durable Object bindings to execute the isolated JavaScript module profile.',
    profiles: [{ id: WORKERD_MODULE_PROFILE_ID, label: 'Isolated JavaScript module', configured, supportsExecution: configured, reason: configured ? null : 'Connect the Worker Loader and repository Durable Object bindings.', runtime: 'cloudflare-worker-loader', languages: ['javascript'], externalNetwork: false, commands: WORKERD_MODULE_COMMANDS, scope: 'One JavaScript ES module with an installed independent workload. Package installation, shell commands, browser and database adapters are not installed.' }],
    limits: REPOSITORY_RUNTIME_LIMITS, budget: { externalProviderCalls: 0, externalCharges: false, platformCompute: 'unpriced' },
    admission: 'Explicit prepare, baseline and search commands; no execution on reads or preparation.' };
}

/** Verify supplied bytes. A valid Git hash never grants access to an external Source service. */
export async function prepareRepositoryInput(input, { profile: configuredProfile, environment } = {}) {
  check(input && typeof input === 'object' && !Array.isArray(input), 'A repository execution input is required.');
  check(Object.keys(input).every(key => ['schema', 'definition', 'source', 'domain', 'profileId', 'entrypoint', 'workload'].includes(key)), 'Unknown repository execution input field.');
  check(input.schema === undefined || input.schema === REPOSITORY_INPUT_SCHEMA, 'Unsupported repository execution input.');
  check(input.profileId === undefined || input.profileId === WORKERD_MODULE_PROFILE_ID, 'This repository evaluator profile is not installed.');
  const source = input.source?.schema ? (await verifyRepositorySnapshot(input.source, { requireCommit: true }), input.source) : await createRepositorySnapshot(input.source);
  await verifyRepositorySnapshot(source, { requireCommit: true });
  const definition = normalizeGoalContract({ ...input.definition, search: input.definition?.search || { method: 'greedy' } });
  const issues = validateGoalContract(definition); check(issues.length === 0, issues.map(issue => issue.message).join(' '));
  check(definition.swarm.maxInFlight <= REPOSITORY_RUNTIME_LIMITS.maxInFlight, `This runner permits at most ${REPOSITORY_RUNTIME_LIMITS.maxInFlight} simultaneous trials.`);
  const profile = configuredProfile || await installedWorkerdProfile({ ...(input.entrypoint === undefined ? {} : { entrypoint: input.entrypoint }), ...(environment ? { environment } : {}) });
  const privateWorkload = input.workload || OWNED_WORKLOAD, workload = await createRepositoryWorkload(privateWorkload);
  check(canonicalJson(definition.repository.commands) === canonicalJson(WORKERD_MODULE_COMMANDS), 'The installed isolated-module profile requires its build, test and evaluate commands; it does not run arbitrary shell commands.');
  check(definition.repository.root === '.', 'The installed isolated-module profile uses the repository root.');
  const domain = normalizeRepositoryDomain(input.domain, source), bounds = domainSizeBounds(source, domain), mutationDomainDigest = await hashArtifact(domain);
  const contract = await createRepositoryContract(definition, { source, profile, workload, mutationDomainDigest });
  // Validate every single-coordinate alternative before reserving any work.
  for (let coordinate = 0; coordinate < domain.coordinates.length; coordinate++) for (let alternative = 1; alternative < domain.coordinates[coordinate].alternatives.length; alternative++) {
    const configuration = [...domain.baseline]; configuration[coordinate] = alternative;
    const snapshot = await createRepositorySnapshot({ repositoryId: source.repositoryId, files: repositoryFilesForConfiguration(source, domain, configuration) });
    await createRepositoryCandidate({ contract, parent: source, snapshot, hypothesis: domain.coordinates[coordinate].alternatives[alternative].label });
  }
  const normalizedDefinition = { ...definition, objectives: contract.objectives, constraints: contract.constraints, repository: contract.repository, systemLinks: contract.systemLinks };
  const baseline = await createRepositoryCandidate({ contract, parent: source, snapshot: source, trialId: 'baseline', hypothesis: 'Pinned repository baseline.' });
  const material = { source, domain, contract, fixtures: structuredClone(privateWorkload.fixtures), definition: normalizedDefinition, baseline, inputDigest: await hashArtifact({ schema: REPOSITORY_INPUT_SCHEMA, definition: normalizedDefinition, sourceDigest: source.digest, domain, profileDigest: profile.digest, workloadDigest: workload.digest }) };
  await preflightExecutionSizes(material, bounds);
  return material;
}

export async function candidateForProposal(material, proposal, parent) {
  const searchStep = { ...proposal.search, domainDigest: material.contract.mutationDomainDigest };
  const snapshot = await createRepositorySnapshot({ repositoryId: material.source.repositoryId, files: repositoryFilesForConfiguration(material.source, material.domain, proposal.configuration) });
  const descriptions = material.domain.coordinates.map((coordinate, index) => `${coordinate.path}: ${coordinate.alternatives[proposal.configuration[index]].label}`);
  const candidate = await createRepositoryCandidate({ contract: material.contract, parent, snapshot, trialId: proposal.id, searchStep, hypothesis: descriptions.join('; ').slice(0, 2000) });
  await verifyRepositoryCandidate(candidate, material.contract, { parent });
  return candidate;
}

export async function repositoryExampleInput({ profile } = {}) {
  const tree = await repositoryTreeIdentity(OWNED_REPOSITORY_FILES);
  const rawCommit = `tree ${tree.treeOid}\nauthor Autoresearch Example <example@invalid.test> 1796947200 +0000\ncommitter Autoresearch Example <example@invalid.test> 1796947200 +0000\n\nOwned JavaScript repository baseline\n`;
  const source = await createRepositorySnapshot({ repositoryId: 'owned-module-example-v1', files: OWNED_REPOSITORY_FILES, rawCommit });
  const definition = createRepositoryRecipeDefinition('custom');
  definition.name = 'Reduce module size without breaking behavior';
  definition.description = 'Measure the pinned JavaScript baseline, reject a smaller behavioral regression, and retain the correct smaller implementation.';
  definition.objectives = [{ id: 'correctness', label: 'Test failures', metric: 'test_failures', direction: 'minimize', unit: 'failures', target: null }, { id: 'size', label: 'Module gzip size', metric: 'initial_js_gzip_bytes', direction: 'minimize', unit: 'bytes', target: null }];
  definition.constraints = [{ id: 'required-tests', label: 'Required tests pass', metric: 'required_tests_passed', operator: '==', value: true, unit: '', severity: 'hard' }, { id: 'build', label: 'Module builds', metric: 'build_passed', operator: '==', value: true, unit: '', severity: 'hard' }];
  definition.repository = { ...definition.repository, commands: structuredClone(WORKERD_MODULE_COMMANDS), allowedPaths: ['src/normalize-tag.js'], evaluation: { ...definition.repository.evaluation, repetitions: 3, warmupRuns: 0 } };
  definition.selectionStrategy = 'lexicographic'; definition.search = { method: 'best-of-n', batchSize: 2, seed: 19 };
  definition.stop = { ...definition.stop, maxIterations: 2, maxMinutes: 5 };
  definition.swarm = { mode: 'parallel', agents: 2, maxInFlight: 2, strategy: 'hill-climb' };
  const input = { schema: REPOSITORY_INPUT_SCHEMA, profileId: WORKERD_MODULE_PROFILE_ID, definition, source, domain: { coordinates: [{ id: 'implementation', path: 'src/normalize-tag.js', alternatives: [{ id: 'smaller-regression', label: 'Smaller but drops lowercase behavior', content: OWNED_REGRESSION_SOURCE }, { id: 'smaller-correct', label: 'Smaller equivalent implementation', content: OWNED_IMPROVEMENT_SOURCE }] }] } };
  if (profile) { input.definition.repository.evaluation.harnessDigest = profile.harnessDigest; input.definition.repository.evaluation.environmentDigest = profile.environmentDigest; }
  return { name: definition.name, input, provenance: 'owned-example-source', note: 'This is a real small source repository and measured code execution example. It is not a live Source catalog record or a Runway deployment.' };
}
