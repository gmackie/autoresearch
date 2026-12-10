/** Search controls are independent of objective ranking and worker concurrency. */
export const SEARCH_POLICY_SCHEMA = 'autoresearch.search-policy.v1';
export const SEARCH_STEP_SCHEMA = 'autoresearch.search-step.v1';
export const SEARCH_METHODS = Object.freeze([
  { id: 'greedy', label: 'Greedy hill climb', description: 'Change one thing, retain improvements, and explore from the current best eligible candidate.', parameters: [], bestFor: 'Small code or configuration changes with fast feedback.' },
  { id: 'best-of-n', label: 'Best of N', description: 'Evaluate a group of alternatives from one fixed parent, then select after the whole group finishes.', parameters: ['batchSize'], bestFor: 'Comparing independent implementations or hypotheses fairly.' },
  { id: 'coordinate', label: 'Coordinate sweep', description: 'Hold the parent fixed while testing the allowed values of one parameter, then move to the next parameter.', parameters: [], bestFor: 'Explicit, bounded configuration knobs.' },
  { id: 'random-search', label: 'Random search', description: 'Sample independent configurations from the declared search space with a reproducible seed.', parameters: [], bestFor: 'Establishing a search baseline or exploring interacting knobs.' },
  { id: 'random-restart', label: 'Random restart', description: 'Hill climb within each lane; start a new seeded trajectory after a run of non-improving trials.', parameters: ['restartAfter'], bestFor: 'Escaping a local plateau while preserving the global best.' },
  { id: 'beam', label: 'Beam search', description: 'Retain a bounded set of distinct eligible parents and expand them in turn.', parameters: ['beamWidth'], bestFor: 'Keeping several promising approaches alive.' },
].map(Object.freeze));
export const DEFAULT_SEARCH_POLICY = Object.freeze({ schema: SEARCH_POLICY_SCHEMA, method: 'greedy', batchSize: 4, beamWidth: 3, restartAfter: 8, seed: 0 });
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const keys = new Set(Object.keys(DEFAULT_SEARCH_POLICY));
const check = (condition, message) => { if (!condition) throw new SearchPolicyError(message); };
export class SearchPolicyError extends Error {
  constructor(message) { super(message); this.name = 'SearchPolicyError'; this.status = 400; }
}
/** Missing means legacy behavior. Supplied definitions are strict and detached. */
export function normalizeSearchPolicy(input) {
  if (input == null) return null;
  check(plain(input), 'Search settings must be an object.');
  for (const key of Object.keys(input)) check(keys.has(key), `Unknown search setting: ${key}.`);
  check(input.schema === undefined || input.schema === SEARCH_POLICY_SCHEMA, 'Unsupported search policy schema.');
  const policy = { ...DEFAULT_SEARCH_POLICY, ...input, schema: SEARCH_POLICY_SCHEMA };
  check(SEARCH_METHODS.some(method => method.id === policy.method), 'Choose a supported search method.');
  for (const [key, min, max, label] of [['batchSize', 2, 16, 'Alternatives per group'], ['beamWidth', 2, 16, 'Beam width'], ['restartAfter', 1, 1000, 'Restart patience'], ['seed', 0, 4294967295, 'Search seed']]) {
    check(Number.isSafeInteger(policy[key]) && policy[key] >= min && policy[key] <= max, `${label} must be a whole number from ${min} to ${max}.`);
  }
  return Object.freeze(policy);
}
export function effectiveSearchPolicy(input) { return normalizeSearchPolicy(input) || DEFAULT_SEARCH_POLICY; }
export function validateSearchPolicy(input) {
  try { normalizeSearchPolicy(input); return []; } catch (error) { return [{ section: 'search', message: error.message }]; }
}

