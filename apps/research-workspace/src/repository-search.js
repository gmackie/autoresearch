import { effectiveSearchPolicy, searchSeedIndex } from './search-policy.js';
import { explainObjectiveComparison } from './research-engine.js';

export const REPOSITORY_DOMAIN_SCHEMA = 'autoresearch.repository-domain.v1';
export const REPOSITORY_SEARCH_STEP_SCHEMA = 'autoresearch.repository-search-step.v1';
const encoder = new TextEncoder();
const check = (ok, message) => { if (!ok) throw Object.assign(new Error(message), { status: 422 }); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const key = values => JSON.stringify(values);
const finished = trial => ['completed', 'failed', 'cancelled', 'canceled'].includes(trial.status);
const eligible = trial => trial?.status === 'completed' && trial.eligible === true && !trial.selectionPending;
const idPattern = /^[A-Za-z0-9_.-]{1,80}$/;
const order = (a, b) => (a.seq || 0) - (b.seq || 0) || String(a.id).localeCompare(String(b.id));
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const validText = value => typeof value === 'string' && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value);

/** A finite, versioned domain of exact file replacements. Zero is the pinned source. */
export function normalizeRepositoryDomain(raw, source) {
  check(object(raw) && Object.keys(raw).every(k => ['schema', 'coordinates'].includes(k)), 'A bounded repository mutation domain is required.');
  check(raw.schema === undefined || raw.schema === REPOSITORY_DOMAIN_SCHEMA, 'Unsupported repository mutation domain.');
  check(Array.isArray(raw.coordinates) && raw.coordinates.length > 0 && raw.coordinates.length <= 8, 'Declare one to eight repository coordinates.');
  check(Array.isArray(source?.files) && source.files.every(file => validText(file.content)), 'A verified source snapshot is required.');
  const files = new Map(source.files.map(file => [file.path, file]));
  const paths = new Set(); let bytes = 0, alternatives = 0;
  const coordinates = raw.coordinates.map((coordinate, index) => {
    check(object(coordinate) && Object.keys(coordinate).every(k => ['id', 'path', 'alternatives'].includes(k)), 'Unknown repository coordinate field.');
    const id = coordinate.id ?? `file-${index + 1}`;
    check(typeof id === 'string' && idPattern.test(id) && typeof coordinate.path === 'string' && files.has(coordinate.path) && !paths.has(coordinate.path), 'Each coordinate needs a distinct existing source path and a bounded ID.');
    paths.add(coordinate.path);
    check(Array.isArray(coordinate.alternatives) && coordinate.alternatives.length > 0 && coordinate.alternatives.length <= 15, 'Each coordinate needs one to fifteen alternatives.');
    const seen = new Set([files.get(coordinate.path).content]), ids = new Set(['baseline']);
    const variants = [{ id: 'baseline', label: 'Pinned source', content: files.get(coordinate.path).content }];
    for (const alternative of coordinate.alternatives) {
      check(object(alternative) && Object.keys(alternative).every(k => ['id', 'label', 'content'].includes(k)), 'Unknown repository alternative field.');
      check(typeof alternative.id === 'string' && idPattern.test(alternative.id) && !ids.has(alternative.id) && validText(alternative.content) && !seen.has(alternative.content), 'Alternatives need distinct IDs and different exact UTF-8 source content.');
      check(alternative.label === undefined || typeof alternative.label === 'string' && alternative.label.length <= 160 && !/[\u0000-\u001f\u007f]/.test(alternative.label), 'Alternative label must be bounded text without control characters.');
      bytes += encoder.encode(alternative.content).byteLength; alternatives += 1;
      check(bytes <= 256 * 1024 && alternatives <= 64, 'Repository mutation domain exceeds its bounded capacity.');
      seen.add(alternative.content); ids.add(alternative.id);
      variants.push({ id: alternative.id, label: alternative.label || alternative.id, content: alternative.content });
    }
    return { id, path: coordinate.path, alternatives: variants };
  });
  check(new Set(coordinates.map(coordinate => coordinate.id)).size === coordinates.length, 'Coordinate IDs must be distinct.');
  return freeze({ schema: REPOSITORY_DOMAIN_SCHEMA, coordinates, baseline: coordinates.map(() => 0), combinations: coordinates.reduce((count, coordinate) => count * coordinate.alternatives.length, 1) });
}

