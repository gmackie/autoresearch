import assert from 'node:assert/strict';
import { normalizeRepositoryDomain, repositoryFilesForConfiguration, repositoryBest, planRepositoryGroup, resolveRepositoryGroup } from '../src/repository-search.js';

let count = 0;
const check = (name, run) => { run(); count += 1; console.log(`ok ${count} - ${name}`); };
const copy = value => structuredClone(value);
const source = { files: ['alpha', 'beta', 'gamma'].map(name => ({ path: `src/${name}.js`, mode: '100644', content: `${name}:baseline` })) };
const rawDomain = { coordinates: source.files.map((file, index) => ({ id: ['alpha', 'beta', 'gamma'][index], path: file.path, alternatives: [1, 2].map(value => ({ id: `variant-${value}`, label: `Variant ${value}`, content: `${file.path}:${value}` })) })) };
const domain = normalizeRepositoryDomain(rawDomain, source);
const metrics = (primary = 10, secondary = 10, tertiary = 10, quaternary = 10) => ({ primary, secondary, tertiary, quaternary });
function initial(method = 'greedy', changes = {}) {
  return { definition: { objectives: ['primary', 'secondary', 'tertiary', 'quaternary'].map((metric, index) => ({ id: metric, metric, label: metric, unit: 'count', direction: 'minimize', rank: index + 1 })), constraints: [], selectionStrategy: 'lexicographic', search: { method, seed: 19, batchSize: 4, beamWidth: 2, restartAfter: 2 }, stop: { maxIterations: null }, swarm: { mode: 'solo', agents: 1, maxInFlight: 1 } }, domain, baseline: { id: 'baseline', seq: 0, status: 'completed', eligible: true, configuration: [...domain.baseline], metrics: metrics() }, trials: [], groupSequence: 0, ...changes };
}
function admit(state, allowance = 16) { const planned = planRepositoryGroup(state, allowance); state.groupSequence = planned.groupSequence; state.trials.push(...planned.proposals.map(proposal => ({ ...proposal, status: 'queued', eligible: false, metrics: {} }))); return planned; }
function complete(state, getMetrics = trial => metrics(10 - trial.configuration.reduce((sum, value) => sum + value, 0))) { for (const trial of state.trials.filter(item => item.selectionPending)) { trial.status = 'completed'; trial.eligible = true; trial.metrics = getMetrics(trial); } assert.equal(resolveRepositoryGroup(state), true); }
function record(seq, configuration, values, extras = {}) { return { id: `candidate-${seq}`, seq, configuration, parentId: 'baseline', status: 'completed', eligible: true, metrics: values, selectionPending: false, search: { method: 'greedy', scope: 'shared', agent: 0, sequence: seq, groupId: `group-${seq}`, groupSize: 1, groupIndex: 0 }, ...extras }; }