/** The owned evaluator's discrete mutation space; arbitrary repository knobs need their own adapter. */
export const RETRIEVAL_SEARCH_SPACE = Object.freeze({
  titleWeight: Object.freeze([0, 1, 2, 3, 4]),
  removeStopWords: Object.freeze([false, true]),
  expandSynonyms: Object.freeze([false, true]),
  topK: Object.freeze([1, 2, 3, 4, 5]),
  minScore: Object.freeze([0, 1, 2, 3, 4]),
  lengthPenalty: Object.freeze([0, .25, .5, .75, 1]),
});
export const SEARCH_COORDINATES = Object.freeze(Object.keys(RETRIEVAL_SEARCH_SPACE));
export function coordinateAlternatives(configuration, key) {
  check(Object.hasOwn(RETRIEVAL_SEARCH_SPACE, key), 'Unknown search coordinate.');
  return RETRIEVAL_SEARCH_SPACE[key].filter(value => value !== configuration[key]);
}
export function searchNeighbors(configuration) {
  return SEARCH_COORDINATES.flatMap(key => coordinateAlternatives(configuration, key).map(value => ({ key, value })));
}
function randomUnit(seed, step, index) {
  let value = (seed ^ Math.imul(step + 1, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b)) >>> 0;
  value ^= value >>> 16; value = Math.imul(value, 0x7feb352d); value ^= value >>> 15;
  value = Math.imul(value, 0x846ca68b); value ^= value >>> 16;
  return (value >>> 0) / 4294967296;
}
export function searchSeedIndex(seed, sequence, length) {
  check(Number.isSafeInteger(length) && length > 0, 'Search space must contain an alternative.');
  return Math.floor(randomUnit(seed, sequence, 0) * length);
}
export function validateSearchStep(step, policy) {
  const p = effectiveSearchPolicy(policy);
  check(plain(step) && step.schema === SEARCH_STEP_SCHEMA, 'A pinned search step is required.');
  const allowed = new Set(['schema', 'method', 'sequence', 'seed', 'parentTrialId', 'scope', 'operator', 'cohortId', 'cohortIndex', 'cohortSize', 'coordinate', 'trajectoryId', 'trajectoryStep', 'restarted', 'beamParentRank', 'beamParents']);
  for (const key of Object.keys(step)) check(allowed.has(key), `Unknown search step field: ${key}.`);
  check(step.method === p.method && step.seed === p.seed, 'Search step differs from the pinned policy.');
  check(Number.isSafeInteger(step.sequence) && step.sequence > 0, 'Search step sequence is invalid.');
  check(typeof step.parentTrialId === 'string' && step.parentTrialId.length > 0 && step.parentTrialId.length <= 256, 'Search step parent is invalid.');
  check(typeof step.scope === 'string' && step.scope.length > 0 && step.scope.length <= 256, 'Search step lane is invalid.');
  check(plain(step.operator), 'Search step operator is invalid.');
  if (step.operator.kind === 'neighbor') {
    check(Object.keys(step.operator).every(key => ['kind', 'index'].includes(key)) && Number.isSafeInteger(step.operator.index) && step.operator.index >= 0, 'Search neighbor operator is invalid.');
  } else if (step.operator.kind === 'coordinate') {
    check(Object.keys(step.operator).every(key => ['kind', 'key', 'value'].includes(key)) && Object.hasOwn(RETRIEVAL_SEARCH_SPACE, step.operator.key) && RETRIEVAL_SEARCH_SPACE[step.operator.key].includes(step.operator.value), 'Search coordinate operator is invalid.');
  } else check(step.operator.kind === 'sample' && Object.keys(step.operator).length === 1, 'Search mutation operator is invalid.');
  if (['best-of-n', 'coordinate'].includes(p.method)) {
    check(typeof step.cohortId === 'string' && step.cohortId.length > 0 && step.cohortId.length <= 256 && Number.isSafeInteger(step.cohortSize) && step.cohortSize >= 1 && step.cohortSize <= 16 && Number.isSafeInteger(step.cohortIndex) && step.cohortIndex >= 0 && step.cohortIndex < step.cohortSize, 'Search cohort is invalid.');
    if (p.method === 'best-of-n') check(step.cohortSize <= p.batchSize && step.operator.kind === 'neighbor', 'Best-of-N group exceeds its policy.');
    if (p.method === 'coordinate') check(step.coordinate === step.operator.key && step.operator.kind === 'coordinate', 'Coordinate step does not match its sweep.');
  }
  if (p.method === 'random-search') check(step.operator.kind === 'sample' && step.parentTrialId === 'baseline', 'Random search must sample independently from the pinned baseline.');
  if (p.method === 'random-restart') check(typeof step.trajectoryId === 'string' && step.trajectoryId.length > 0 && Number.isSafeInteger(step.trajectoryStep) && step.trajectoryStep >= 0 && typeof step.restarted === 'boolean' && (step.restarted ? step.operator.kind === 'sample' && step.parentTrialId === 'baseline' : step.operator.kind === 'neighbor'), 'Random-restart trajectory is invalid.');
  if (p.method === 'beam') check(Array.isArray(step.beamParents) && step.beamParents.length >= 1 && step.beamParents.length <= p.beamWidth && step.beamParents.every(id => typeof id === 'string' && id.length <= 256) && new Set(step.beamParents).size === step.beamParents.length && Number.isSafeInteger(step.beamParentRank) && step.beamParentRank >= 0 && step.beamParentRank < step.beamParents.length && step.beamParents[step.beamParentRank] === step.parentTrialId && step.operator.kind === 'neighbor', 'Beam parent set is invalid.');
  if (p.method === 'greedy') check(step.operator.kind === 'neighbor', 'Greedy search must use a local mutation.');
  return true;
}
/** A proposal is a pure function of its pinned parent and admitted search step. */
export function searchCandidateConfiguration(parent, step, policy) {
  validateSearchStep(step, policy);
  const configuration = { ...parent };
  if (step.operator.kind === 'sample') {
    SEARCH_COORDINATES.forEach((key, index) => { const values = RETRIEVAL_SEARCH_SPACE[key]; configuration[key] = values[Math.floor(randomUnit(step.seed, step.sequence, index + 1) * values.length)]; });
  } else {
    const alternatives = searchNeighbors(configuration);
    const change = step.operator.kind === 'coordinate' ? step.operator : alternatives[step.operator.index % alternatives.length];
    check(change.value !== configuration[change.key], 'Search mutation must change its selected coordinate.');
    configuration[change.key] = change.value;
  }
  return configuration;
}
