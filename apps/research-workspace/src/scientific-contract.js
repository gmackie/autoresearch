/**
 * Scientific identity shared by the UI, coordinator, and owned evaluator.
 * No evaluation cases, model credentials, or executable user code belong here.
 */
import { hasSystemLinks, normalizeSystemLinks, systemLinksDigestInput, validateSystemLinks } from './system-links.js';
import { normalizeSearchPolicy, searchCandidateConfiguration } from './search-policy.js';

export const SCIENTIFIC_SCHEMA = 'autoresearch.scientific-contract.v1';
export const CANDIDATE_SCHEMA = 'autoresearch.retrieval-candidate.v1';
export const DATASET_SCHEMA = 'autoresearch.retrieval-dataset.v1';
export const OBSERVATION_SCHEMA = 'autoresearch.observation.v1';
export const BENCHMARK_ID = 'owned-retrieval-v1';
export const BENCHMARK_VERSION = 1;
export const SCIENTIFIC_LIMITS = Object.freeze({ maxBytes: 262144, maxCases: 200, maxDocuments: 100, maxText: 4096, maxObjectives: 16, maxObservations: 2000 });
const HASH = /^sha256:[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
const SPLITS = ['development', 'selection', 'holdout'];
const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

export class ScientificContractError extends Error {
  constructor(message, details = []) { super(message); this.name = 'ScientificContractError'; this.status = 400; this.details = details; }
}
function requireValue(condition, message) { if (!condition) throw new ScientificContractError(message); }
function jsonValue(value, depth = 0) {
  requireValue(depth <= 24, 'Scientific input is nested too deeply.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') { requireValue(Number.isFinite(value), 'Scientific inputs require finite numbers.'); return Object.is(value, -0) ? 0 : value; }
  if (Array.isArray(value)) return value.map(item => jsonValue(item, depth + 1));
  requireValue(plain(value), 'Scientific inputs must contain JSON values only.');
  const result = {};
  for (const key of Object.keys(value).sort()) {
    requireValue(!forbiddenKeys.has(key), 'Scientific input contains an unsupported key.');
    requireValue(value[key] !== undefined, `Scientific input ${key} cannot be undefined.`);
    result[key] = jsonValue(value[key], depth + 1);
  }
  return result;
}
export function canonicalJson(value) { return JSON.stringify(jsonValue(value)); }
export async function hashArtifact(value) {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return `sha256:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}
export function immutable(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { for (const child of Object.values(value)) immutable(child); Object.freeze(value); }
  return value;
}
export async function createArtifact(schema, fields) {
  requireValue(typeof schema === 'string' && schema.startsWith('autoresearch.'), 'Artifact schema is required.');
  const body = jsonValue({ ...fields, schema });
  delete body.digest;
  return immutable({ ...body, digest: await hashArtifact(body) });
}
export async function verifyArtifact(artifact, schema) {
  requireValue(plain(artifact) && HASH.test(artifact.digest || ''), 'A content-addressed artifact is required.');
  if (schema) requireValue(artifact.schema === schema, `Expected artifact schema ${schema}.`);
  const { digest, ...body } = artifact;
  requireValue(digest === await hashArtifact(body), 'Artifact digest does not match its content.');
  return true;
}

/** Definitions are data. The evaluator implements these named, versioned scorers. */
export const SCORER_REGISTRY = immutable({
  task_quality: { id: 'retrieval.recall@1', output: 'task_quality', unit: 'points', type: 'number', aggregation: 'mean', observationUnit: 'query', definition: '100 * retrieved_relevant / relevant_authorized; macro average across queries' },
  retrieval_precision: { id: 'retrieval.precision@1', output: 'retrieval_precision', unit: 'points', type: 'number', aggregation: 'mean', observationUnit: 'query', definition: '100 * retrieved_relevant / retrieved; zero when no document was returned' },
  retrieval_mrr: { id: 'retrieval.reciprocal-rank@1', output: 'retrieval_mrr', unit: 'points', type: 'number', aggregation: 'mean', observationUnit: 'query', definition: '100 / first relevant rank; zero when no relevant document was returned' },
  context_terms: { id: 'retrieval.context-terms@1', output: 'context_terms', unit: 'terms', type: 'number', aggregation: 'mean', observationUnit: 'query', definition: 'Count Unicode alphanumeric terms in returned document titles and bodies; not model tokens' },
  comparison_count: { id: 'retrieval.comparisons@1', output: 'comparison_count', unit: 'comparisons', type: 'number', aggregation: 'mean', observationUnit: 'query', definition: 'Actual query-term/document-field membership comparisons executed by the owned ranker; excludes sorting and policy checks' },
  critical_regressions: { id: 'retrieval.critical-regressions@1', output: 'critical_regressions', unit: 'failures', type: 'number', aggregation: 'sum', observationUnit: 'query', definition: 'Critical queries where baseline recall was 100 and candidate recall falls below 100' },
  quality_drop_pp: { id: 'retrieval.quality-drop@1', output: 'quality_drop_pp', unit: 'pp', type: 'number', aggregation: 'difference-of-means', observationUnit: 'query', definition: 'Pinned baseline task quality minus candidate task quality; negative values mean improvement' },
  permissions_preserved: { id: 'retrieval.authorization@1', output: 'permissions_preserved', unit: '', type: 'boolean', aggregation: 'all', observationUnit: 'query', definition: 'Every retrieved document passes the evaluator-owned tenant/public visibility predicate' },
  harness_immutable: { id: 'retrieval.harness-identity@1', output: 'harness_immutable', unit: '', type: 'boolean', aggregation: 'identity', observationUnit: 'trial', definition: 'Dataset, implementation, scorer bindings, baseline, and scientific contract content hashes match before evaluation' },
});

export const BASELINE_CONFIGURATION = immutable({ topK: 1, titleWeight: 0, removeStopWords: false, expandSynonyms: false, minScore: 0, lengthPenalty: 0 });
export const RETRIEVAL_PRESET = immutable({
  name: 'Improve retrieval quality',
  description: 'Optimize a real lexical retrieval benchmark, keeping its dataset, evaluator, and access rules fixed.',
  project: 'Autoresearch', scope: 'Retrieval configuration', selectionStrategy: 'lexicographic',
  objectives: [
    { id: 'retrieval-quality', label: 'Retrieve relevant evidence', metric: 'task_quality', unit: 'points', direction: 'maximize', target: 95, priority: 'primary', rank: 1 },
    { id: 'retrieval-precision', label: 'Keep results relevant', metric: 'retrieval_precision', unit: 'points', direction: 'maximize', target: 95, priority: 'secondary', rank: 2 },
    { id: 'context-terms', label: 'Use fewer context terms', metric: 'context_terms', unit: 'terms', direction: 'minimize', target: null, priority: 'tertiary', rank: 3 },
    { id: 'comparison-count', label: 'Reduce search comparisons', metric: 'comparison_count', unit: 'comparisons', direction: 'minimize', target: null, priority: 'quaternary', rank: 4 },
  ],
  constraints: [
    { id: 'critical-regressions', label: 'No critical regressions', metric: 'critical_regressions', operator: '<=', value: 0, unit: 'failures', severity: 'hard' },
    { id: 'permissions', label: 'Preserve access boundaries', metric: 'permissions_preserved', operator: '==', value: true, unit: '', severity: 'hard' },
    { id: 'frozen-harness', label: 'Keep the evaluator fixed', metric: 'harness_immutable', operator: '==', value: true, unit: '', severity: 'hard' },
  ],
  stop: { maxIterations: 12, budgetUsd: 2, maxMinutes: 10, plateauTrials: null, stopOnTarget: false },
  swarm: { mode: 'solo', agents: 1, maxInFlight: 1, strategy: 'hill-climb' },
  runner: { kind: 'benchmark', id: BENCHMARK_ID },
});
export function createBenchmarkCampaignInput(options = {}) {
  const input = options.optimization ? { ...options, ...options.optimization } : options;
  const defaults = JSON.parse(JSON.stringify(RETRIEVAL_PRESET));
  return { ...defaults, ...input, ...(input.systemLinks !== undefined ? { systemLinks: normalizeSystemLinks(input.systemLinks) } : {}), stop: { ...defaults.stop, ...input.stop }, swarm: { ...defaults.swarm, ...input.swarm }, runner: { kind: 'benchmark', id: BENCHMARK_ID } };
}

export function normalizeCandidateConfig(config = {}) {
  requireValue(plain(config), 'Candidate configuration must be an object.');
  for (const key of Object.keys(config)) requireValue(Object.hasOwn(BASELINE_CONFIGURATION, key), `Unsupported candidate parameter: ${key}.`);
  const next = { ...BASELINE_CONFIGURATION, ...config };
  requireValue(Number.isInteger(next.topK) && next.topK >= 1 && next.topK <= 5, 'topK must be an integer between 1 and 5.');
  requireValue(finite(next.titleWeight) && next.titleWeight >= 0 && next.titleWeight <= 4, 'titleWeight must be between 0 and 4.');
  requireValue(typeof next.removeStopWords === 'boolean' && typeof next.expandSynonyms === 'boolean', 'Retrieval switches must be booleans.');
  requireValue(finite(next.minScore) && next.minScore >= 0 && next.minScore <= 4, 'minScore must be between 0 and 4.');
  requireValue(finite(next.lengthPenalty) && next.lengthPenalty >= 0 && next.lengthPenalty <= 1, 'lengthPenalty must be between 0 and 1.');
  return immutable(next);
}
export async function createCandidateArtifact(configuration = BASELINE_CONFIGURATION, { parentDigest = null, trialId = null, hypothesis = 'Pinned retrieval baseline.' } = {}) {
  requireValue(parentDigest === null || HASH.test(parentDigest), 'Candidate parent digest is invalid.');
  requireValue(trialId === null || typeof trialId === 'string' && trialId.length <= 128, 'Candidate trial identity is invalid.');
  requireValue(typeof hypothesis === 'string' && hypothesis.length <= 1000, 'Candidate hypothesis is invalid.');
  return createArtifact(CANDIDATE_SCHEMA, { benchmark: BENCHMARK_ID, configuration: normalizeCandidateConfig(configuration), parentDigest, trialId, hypothesis });
}
export async function proposeBenchmarkCandidate({ seq = 1, iteration = seq, parent = null, lane = 0, seed = 0, trialId = null, searchStep = null, searchPolicy = null } = {}) {
  const parentConfig = normalizeCandidateConfig(parent?.configuration || parent || BASELINE_CONFIGURATION);
  requireValue(Number.isSafeInteger(iteration) && iteration > 0, 'Candidate iteration must be positive.');
  if (searchStep) {
    const configuration = searchCandidateConfiguration(parentConfig, searchStep, searchPolicy);
    const mutation = searchStep.operator.kind === 'sample' ? 'Sample the declared configuration space.' : searchStep.operator.kind === 'coordinate' ? `Test ${searchStep.operator.key} = ${searchStep.operator.value}.` : 'Test one bounded configuration change.';
    return createCandidateArtifact(configuration, { parentDigest: parent?.digest || null, trialId, hypothesis: `${searchStep.method}: ${mutation}` });
  }
  const laneIndex = typeof lane === 'number' ? lane : String(lane).split('').reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const seedIndex = typeof seed === 'number' ? seed : String(seed).split('').reduce((sum, char) => sum + char.charCodeAt(0), 0);
  requireValue(Number.isSafeInteger(laneIndex) && Number.isSafeInteger(seedIndex), 'Candidate proposal seed is invalid.');
  const choices = [
    ['titleWeight', Math.min(4, parentConfig.titleWeight + 1), 'Give exact title matches more weight.'],
    ['removeStopWords', !parentConfig.removeStopWords, 'Test stop-word removal for the query.'],
    ['expandSynonyms', !parentConfig.expandSynonyms, 'Test the pinned query synonym map.'],
    ['topK', parentConfig.topK < 5 ? parentConfig.topK + 1 : 1, 'Test the number of returned documents.'],
    ['minScore', parentConfig.minScore < 2 ? parentConfig.minScore + 1 : 0, 'Test a minimum retrieval score.'],
    ['lengthPenalty', parentConfig.lengthPenalty < .5 ? parentConfig.lengthPenalty + .25 : 0, 'Test document-length normalization.'],
    ['topK', parentConfig.topK > 1 ? parentConfig.topK - 1 : 2, 'Test a smaller context window.'],
    ['titleWeight', parentConfig.titleWeight > 0 ? parentConfig.titleWeight - 1 : 2, 'Test lower title weighting.'],
  ];
  const index = ((iteration - 1 + laneIndex * 3 + seedIndex) % choices.length + choices.length) % choices.length;
  const [key, value, hypothesis] = choices[index];
  return createCandidateArtifact({ ...parentConfig, [key]: value }, { parentDigest: parent?.digest || null, trialId, hypothesis });
}

async function measurementBinding(goal, registry) {
  const named = goal.measurement?.scorerId || goal.measurement?.scorer;
  const scorer = named ? Object.values(registry).find(item => item.id === named) : registry[goal.metric];
  requireValue(!!scorer, `Metric ${goal.metric} has no executable scorer binding.`);
  requireValue(scorer.type === 'number', `Objective ${goal.metric} requires a numeric scorer.`);
  requireValue(goal.unit === undefined || goal.unit === scorer.unit, `Metric ${goal.metric} must use unit ${scorer.unit || '(unitless)'}.`);
  return { scorerId: scorer.id, scorerDigest: await hashArtifact(scorer), output: scorer.output, aggregation: scorer.aggregation, observationUnit: scorer.observationUnit, unit: scorer.unit, split: 'development', missing: 'block' };
}
export function validateScientificContract(contract) {
  const errors = [];
  if (!plain(contract) || contract.schema !== SCIENTIFIC_SCHEMA) return ['Unsupported scientific contract schema.'];
  if (!Number.isSafeInteger(contract.version) || contract.version < 1) errors.push('A positive contract version is required.');
  if (!HASH.test(contract.digest || '')) errors.push('A contract digest is required.');
  if (!['single', 'lexicographic', 'pareto'].includes(contract.selectionStrategy)) errors.push('Unsupported selection strategy.');
  if (!Array.isArray(contract.objectives) || contract.objectives.length < 1 || contract.objectives.length > SCIENTIFIC_LIMITS.maxObjectives) errors.push('Choose between 1 and 16 objectives.');
  else {
    if (new Set(contract.objectives.map(goal => goal.metric)).size !== contract.objectives.length) errors.push('Objective metric keys must be unique.');
    contract.objectives.forEach((goal, index) => {
      if (!ID.test(goal.metric || '') || !['maximize', 'minimize'].includes(goal.direction) || goal.rank !== index + 1) errors.push(`Objective ${index + 1} is invalid.`);
      if (!goal.measurement || !HASH.test(goal.measurement.scorerDigest || '') || goal.measurement.missing !== 'block' || goal.measurement.split !== 'development') errors.push(`Objective ${index + 1} has no pinned measurement.`);
      if (goal.target !== null && !finite(goal.target)) errors.push(`Objective ${index + 1} target is invalid.`);
    });
  }
  if (!plain(contract.dataset) || !ID.test(contract.dataset.id || '') || !HASH.test(contract.dataset.digest || '')) errors.push('An immutable dataset manifest is required.');
  else for (const split of SPLITS) { const entry = contract.dataset.splits?.[split]; if (!entry || !HASH.test(entry.digest || '') || !Number.isInteger(entry.count) || entry.count < 1) errors.push(`Dataset ${split} split is invalid.`); }
  if (!plain(contract.baseline) || !HASH.test(contract.baseline.digest || '')) errors.push('A pinned baseline artifact is required.');
  if (!plain(contract.environment) || !HASH.test(contract.environment.harnessDigest || '') || !HASH.test(contract.environment.scorersDigest || '')) errors.push('A pinned evaluator environment is required.');
  if (!Array.isArray(contract.constraints) || contract.constraints.length > 32) errors.push('Up to 32 guardrail definitions are required.');
  else for (const rule of contract.constraints) {
    if (!ID.test(rule.id || '') || !ID.test(rule.metric || '') || !['hard', 'soft'].includes(rule.severity) || !['<=', '>=', '<', '>', '==', '!='].includes(rule.operator)) errors.push('A guardrail definition is invalid.');
    if (rule.severity === 'hard' && (!rule.measurement || !HASH.test(rule.measurement.scorerDigest || ''))) errors.push(`Hard guardrail ${rule.id} is unbound.`);
  }
  if (Object.hasOwn(contract, 'systemLinks') || Object.hasOwn(contract, 'systemLinksDigest')) {
    try {
      errors.push(...validateSystemLinks(contract.systemLinks).map(issue => issue.message));
      const links = systemLinksDigestInput(contract.systemLinks);
      if (!hasSystemLinks(links)) errors.push('Empty system links must be omitted from scientific identity.');
      if (canonicalJson(links) !== canonicalJson(contract.systemLinks)) errors.push('Scientific system links must contain canonical identity fields only.');
      if (!HASH.test(contract.systemLinksDigest || '')) errors.push('A system links digest is required.');
    } catch { errors.push('Scientific system links are invalid.'); }
  }
  if (Object.hasOwn(contract, 'search') || Object.hasOwn(contract, 'searchPolicyDigest')) {
    try {
      const search = normalizeSearchPolicy(contract.search);
      if (!search || canonicalJson(search) !== canonicalJson(contract.search)) errors.push('Scientific search settings must be canonical.');
      if (!HASH.test(contract.searchPolicyDigest || '')) errors.push('A search policy digest is required.');
    } catch (error) { errors.push(error.message); }
  }
  return errors;
}
export async function createScientificContract(raw, { dataset, baselineCandidate, environment, version = 1, parentDigest = null } = {}) {
  requireValue(plain(raw), 'A goal contract is required.');
  requireValue(Array.isArray(raw.objectives) && raw.objectives.length > 0 && raw.objectives.length <= SCIENTIFIC_LIMITS.maxObjectives, 'Choose between 1 and 16 objectives.');
  requireValue(Array.isArray(raw.constraints) && raw.constraints.length <= 32, 'Choose at most 32 guardrails.');
  requireValue(HASH.test(parentDigest || '') || parentDigest === null, 'Parent scientific digest is invalid.');
  const linkErrors = validateSystemLinks(raw.systemLinks);
  if (linkErrors.length) throw new ScientificContractError('System links are invalid.', linkErrors.map(issue => issue.message));
  const systemLinks = systemLinksDigestInput(raw.systemLinks);
  // An absent/empty link set preserves previously recorded scientific digests.
  const linkedContext = hasSystemLinks(systemLinks) ? { systemLinks, systemLinksDigest: await hashArtifact(systemLinks) } : {};
  const search = normalizeSearchPolicy(raw.search);
  const searchContext = search ? { search, searchPolicyDigest: await hashArtifact(search) } : {};
  const objectives = [];
  for (const [index, goal] of raw.objectives.entries()) {
    requireValue(plain(goal) && ID.test(goal.metric || '') && typeof goal.label === 'string' && goal.label.length > 0 && goal.label.length <= 160, `Objective ${index + 1} needs a label and valid metric key.`);
    const binding = await measurementBinding(goal, SCORER_REGISTRY);
    objectives.push({ id: goal.id || goal.metric, label: goal.label, metric: goal.metric, unit: binding.unit, direction: goal.direction, target: goal.target ?? null, rank: index + 1, priority: ['primary', 'secondary', 'tertiary', 'quaternary'][index] || `priority-${index + 1}`, measurement: binding });
  }
  const constraints = [];
  for (const rule of raw.constraints) {
    requireValue(plain(rule) && ID.test(rule.id || '') && ID.test(rule.metric || ''), 'Every guardrail needs a valid identity and metric.');
    requireValue(['<=', '>=', '<', '>', '==', '!='].includes(rule.operator), `Unsupported guardrail operator for ${rule.id}.`);
    requireValue(['hard', 'soft'].includes(rule.severity), `Guardrail ${rule.id} must have an explicit severity.`);
    const scorer = SCORER_REGISTRY[rule.metric];
    requireValue(!!scorer || rule.severity === 'soft', `Hard guardrail ${rule.metric} has no executable scorer binding.`);
    if (scorer) {
      requireValue(scorer.type === 'boolean' ? typeof rule.value === 'boolean' && ['==', '!='].includes(rule.operator) : finite(rule.value), `Guardrail ${rule.id} target type does not match its scorer.`);
      requireValue(rule.unit === undefined || rule.unit === scorer.unit, `Guardrail ${rule.id} unit does not match its scorer.`);
    }
    constraints.push({ id: rule.id, label: rule.label || rule.id, metric: rule.metric, operator: rule.operator, value: rule.value, unit: rule.unit || '', severity: rule.severity, measurement: scorer ? { scorerId: scorer.id, scorerDigest: await hashArtifact(scorer), output: scorer.output, missing: 'block' } : null });
  }
  requireValue(new Set(constraints.map(rule => rule.id)).size === constraints.length, 'Guardrail identities must be unique.');
  await verifyArtifact(baselineCandidate, CANDIDATE_SCHEMA);
  const contract = await createArtifact(SCIENTIFIC_SCHEMA, {
    version, parentDigest, benchmark: BENCHMARK_ID, objectives, constraints,
    selectionStrategy: raw.selectionStrategy || 'lexicographic',
    selectionPolicy: { id: raw.selectionStrategy || 'lexicographic', version: 1, ties: 'exact-numeric', reference: 'recorded-incumbent', hardGuardrailsFirst: true },
    dataset, baseline: baselineCandidate, environment,
    ...linkedContext,
    ...searchContext,
    mutationScope: { kind: 'retrieval-configuration', allowedKeys: Object.keys(BASELINE_CONFIGURATION).sort(), candidateSchema: CANDIDATE_SCHEMA },
  });
  const errors = validateScientificContract(contract);
  if (errors.length) throw new ScientificContractError('The scientific contract is invalid.', errors);
  return contract;
}
export async function verifyScientificContract(contract) {
  const errors = validateScientificContract(contract);
  if (errors.length) throw new ScientificContractError('The scientific contract is invalid.', errors);
  await verifyArtifact(contract, SCIENTIFIC_SCHEMA);
  if (contract.systemLinks) requireValue(contract.systemLinksDigest === await hashArtifact(systemLinksDigestInput(contract.systemLinks)), 'System links digest does not match the pinned context.');
  if (contract.search) requireValue(contract.searchPolicyDigest === await hashArtifact(normalizeSearchPolicy(contract.search)), 'Search policy digest does not match the pinned method.');
  await verifyArtifact(contract.baseline, CANDIDATE_SCHEMA);
  normalizeCandidateConfig(contract.baseline.configuration);
  for (const goal of contract.objectives) {
    const scorer = Object.values(SCORER_REGISTRY).find(item => item.id === goal.measurement.scorerId);
    requireValue(!!scorer && goal.measurement.scorerDigest === await hashArtifact(scorer), `Scorer identity changed for ${goal.metric}.`);
    requireValue(goal.measurement.output === scorer.output && goal.measurement.unit === scorer.unit && goal.measurement.aggregation === scorer.aggregation && goal.unit === scorer.unit, `Scorer binding changed for ${goal.metric}.`);
  }
  for (const rule of contract.constraints) if (rule.measurement) {
    const scorer = SCORER_REGISTRY[rule.metric];
    requireValue(!!scorer && rule.measurement.scorerId === scorer.id && rule.measurement.scorerDigest === await hashArtifact(scorer), `Guardrail scorer identity changed for ${rule.id}.`);
  }
  return true;
}

/** Strict bounded JSON imports, suitable for a request already limited at transport. */
export function parseScientificImport(value, kind) {
  let parsed = value;
  if (typeof value === 'string') { requireValue(new TextEncoder().encode(value).byteLength <= SCIENTIFIC_LIMITS.maxBytes, 'Scientific import is too large.'); try { parsed = JSON.parse(value); } catch { throw new ScientificContractError('Scientific import is not valid JSON.'); } }
  const normalized = jsonValue(parsed);
  requireValue(new TextEncoder().encode(canonicalJson(normalized)).byteLength <= SCIENTIFIC_LIMITS.maxBytes, 'Scientific import is too large.');
  if (kind === 'observations') {
    requireValue(Array.isArray(normalized) && normalized.length <= SCIENTIFIC_LIMITS.maxObservations, 'Observation import is too large or is not an array.');
    const ids = new Set();
    for (const row of normalized) {
      requireValue(plain(row) && row.schema === OBSERVATION_SCHEMA && ID.test(row.caseId || '') && SPLITS.includes(row.split) && ID.test(row.metric || '') && HASH.test(row.contractDigest || '') && HASH.test(row.candidateDigest || '') && HASH.test(row.scorerDigest || ''), 'Observation provenance is incomplete.');
      requireValue(Number.isInteger(row.repeat) && row.repeat >= 0, 'Observation repeat must be a nonnegative integer.');
      requireValue(row.clusterId === undefined || ID.test(row.clusterId), 'Observation cluster identity is invalid.');
      requireValue(row.status === 'measured' && finite(row.value) || row.status === 'missing' && row.value === null && typeof row.reason === 'string' && row.reason.length > 0, 'Observation must be finite or explicitly missing.');
      const key = `${row.caseId}:${row.split}:${row.metric}:${row.repeat}:${row.candidateDigest}`;
      requireValue(!ids.has(key), 'Observation import contains a duplicate scientific identity.'); ids.add(key);
    }
  } else if (kind === 'dataset') {
    requireValue(plain(normalized) && normalized.schema === DATASET_SCHEMA && ID.test(normalized.id || '') && Number.isInteger(normalized.version) && normalized.version >= 1, 'Dataset identity is invalid.');
    requireValue(Array.isArray(normalized.documents) && normalized.documents.length > 0 && normalized.documents.length <= SCIENTIFIC_LIMITS.maxDocuments, 'Dataset document count is invalid.');
    const documentIds = new Set();
    for (const doc of normalized.documents) {
      requireValue(ID.test(doc.id || '') && !documentIds.has(doc.id), 'Document IDs must be valid and unique.'); documentIds.add(doc.id);
      requireValue(typeof doc.title === 'string' && doc.title.length > 0 && doc.title.length <= 256 && typeof doc.text === 'string' && doc.text.length > 0 && doc.text.length <= SCIENTIFIC_LIMITS.maxText, 'Document text is invalid or too long.');
      requireValue(ID.test(doc.tenant || '') || doc.tenant === 'public', 'Document tenant is required.');
    }
    const caseIds = new Set(), queries = new Set(), clusterSplits = new Map(); let count = 0;
    for (const split of SPLITS) {
      const rows = normalized.splits?.[split]; requireValue(Array.isArray(rows) && rows.length > 0, `Dataset ${split} split is required.`);
      for (const row of rows) {
        requireValue(ID.test(row.id || '') && !caseIds.has(row.id), 'Case identities must be unique across splits.'); caseIds.add(row.id); count++;
        requireValue(typeof row.query === 'string' && row.query.length > 0 && row.query.length <= 512 && ID.test(row.tenant || ''), 'Case query and tenant are required.');
        const queryIdentity = `${row.tenant}:${row.query.trim().toLowerCase().replace(/\s+/g, ' ')}`;
        requireValue(!queries.has(queryIdentity), 'Dataset repeats a query identity across cases or splits.'); queries.add(queryIdentity);
        if (row.clusterId !== undefined) {
          requireValue(ID.test(row.clusterId), 'Dataset cluster identity is invalid.');
          requireValue(!clusterSplits.has(row.clusterId) || clusterSplits.get(row.clusterId) === split, 'A related case cluster cannot cross evaluation splits.');
          clusterSplits.set(row.clusterId, split);
        }
        requireValue(Array.isArray(row.relevant) && row.relevant.length > 0 && new Set(row.relevant).size === row.relevant.length && row.relevant.every(id => documentIds.has(id)), 'Case relevance labels reference missing or duplicate documents.');
        requireValue(typeof row.critical === 'boolean', 'Critical case designation must be explicit.');
        requireValue(row.relevant.every(id => { const doc = normalized.documents.find(item => item.id === id); return doc.tenant === 'public' || doc.tenant === row.tenant; }), 'A relevant document lies outside the case access boundary.');
      }
    }
    requireValue(count <= SCIENTIFIC_LIMITS.maxCases, 'Dataset has too many cases.');
  } else throw new ScientificContractError('Unsupported scientific import kind.');
  return immutable(normalized);
}