check('finite domains preserve exact content, modes, stable coordinates and detached immutability', () => {
  assert.equal(domain.combinations, 27); assert.deepEqual(domain.baseline, [0, 0, 0]); assert.ok(Object.isFrozen(domain.coordinates[0].alternatives));
  const output = repositoryFilesForConfiguration(source, domain, [1, 0, 2]); assert.equal(output[0].content, rawDomain.coordinates[0].alternatives[0].content); assert.equal(output[1].content, source.files[1].content); assert.equal(output[2].mode, '100644');
  assert.throws(() => repositoryFilesForConfiguration(source, domain, [3, 0, 0]), /outside/);
  assert.throws(() => repositoryFilesForConfiguration({ files: source.files.map(file => ({ ...file, content: 'different' })) }, domain, [0, 0, 0]), /pinned source/);
});
check('domain rejects duplicates, unknown fields, excessive bytes and malformed UTF-8', () => {
  assert.throws(() => normalizeRepositoryDomain({ ...rawDomain, credentials: 'no' }, source), /bounded/);
  const duplicates = copy(rawDomain); duplicates.coordinates[1].path = duplicates.coordinates[0].path; assert.throws(() => normalizeRepositoryDomain(duplicates, source), /distinct existing/);
  const same = copy(rawDomain); same.coordinates[0].alternatives[0].content = source.files[0].content; assert.throws(() => normalizeRepositoryDomain(same, source), /different exact/);
  const huge = copy(rawDomain); huge.coordinates[0].alternatives[0].content = 'x'.repeat(262145); assert.throws(() => normalizeRepositoryDomain(huge, source), /capacity/);
  const unicode = copy(rawDomain); unicode.coordinates[0].alternatives[0].content = '\uD800'; assert.throws(() => normalizeRepositoryDomain(unicode, source), /UTF-8/);
});
check('best-of-N holds one parent and island scope through the complete frozen group', () => {
  const state = initial('best-of-n'); state.definition.swarm = { mode: 'islands', agents: 3, maxInFlight: 3 };
  const first = admit(state); assert.equal(first.proposals.length, 4); assert.deepEqual([...new Set(first.proposals.map(trial => trial.parentId))], ['baseline']); assert.deepEqual([...new Set(first.proposals.map(trial => trial.search.scope))], ['island-1']);
  complete(state);
  const second = admit(state); assert.ok(second.proposals.length > 0); assert.deepEqual([...new Set(second.proposals.map(trial => trial.search.scope))], ['island-2']); assert.ok(second.proposals.every(trial => trial.parentId === 'baseline'));
});
check('independent island lanes use the actual agent count', () => {
  const state = initial('greedy'); state.definition.swarm = { mode: 'islands', agents: 3, maxInFlight: 3 };
  const planned = planRepositoryGroup(state, 3); assert.equal(planned.proposals.length, 3); assert.deepEqual(planned.proposals.map(trial => trial.search.scope), ['island-1', 'island-2', 'island-3']);
});
check('coordinate sweeps skip exhausted dimensions without mixing parents or dimensions', () => {
  const state = initial('coordinate'); state.definition.swarm = { mode: 'parallel', agents: 4, maxInFlight: 4 };
  state.trials = [record(1, [0, 1, 0], metrics(20)), record(2, [0, 2, 0], metrics(20)), record(3, [1, 0, 0], metrics(20)), record(4, [2, 0, 0], metrics(20))];
  state.trials[3].search.coordinate = 'alpha'; state.groupSequence = 4;
  const planned = planRepositoryGroup(state, 16); assert.equal(planned.proposals.length, 2); assert.ok(planned.proposals.every(trial => trial.search.coordinate === 'gamma' && trial.parentId === 'baseline' && trial.configuration[0] === 0 && trial.configuration[1] === 0));
  assert.ok(planned.proposals.every(trial => trial.search.operator.kind === 'coordinate'));
});
check('iteration and admission limits retain requested count and explicit truncation', () => {
  const state = initial('best-of-n'); state.definition.stop.maxIterations = 2;
  const limited = planRepositoryGroup(state, 16); assert.equal(limited.proposals.length, 2); assert.ok(limited.proposals.every(trial => trial.search.truncated && trial.search.requestedGroupSize === 4 && trial.search.truncationReason === 'iteration-limit'));
  state.definition.stop.maxIterations = null; const capacity = planRepositoryGroup(state, 1); assert.equal(capacity.proposals.length, 1); assert.equal(capacity.proposals[0].search.truncationReason, 'admission-capacity');
});
check('active or completed-but-unresolved evidence cannot influence a new group', () => {
  const state = initial('best-of-n'); admit(state); assert.match(planRepositoryGroup(state, 16).reason, /still running/);
  for (const trial of state.trials) { trial.status = 'completed'; trial.eligible = true; trial.metrics = metrics(0); }
  assert.equal(repositoryBest(state).id, 'baseline'); assert.match(planRepositoryGroup(state, 16).reason, /must resolve/);
});
check('group selection is deterministic under completion order and durable JSON recovery', () => {
  const state = initial('best-of-n'); admit(state); for (const trial of state.trials) { trial.status = 'completed'; trial.eligible = true; trial.metrics = metrics(1, 1, 1, 1); }
  const reordered = JSON.parse(JSON.stringify(state)); reordered.trials.reverse(); assert.equal(resolveRepositoryGroup(state), true); assert.equal(resolveRepositoryGroup(reordered), true); assert.equal(state.selectedCandidateId, reordered.selectedCandidateId);
  assert.deepEqual(planRepositoryGroup(state, 16), planRepositoryGroup(reordered, 16));
  const saved = JSON.stringify(state); assert.equal(resolveRepositoryGroup(state), false); assert.equal(JSON.stringify(state), saved);
});
check('quaternary decisions cannot override a primary regression', () => {
  const state = initial('best-of-n'); state.definition.search.batchSize = 2; admit(state);
  state.trials[0].status = 'completed'; state.trials[0].eligible = true; state.trials[0].metrics = metrics(10, 10, 10, 9);
  state.trials[1].status = 'completed'; state.trials[1].eligible = true; state.trials[1].metrics = metrics(11, 0, 0, 0);
  assert.equal(resolveRepositoryGroup(state), true); assert.equal(state.selectedCandidateId, state.trials[0].id); assert.equal(state.trials[0].comparison.decisiveRank, 4); assert.equal(state.trials[1].comparison.outcome, 'worse');
});
check('failed, cancelled and missing-goal results never replace measured incumbents', () => {
  const state = initial('best-of-n'); state.definition.search.batchSize = 3; admit(state);
  state.trials[0].status = 'failed'; state.trials[0].eligible = true; state.trials[0].metrics = metrics(0);
  state.trials[1].status = 'cancelled'; state.trials[1].eligible = true; state.trials[1].metrics = metrics(0);
  state.trials[2].status = 'completed'; state.trials[2].eligible = true; state.trials[2].metrics = { primary: 0 };
  resolveRepositoryGroup(state); assert.equal(state.selectedCandidateId, 'baseline'); assert.ok(state.trials.every(trial => !trial.improved));
});
check('seeded independent sampling visits the complete finite domain without duplicate probes', () => {
  const state = initial('random-search'); const seen = new Set([JSON.stringify(state.domain.baseline)]);
  for (let index = 1; index < state.domain.combinations; index += 1) { const planned = admit(state); assert.equal(planned.proposals.length, 1); assert.equal(planned.proposals[0].parentId, 'baseline'); const config = JSON.stringify(planned.proposals[0].configuration); assert.ok(!seen.has(config)); seen.add(config); complete(state, () => metrics(20)); }
  assert.equal(seen.size, state.domain.combinations); assert.match(planRepositoryGroup(state, 16).reason, /^The mutation domain is exhausted/);
});
check('random-search replay is stable and a different seed changes the exploration order', () => {
  const first = initial('random-search'), second = copy(first); second.definition.search.seed = 12345;
  assert.deepEqual(planRepositoryGroup(first, 16), planRepositoryGroup(JSON.parse(JSON.stringify(first)), 16));
  assert.notDeepEqual(planRepositoryGroup(first, 16).proposals[0].configuration, planRepositoryGroup(second, 16).proposals[0].configuration);
});
check('random restart preserves the global best but can climb a lower restart trajectory', () => {
  const state = initial('random-restart'); state.definition.search.restartAfter = 1;
  admit(state); complete(state, () => metrics(20));
  const restarted = admit(state); assert.equal(restarted.proposals[0].search.restarted, true); assert.equal(restarted.proposals[0].search.operator.kind, 'sample'); assert.equal(restarted.proposals[0].parentId, 'baseline');
  complete(state, () => metrics(30)); assert.equal(repositoryBest(state).id, 'baseline');
  const following = planRepositoryGroup(state, 16); assert.equal(following.proposals[0].parentId, restarted.proposals[0].id); assert.equal(following.proposals[0].search.restarted, false); assert.equal(following.proposals[0].search.trajectoryId, restarted.proposals[0].search.trajectoryId);
});
check('initial restart trajectory retains its eligible origin after a local regression', () => {
  const state = initial('random-restart'); state.definition.search.restartAfter = 8;
  admit(state); complete(state, () => metrics(20));
  const next = planRepositoryGroup(state, 16); assert.equal(next.proposals[0].parentId, 'baseline'); assert.equal(next.proposals[0].search.restarted, false);
});
check('beam expands another eligible archive parent when the first local neighborhood is exhausted', () => {
  const state = initial('beam'); state.domain = normalizeRepositoryDomain({ coordinates: rawDomain.coordinates.slice(0, 2) }, { files: source.files.slice(0, 2) }); state.baseline.configuration = [0, 0];
  state.trials = [record(1, [1, 1], metrics(0)), record(2, [2, 2], metrics(1)), ...[[0, 1], [2, 1], [1, 0], [1, 2]].map((configuration, index) => record(index + 3, configuration, metrics(0), { status: 'failed', eligible: false }))];
  const planned = planRepositoryGroup(state, 16); assert.equal(planned.proposals.length, 1); assert.equal(planned.proposals[0].parentId, 'candidate-2'); assert.deepEqual(planned.proposals[0].search.beamParents, ['candidate-1', 'candidate-2']); assert.equal(planned.proposals[0].search.beamParentRank, 1);
});
check('Pareto beam preserves stable nondominated alternatives and excludes dominated baseline', () => {
  const state = initial('beam'); state.definition.selectionStrategy = 'pareto'; state.definition.objectives = state.definition.objectives.slice(0, 2);
  state.trials = [record(1, [1, 0, 0], metrics(0, 10)), record(2, [0, 1, 0], metrics(10, 0))];
  const planned = planRepositoryGroup(state, 16); assert.deepEqual(planned.proposals[0].search.beamParents, ['candidate-1', 'candidate-2']);
});
check('manual stop settles admitted evidence without making cancelled trials winners', () => {
  const state = initial('best-of-n'); state.definition.search.batchSize = 2; admit(state);
  state.trials[0].status = 'completed'; state.trials[0].eligible = true; state.trials[0].metrics = metrics(5);
  state.trials[1].status = 'cancelled'; state.trials[1].eligible = false;
  assert.equal(resolveRepositoryGroup(state, { force: true, reason: 'Stopped manually' }), true); assert.equal(state.selectedCandidateId, state.trials[0].id); assert.ok(state.trials.every(trial => trial.search.truncated && trial.search.admittedGroupSize === 2));
  assert.equal(resolveRepositoryGroup(state, { force: true }), false);
});
check('missing admitted members block ordinary resolution and require an explicit stop boundary', () => {
  const state = initial('best-of-n'); state.definition.search.batchSize = 2; admit(state); state.trials.pop(); state.trials[0].status = 'completed'; state.trials[0].eligible = true; state.trials[0].metrics = metrics(5);
  assert.equal(resolveRepositoryGroup(state), false); assert.equal(resolveRepositoryGroup(state, { force: true, reason: 'Incomplete admission stopped' }), true); assert.equal(state.trials[0].search.admittedGroupSize, 1); assert.equal(state.trials[0].search.groupSize, 2);
});
check('finished full groups preserve their complete status even at a stop boundary', () => {
  const state = initial('best-of-n'); admit(state); for (const trial of state.trials) { trial.status = 'completed'; trial.eligible = true; trial.metrics = metrics(20); }
  resolveRepositoryGroup(state, { force: true, reason: 'Stopped manually' }); assert.ok(state.trials.every(trial => !trial.search.truncated)); assert.equal(state.noImprovementTrials, 4); assert.equal(state.noImprovementGroups, 1);
});
check('candidate sequence survives gaps and iteration cap counts failed admitted work', () => {
  const state = initial(); state.trials = [record(9, [1, 0, 0], metrics(20), { status: 'failed', eligible: false })];
  assert.equal(planRepositoryGroup(state, 16).proposals[0].id, 'candidate-10'); state.definition.stop.maxIterations = 1; assert.match(planRepositoryGroup(state, 16).reason, /Iteration limit/);
});
check('planner preserves state and rejects unsafe admission or baseline prerequisites', () => {
  const state = initial('best-of-n'), before = JSON.stringify(state); planRepositoryGroup(state, 16); assert.equal(JSON.stringify(state), before);
  assert.throws(() => planRepositoryGroup(state, 0), /capacity/); assert.throws(() => planRepositoryGroup(state, 17), /capacity/);
  state.baseline.eligible = false; assert.throws(() => planRepositoryGroup(state, 16), /eligible baseline/);
});
console.log(`Repository search: ${count} scenarios passed.`);