export function repositoryFilesForConfiguration(source, domain, configuration) {
  check(Array.isArray(configuration) && configuration.length === domain.coordinates.length, 'Repository configuration has the wrong dimensions.');
  const files = new Map(source.files.map(file => [file.path, file]));
  const replacements = new Map(domain.coordinates.map((coordinate, index) => {
    check(files.has(coordinate.path) && coordinate.alternatives[0]?.content === files.get(coordinate.path).content, 'The repository domain differs from its pinned source.');
    check(Number.isSafeInteger(configuration[index]) && configuration[index] >= 0 && configuration[index] < coordinate.alternatives.length, 'Repository configuration is outside its pinned domain.');
    return [coordinate.path, coordinate.alternatives[configuration[index]].content];
  }));
  check(replacements.size === domain.coordinates.length, 'Repository coordinates must identify distinct source files.');
  return source.files.map(file => ({ path: file.path, mode: file.mode, content: replacements.has(file.path) ? replacements.get(file.path) : file.content }));
}

const comparison = (state, a, b) => explainObjectiveComparison({ ...state.definition, baselineMetrics: state.baseline?.metrics || {} }, a, b);
export function repositoryBest(state, scope = null) {
  let best = eligible(state.baseline) ? state.baseline : null;
  for (const trial of state.trials.filter(candidate => eligible(candidate) && (!scope || scope === 'shared' || candidate.search?.scope === scope)).sort(order)) {
    if (!best || comparison(state, trial, best).outcome === 'better') best = trial;
  }
  return best;
}

function neighbors(domain, configuration, coordinate) {
  return domain.coordinates.flatMap((entry, index) => coordinate !== undefined && coordinate !== index ? [] : entry.alternatives.flatMap((_, value) => {
    if (configuration[index] === value) return [];
    const next = [...configuration]; next[index] = value;
    return [{ configuration: next, coordinate: entry.id, coordinateIndex: index, value }];
  }));
}
function gcd(left, right) { while (right) [left, right] = [right, left % right]; return left; }
function configurationAt(domain, ordinal) { return domain.coordinates.map(coordinate => { const value = ordinal % coordinate.alternatives.length; ordinal = Math.floor(ordinal / coordinate.alternatives.length); return value; }); }
/** A complete seeded permutation, not probabilistic probes that can falsely exhaust. */
function sampleUnused(domain, seed, sequence, seen) {
  if (seen.size >= domain.combinations) return null;
  const offset = searchSeedIndex(seed, 0, domain.combinations);
  let stride = searchSeedIndex(seed ^ 0xa511e9b3, 1, domain.combinations - 1) + 1;
  while (gcd(stride, domain.combinations) !== 1) stride = stride % (domain.combinations - 1) + 1;
  // More than seen.size distinct positions must contain an unused configuration.
  for (let attempt = 0; attempt <= seen.size; attempt += 1) {
    const ordinal = (offset + ((sequence - 1 + attempt) % domain.combinations) * stride) % domain.combinations;
    const configuration = configurationAt(domain, ordinal);
    if (!seen.has(key(configuration))) return { configuration, ordinal };
  }
  return null;
}
function archiveFor(state, scope, width) {
  const pool = [state.baseline, ...state.trials.filter(trial => eligible(trial) && (scope === 'shared' || trial.search?.scope === scope))].sort(order);
  const distinct = pool.filter((candidate, index) => pool.findIndex(other => key(other.configuration) === key(candidate.configuration)) === index);
  if (state.definition.selectionStrategy !== 'pareto') return distinct.sort((a, b) => comparison(state, a, b).outcome === 'better' ? -1 : comparison(state, b, a).outcome === 'better' ? 1 : order(a, b)).slice(0, width);
  // Stable nondominated layers preserve Pareto semantics without a non-transitive sort.
  const ranked = []; let remaining = distinct;
  while (remaining.length && ranked.length < width) {
    const front = remaining.filter(candidate => !remaining.some(other => other !== candidate && comparison(state, other, candidate).outcome === 'better')).sort(order);
    check(front.length > 0, 'Repository objective dominance is inconsistent.'); ranked.push(...front);
    const ids = new Set(front.map(candidate => candidate.id)); remaining = remaining.filter(candidate => !ids.has(candidate.id));
  }
  return ranked.slice(0, width);
}
function trajectoryFor(state, agent, scope, sequence, policy) {
  const lane = state.trials.filter(trial => trial.search?.agent === agent && trial.search?.scope === scope).sort(order);
  const currentId = lane.at(-1)?.search?.trajectoryId || `${scope}:agent-${agent}:trajectory-0`;
  const trajectory = lane.filter(trial => trial.search?.trajectoryId === currentId);
  const anchor = trajectory.findLastIndex(trial => trial.improved === true || trial.search?.restarted && eligible(trial));
  const stalled = trajectory.length - anchor - 1;
  const restarted = trajectory.length > 0 && stalled >= policy.restartAfter;
  const lineage = trajectory.filter(eligible);
  if (trajectory.length && !trajectory[0].search?.restarted) {
    const origin = trajectory[0].parentId === state.baseline.id ? state.baseline : state.trials.find(trial => trial.id === trajectory[0].parentId);
    if (eligible(origin)) lineage.unshift(origin);
  }
  const parent = !restarted && lineage.length ? lineage.reduce((best, candidate) => comparison(state, candidate, best).outcome === 'better' ? candidate : best) : repositoryBest(state, scope);
  return { parent: parent || state.baseline, trajectoryId: restarted ? `${scope}:agent-${agent}:trajectory-${sequence}` : currentId, trajectoryStep: restarted ? 0 : trajectory.length, restarted, restartReason: restarted ? 'plateau' : null };
}

/** Plan a complete durable group. The caller persists all members atomically. */
export function planRepositoryGroup(state, allowance = 1) {
  check(Number.isSafeInteger(allowance) && allowance >= 1 && allowance <= 16, 'Invalid repository admission capacity.');
  const policy = effectiveSearchPolicy(state.definition.search), domain = state.domain;
  check(eligible(state.baseline), 'Measure an eligible baseline before searching.');
  if (state.trials.some(trial => !finished(trial))) return { proposals: [], reason: 'The current comparison group is still running.' };
  if (state.trials.some(trial => trial.selectionPending)) return { proposals: [], reason: 'The completed comparison group must resolve before another group starts.' };
  const maxIterations = state.definition.stop?.maxIterations ?? null;
  check(maxIterations === null || Number.isSafeInteger(maxIterations) && maxIterations >= 0, 'Repository iteration limit is invalid.');
  const remaining = maxIterations === null ? Infinity : Math.max(0, maxIterations - state.trials.length);
  if (remaining === 0) return { proposals: [], reason: 'Iteration limit reached.' };
  const capacity = Math.min(allowance, remaining), group = (state.groupSequence || 0) + 1;
  const first = Math.max(0, ...state.trials.map(trial => trial.seq || 0)) + 1;
  const seen = new Set([key(domain.baseline), ...state.trials.map(trial => key(trial.configuration))]);
  const mode = state.definition.swarm?.mode || 'solo', agents = mode === 'solo' ? 1 : state.definition.swarm?.agents || 1;
  check(['solo', 'parallel', 'islands'].includes(mode) && Number.isSafeInteger(agents) && agents >= 1 && agents <= 16, 'Repository swarm topology is invalid.');
  const scopeFor = agent => mode === 'islands' ? `island-${agent + 1}` : 'shared';
  const proposals = [];
  let requested = ['best-of-n', 'coordinate'].includes(policy.method) ? policy.method === 'best-of-n' ? policy.batchSize : 1 : agents;
  let available = 0;
  const append = (choice, parent, agent, scope, extra = {}) => {
    const sequence = first + proposals.length;
    seen.add(key(choice.configuration));
    proposals.push({ id: `candidate-${sequence}`, seq: sequence, configuration: choice.configuration, parentId: parent.id, selectionPending: true,
      search: { schema: REPOSITORY_SEARCH_STEP_SCHEMA, method: policy.method, sequence, seed: policy.seed, scope, agent, parentTrialId: parent.id, groupId: `group-${group}`, operator: { kind: extra.operator || 'neighbor', ...(choice.coordinate ? { coordinate: choice.coordinate, value: choice.value } : {}), ...(choice.ordinal !== undefined ? { ordinal: choice.ordinal } : {}) }, ...Object.fromEntries(Object.entries(extra).filter(([name]) => name !== 'operator')) } });
  };
  if (['best-of-n', 'coordinate'].includes(policy.method)) {
    const previousGroup = state.trials.filter(trial => trial.search?.groupId === `group-${state.groupSequence}`).sort(order);
    const firstOwner = mode === 'islands' ? ((previousGroup[0]?.search?.groupOwnerAgent ?? -1) + 1) % agents : 0;
    for (let lane = 0; lane < (mode === 'islands' ? agents : 1); lane += 1) {
      const owner = (firstOwner + lane) % agents, scope = scopeFor(owner), parent = repositoryBest(state, scope) || state.baseline;
      let coordinate, choices;
      if (policy.method === 'coordinate') {
        const previous = state.trials.filter(trial => trial.search?.scope === scope && trial.search?.coordinate).sort(order).at(-1)?.search?.coordinate;
        const firstCoordinate = (domain.coordinates.findIndex(entry => entry.id === previous) + 1) % domain.coordinates.length;
        for (let offset = 0; offset < domain.coordinates.length; offset += 1) {
          const index = (firstCoordinate + offset) % domain.coordinates.length;
          const next = neighbors(domain, parent.configuration || domain.baseline, index).filter(choice => !seen.has(key(choice.configuration)));
          if (next.length) { coordinate = index; choices = next; requested = domain.coordinates[index].alternatives.length - 1; break; }
        }
      } else choices = neighbors(domain, parent.configuration || domain.baseline).filter(choice => !seen.has(key(choice.configuration)));
      if (!choices?.length) continue;
      available = choices.length;
      while (choices.length && proposals.length < Math.min(capacity, requested)) {
        const index = searchSeedIndex(policy.seed, first + proposals.length, choices.length), [choice] = choices.splice(index, 1);
        append(choice, parent, mode === 'islands' ? owner : (first + proposals.length - 1) % agents, scope, { groupOwnerAgent: owner, ...(coordinate !== undefined ? { coordinate: domain.coordinates[coordinate].id, operator: 'coordinate' } : {}) });
      }
      break;
    }
  } else {
    const startAgent = (first - 1) % agents;
    for (let offset = 0; offset < agents && proposals.length < capacity; offset += 1) {
      const agent = (startAgent + offset) % agents, scope = scopeFor(agent), sequence = first + proposals.length;
      let parent = repositoryBest(state, scope) || state.baseline, choice, extra = {};
      if (policy.method === 'random-search') { parent = state.baseline; choice = sampleUnused(domain, policy.seed, sequence, seen); extra.operator = 'sample'; }
      else if (policy.method === 'beam') {
        const archive = archiveFor(state, scope, policy.beamWidth), firstParent = (group - 1 + offset) % archive.length;
        for (let turn = 0; turn < archive.length; turn += 1) {
          const rank = (firstParent + turn) % archive.length, selected = archive[rank], choices = neighbors(domain, selected.configuration || domain.baseline).filter(item => !seen.has(key(item.configuration)));
          if (choices.length) { parent = selected; choice = choices[searchSeedIndex(policy.seed, sequence, choices.length)]; extra = { beamParents: archive.map(item => item.id), beamParentRank: rank }; break; }
        }
      } else {
        if (policy.method === 'random-restart') {
          const trajectory = trajectoryFor(state, agent, scope, sequence, policy); parent = trajectory.parent;
          extra = { trajectoryId: trajectory.trajectoryId, trajectoryStep: trajectory.trajectoryStep, restarted: trajectory.restarted, restartReason: trajectory.restartReason };
          if (trajectory.restarted) { parent = state.baseline; choice = sampleUnused(domain, policy.seed, sequence, seen); extra.operator = 'sample'; }
        }
        if (!choice && extra.operator !== 'sample') {
          const choices = neighbors(domain, parent.configuration || domain.baseline).filter(item => !seen.has(key(item.configuration)));
          if (choices.length) choice = choices[searchSeedIndex(policy.seed, sequence, choices.length)];
          else if (policy.method === 'random-restart') {
            parent = state.baseline; choice = sampleUnused(domain, policy.seed, sequence, seen);
            extra = { operator: 'sample', trajectoryId: `${scope}:agent-${agent}:trajectory-${sequence}`, trajectoryStep: 0, restarted: true, restartReason: 'local-exhausted' };
          }
        }
      }
      if (choice) { available += 1; append(choice, parent, agent, scope, extra); }
    }
  }
  const truncated = proposals.length < requested;
  const truncationReason = !truncated ? null : remaining < requested ? 'iteration-limit' : allowance < requested ? 'admission-capacity' : 'unused-domain-exhausted';
  proposals.forEach((proposal, index) => Object.assign(proposal.search, { groupIndex: index, groupSize: proposals.length, requestedGroupSize: requested, availableGroupSize: available, truncated, truncationReason }));
  return { proposals, groupSequence: proposals.length ? group : state.groupSequence || 0, reason: proposals.length ? null : seen.size >= domain.combinations ? 'The mutation domain is exhausted.' : 'The reachable unused mutation domain is exhausted.' };
}

/** Resolve once after all admitted work settles. A stop cannot fabricate missing work. */
export function resolveRepositoryGroup(state, { force = false, reason = null } = {}) {
  if (state.trials.some(trial => !finished(trial))) return false;
  const pending = state.trials.filter(trial => trial.selectionPending).sort(order);
  if (!pending.length) return false;
  const groups = new Set(pending.map(trial => trial.search?.groupId)); check(groups.size === 1 && !groups.has(undefined), 'Only one admitted repository group may await resolution.');
  const groupId = pending[0].search.groupId, members = state.trials.filter(trial => trial.search?.groupId === groupId).sort(order);
  const expected = pending[0].search.groupSize;
  check(Number.isSafeInteger(expected) && expected > 0 && expected <= 16 && members.every(trial => trial.search.groupSize === expected), 'Repository group membership metadata is inconsistent.');
  if (members.length < expected && !force) return false;
  check(members.length <= expected, 'Repository group has more members than were admitted.');
  const before = repositoryBest(state);
  for (const trial of pending) {
    trial.selectionPending = false;
    trial.search.resolved = true;
    trial.search.admittedGroupSize = members.length;
    if (force) trial.search.resolutionReason = reason || 'stopped';
    if (members.length < expected || force && members.some(member => ['cancelled', 'canceled'].includes(member.status))) { trial.search.truncated = true; trial.search.truncationReason = reason || 'stopped'; }
  }
  for (const trial of members) {
    const parent = trial.parentId === state.baseline.id ? state.baseline : state.trials.find(candidate => candidate.id === trial.parentId);
    trial.comparison = eligible(trial) ? comparison(state, trial, parent || state.baseline) : { outcome: 'blocked', referenceId: parent?.id || state.baseline.id, reason: 'The trial did not complete with eligible measured evidence.' };
    trial.improved = eligible(trial) && trial.comparison.outcome === 'better';
  }
  const after = repositoryBest(state), improved = before?.id !== after?.id;
  state.selectedCandidateId = after?.id || state.baseline.id;
  state.noImprovementGroups = improved ? 0 : (state.noImprovementGroups || 0) + 1;
  state.noImprovementTrials = improved ? 0 : (state.noImprovementTrials || 0) + members.length;
  state.lastResolvedGroupSequence = state.groupSequence;
  return true;
}
