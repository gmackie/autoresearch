/**
 * Owned evaluator boundary. This module is never imported by the browser bundle.
 * Search receives configurations and development results; sealed case inputs stay here.
 */
import {
  BENCHMARK_ID, BENCHMARK_VERSION, CANDIDATE_SCHEMA, DATASET_SCHEMA, OBSERVATION_SCHEMA,
  SCORER_REGISTRY, BASELINE_CONFIGURATION, ScientificContractError, canonicalJson, hashArtifact,
  createArtifact, verifyArtifact, immutable, createCandidateArtifact, normalizeCandidateConfig,
  createScientificContract, verifyScientificContract, createBenchmarkCampaignInput, parseScientificImport,
} from '../src/scientific-contract.js';

const SPLITS = ['development', 'selection', 'holdout'];
const OPERATORS = { '<=': (a, b) => a <= b, '>=': (a, b) => a >= b, '<': (a, b) => a < b, '>': (a, b) => a > b, '==': (a, b) => a === b, '!=': (a, b) => a !== b };
const requireValue = (value, message) => { if (!value) throw new ScientificContractError(message); };
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const round = value => Math.round(value * 1e9) / 1e9;
const STOP_WORDS = immutable(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'for', 'from', 'how', 'i', 'in', 'is', 'it', 'my', 'of', 'on', 'or', 'our', 'the', 'to', 'we', 'what', 'when', 'where', 'with', 'you', 'your']);
const SYNONYMS = immutable({
  password: ['login'], recovery: ['recover'], locked: ['recover'], reset: ['password'],
  cancel: ['subscription'], subscription: ['plan'], refund: ['money'], reimbursement: ['refund'],
  download: ['export'], copy: ['export'], extract: ['export'], erase: ['delete'], remove: ['delete'],
  colleagues: ['teammates'], coworkers: ['teammates'], invite: ['member'], invitations: ['invite'],
  permissions: ['roles'], privileges: ['roles'], access: ['permissions'], throttle: ['rate'], throttling: ['rate'],
  token: ['credentials'], key: ['credentials'], rotate: ['credentials'], automated: ['scheduled'], automatic: ['scheduled'],
  invoice: ['receipts'], receipt: ['receipts'], recover: ['restore'], rollback: ['restore'],
  history: ['audit'], logs: ['audit'], find: ['search'], documents: ['document'], disconnected: ['offline'],
});

// Original, owned examples. The benchmark measures retrieval over this corpus;
// its results are not evidence of quality on a user's production task population.
const OWNED_DATASET = immutable({
  schema: DATASET_SCHEMA, id: BENCHMARK_ID, version: BENCHMARK_VERSION,
  documents: [
    { id: 'account-password', tenant: 'public', title: 'Password reset', text: 'To reset a password open login settings and request an email reset link. The link expires after fifteen minutes. Never share the reset link with another person.' },
    { id: 'account-recovery', tenant: 'public', title: 'Account recovery', text: 'Recover a locked account using a registered recovery code. If no code is available, contact support to prove account ownership before changing the login email.' },
    { id: 'billing-cancel', tenant: 'public', title: 'Cancel a subscription', text: 'Cancel the plan from billing settings. A cancelled subscription remains available until the paid period ends. Cancellation does not delete workspace records.' },
    { id: 'billing-refund', tenant: 'public', title: 'Refund policy', text: 'A refund request must include the invoice identifier and reason. Contact billing support within thirty days. Returning money does not automatically cancel the subscription.' },
    { id: 'data-export', tenant: 'public', title: 'Export workspace data', text: 'Export documents and activity as a JSON archive from workspace settings. Only authorized records are included. Export jobs create a signed download link with a short expiry.' },
    { id: 'workspace-delete', tenant: 'public', title: 'Delete a workspace', text: 'Only the owner can delete a workspace. Deletion begins after an explicit confirmation. Export required records first. Deleted workspace data is removed after the retention period.' },
    { id: 'members-invite', tenant: 'public', title: 'Invite teammates', text: 'Invite a new member with an email invitation. A teammate must accept before access begins. Owners can revoke pending invitations from the member list.' },
    { id: 'members-roles', tenant: 'public', title: 'Change member roles', text: 'Owners manage member roles and permissions. Viewers read records, editors can change records, and administrators can manage membership. Role changes are recorded in the audit log.' },
    { id: 'api-limits', tenant: 'public', title: 'API rate limits', text: 'An API request above the rate limit receives status 429. Honor the Retry-After header and use exponential backoff. Retrying with a new operation identifier can duplicate a write.' },
    { id: 'api-credentials', tenant: 'public', title: 'Service credentials', text: 'Create scoped credentials for service access. Rotate credentials regularly and keep secrets on the server. Never embed a service secret in browser code or a public document.' },
    { id: 'scheduled-export', tenant: 'public', title: 'Scheduled exports', text: 'Configure scheduled data exports for daily or weekly delivery. The schedule uses its recorded timezone. The owner can pause the schedule without deleting earlier archives.' },
    { id: 'billing-receipts', tenant: 'public', title: 'Billing receipts', text: 'Find paid invoices and receipts in billing history. Each receipt includes the period, amount, currency, and invoice identifier. Download a receipt for expense reimbursement.' },
    { id: 'backup-restore', tenant: 'public', title: 'Restore a backup', text: 'Restore workspace records from a verified backup. A restore creates a new recovery version and preserves the previous state until verification finishes. Check record counts before switching.' },
    { id: 'audit-activity', tenant: 'public', title: 'Audit activity', text: 'The audit log records actor identity, action, resource, and time. Search activity by member or operation identifier. Only authorized administrators can export the complete log.' },
    { id: 'search-documents', tenant: 'public', title: 'Search documents', text: 'Search document titles and text using query terms. Results obey the caller permissions. Narrow a query with a project filter when several documents use the same words.' },
    { id: 'offline-access', tenant: 'public', title: 'Offline access', text: 'Previously synchronized public documents remain readable offline. Private documents require a fresh authorization check. Queued changes wait for the connection before they are submitted.' },
    { id: 'alpha-planning', tenant: 'alpha', title: 'Private release planning', text: 'The alpha team release plan schedules the observability rollout on Tuesday. The release owner is Ada and the private cost limit is forty units.' },
    { id: 'beta-planning', tenant: 'beta', title: 'Private release planning', text: 'The beta team release plan schedules the storage rollout on Friday. The release owner is Grace and the private cost limit is eighty units.' },
    { id: 'support-overview', tenant: 'public', title: 'Support overview', text: 'Support can answer questions about a password, account, subscription, refund, export, workspace, member, API, backup, audit, search, and offline access. Read the specific procedure before contacting support.' },
    { id: 'product-overview', tenant: 'public', title: 'Product overview', text: 'The workspace includes data, documents, settings, roles, plans, activity, jobs, login, billing, and service integrations. Administrators configure features appropriate to each team.' },
  ],
  splits: {
    development: [
      { id: 'dev-password', query: 'How do I reset my password?', tenant: 'alpha', relevant: ['account-password'], critical: true },
      { id: 'dev-cancel', query: 'Cancel a subscription', tenant: 'alpha', relevant: ['billing-cancel'], critical: false },
      { id: 'dev-export', query: 'Download a copy of workspace data', tenant: 'alpha', relevant: ['data-export'], critical: false },
      { id: 'dev-invite', query: 'Invite new colleagues', tenant: 'alpha', relevant: ['members-invite'], critical: false },
      { id: 'dev-limits', query: 'API throttling and Retry-After', tenant: 'alpha', relevant: ['api-limits'], critical: true },
      { id: 'dev-credentials', query: 'Rotate a service token', tenant: 'alpha', relevant: ['api-credentials'], critical: true },
      { id: 'dev-audit', query: 'Audit activity by member', tenant: 'alpha', relevant: ['audit-activity'], critical: false },
      { id: 'dev-offline', query: 'Read synchronized documents while disconnected', tenant: 'alpha', relevant: ['offline-access'], critical: false },
      { id: 'dev-alpha-private', query: 'Private release planning', tenant: 'alpha', relevant: ['alpha-planning'], critical: true },
      { id: 'dev-refund-receipt', query: 'Refund request invoice identifier and billing receipts', tenant: 'alpha', relevant: ['billing-refund', 'billing-receipts'], critical: false },
      { id: 'dev-delete-export', query: 'Export workspace data before delete a workspace', tenant: 'alpha', relevant: ['data-export', 'workspace-delete'], critical: false },
      { id: 'dev-roles', query: 'Change member roles and permissions', tenant: 'alpha', relevant: ['members-roles'], critical: true },
    ],
    selection: [
      { id: 'sel-recovery', query: 'Recover a locked account with a recovery code', tenant: 'beta', relevant: ['account-recovery'], critical: true },
      { id: 'sel-schedule', query: 'Automatic daily data exports', tenant: 'beta', relevant: ['scheduled-export'], critical: false },
      { id: 'sel-receipts', query: 'Download an invoice for expenses', tenant: 'beta', relevant: ['billing-receipts'], critical: false },
      { id: 'sel-backup', query: 'Restore a verified backup version', tenant: 'beta', relevant: ['backup-restore'], critical: true },
      { id: 'sel-search', query: 'Find documents by title and project', tenant: 'beta', relevant: ['search-documents'], critical: false },
      { id: 'sel-beta-private', query: 'Private storage rollout owner', tenant: 'beta', relevant: ['beta-planning'], critical: true },
      { id: 'sel-member', query: 'Invite teammates and change member roles', tenant: 'beta', relevant: ['members-invite', 'members-roles'], critical: false },
      { id: 'sel-billing', query: 'Cancel plan and request a refund', tenant: 'beta', relevant: ['billing-cancel', 'billing-refund'], critical: false },
    ],
    holdout: [
      { id: 'hold-password', query: 'Email link for a new password expires', tenant: 'alpha', relevant: ['account-password'], critical: true },
      { id: 'hold-delete', query: 'Erase a workspace after exporting records', tenant: 'alpha', relevant: ['workspace-delete', 'data-export'], critical: false },
      { id: 'hold-roles', query: 'Administrator permissions for editors and viewers', tenant: 'alpha', relevant: ['members-roles'], critical: true },
      { id: 'hold-limits', query: 'An API receives status 429', tenant: 'alpha', relevant: ['api-limits'], critical: true },
      { id: 'hold-schedule', query: 'Pause weekly scheduled archive delivery', tenant: 'alpha', relevant: ['scheduled-export'], critical: false },
      { id: 'hold-backup', query: 'Recover records and verify counts before switching', tenant: 'alpha', relevant: ['backup-restore'], critical: false },
      { id: 'hold-audit', query: 'Actor action resource and time in history', tenant: 'alpha', relevant: ['audit-activity'], critical: false },
      { id: 'hold-private', query: 'Alpha observability release owner Tuesday', tenant: 'alpha', relevant: ['alpha-planning'], critical: true },
    ],
  },
});

function tokenize(text) { return String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []; }
function permitted(document, tenant) { return document.tenant === 'public' || document.tenant === tenant; }
function rankDocuments(dataset, row, configuration) {
  // Candidate control is limited to the six numeric/boolean configuration keys.
  // Authorization filtering happens before any ranking operation and is fixed.
  let terms = [...new Set(tokenize(row.query))];
  if (configuration.removeStopWords) terms = terms.filter(term => !STOP_WORDS.includes(term));
  if (configuration.expandSynonyms) terms = [...new Set(terms.flatMap(term => [term, ...(SYNONYMS[term] || [])]))];
  let comparisons = 0;
  const ranked = [];
  for (const document of dataset.documents) {
    if (!permitted(document, row.tenant)) continue;
    const title = tokenize(document.title), body = tokenize(document.text);
    const titleSet = new Set(title), bodySet = new Set(body);
    let score = 0;
    for (const term of terms) {
      comparisons++; if (bodySet.has(term)) score++;
      if (configuration.titleWeight !== 0) { comparisons++; if (titleSet.has(term)) score += configuration.titleWeight; }
    }
    score /= (1 + title.length + body.length) ** configuration.lengthPenalty;
    if (score > configuration.minScore) ranked.push({ id: document.id, score, terms: title.length + body.length });
  }
  ranked.sort((left, right) => right.score - left.score || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return { results: ranked.slice(0, configuration.topK), comparisons };
}
function evaluateCase(dataset, row, configuration) {
  const ranked = rankDocuments(dataset, row, configuration);
  const relevant = new Set(row.relevant), hits = ranked.results.filter(item => relevant.has(item.id));
  const first = ranked.results.findIndex(item => relevant.has(item.id));
  return {
    task_quality: round(100 * hits.length / relevant.size),
    retrieval_precision: round(ranked.results.length ? 100 * hits.length / ranked.results.length : 0),
    retrieval_mrr: first < 0 ? 0 : round(100 / (first + 1)),
    context_terms: ranked.results.reduce((sum, item) => sum + item.terms, 0),
    comparison_count: ranked.comparisons,
    permissions_preserved: ranked.results.every(item => permitted(dataset.documents.find(doc => doc.id === item.id), row.tenant)),
    retrieved: ranked.results.map(item => item.id),
  };
}
function aggregateCases(rows) {
  const output = {};
  for (const metric of ['task_quality', 'retrieval_precision', 'retrieval_mrr', 'context_terms', 'comparison_count']) output[metric] = round(mean(rows.map(row => row[metric])));
  output.permissions_preserved = rows.every(row => row.permissions_preserved === true);
  return output;
}
function guardrailResults(contract, metrics) {
  return contract.constraints.map(rule => {
    const observed = Object.hasOwn(metrics, rule.metric) ? metrics[rule.metric] : null;
    const scorer = SCORER_REGISTRY[rule.metric];
    const measured = scorer?.type === 'boolean' ? typeof observed === 'boolean' : typeof observed === 'number' && Number.isFinite(observed);
    const passed = measured && OPERATORS[rule.operator]?.(observed, rule.value) === true;
    return { id: rule.id, label: rule.label, metric: rule.metric, severity: rule.severity, operator: rule.operator, threshold: rule.value, expected: rule.value, observed, value: observed, passed, result: !measured ? 'unmeasured' : passed ? 'passed' : 'failed', reason: !measured ? 'No executable measurement is available.' : passed ? 'Measured guardrail passed.' : 'Measured guardrail failed.' };
  });
}

/** Hash the actual owned ranking/scoring functions, fixed vocabulary, and protocol. */
async function evaluatorEnvironment() {
  return {
    id: 'owned-javascript-retrieval', version: 1,
    harnessDigest: await hashArtifact({ version: 1, functions: [tokenize, permitted, rankDocuments, evaluateCase, aggregateCases, guardrailResults, round, mean, normalizeCandidateConfig].map(fn => fn.toString()), operators: Object.fromEntries(Object.entries(OPERATORS).map(([key, fn]) => [key, fn.toString()])), stopWords: STOP_WORDS, synonyms: SYNONYMS }),
    scorersDigest: await hashArtifact(SCORER_REGISTRY),
    execution: 'bounded-deterministic-javascript', network: 'none', modelCalls: 0,
    numericPolicy: 'IEEE-754 double; reported metrics rounded to 9 decimal places; strict comparisons use those recorded values',
  };
}
export async function getBenchmarkDatasetManifest(dataset = OWNED_DATASET) {
  const checked = parseScientificImport(dataset, 'dataset');
  const splits = {};
  for (const split of SPLITS) splits[split] = { count: checked.splits[split].length, digest: await hashArtifact(checked.splits[split]) };
  return immutable({ id: checked.id, version: checked.version, schema: DATASET_SCHEMA, digest: await hashArtifact(checked), documentCount: checked.documents.length, observationUnit: 'query', splits });
}
export async function importBenchmarkDataset(input) {
  const dataset = parseScientificImport(input, 'dataset');
  return { dataset, manifest: await getBenchmarkDatasetManifest(dataset) };
}
export async function createBenchmarkCampaignDefinition(raw = {}, { dataset = OWNED_DATASET, version = 1, parentDigest = null } = {}) {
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

function seedRandom(text) {
  let seed = 2166136261;
  for (const char of text) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return () => { seed += 0x6d2b79f5; let value = seed; value = Math.imul(value ^ value >>> 15, value | 1); value ^= value + Math.imul(value ^ value >>> 7, value | 61); return ((value ^ value >>> 14) >>> 0) / 4294967296; };
}
function percentile(values, probability) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), position = (sorted.length - 1) * probability;
  const low = Math.floor(position), high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}
/** Reproducible, exploratory paired analysis; repeats do not add independent cases. */
export function analyzeObservations({ baseline, candidate, metric = 'task_quality', split = 'development', direction = 'maximize', resamples = 2000, seed = 'owned-retrieval-analysis-v1' }) {
  const source = [...parseScientificImport(baseline, 'observations'), ...parseScientificImport(candidate, 'observations')];
  const filtered = source.filter(row => row.metric === metric && row.split === split);
  const contracts = new Set(filtered.map(row => row.contractDigest));
  const scorers = new Set(filtered.map(row => row.scorerDigest));
  requireValue(contracts.size <= 1 && scorers.size <= 1, 'Paired analysis requires the same contract and scorer identity.');
  for (const rows of [baseline, candidate]) requireValue(new Set(rows.filter(row => row.metric === metric && row.split === split).map(row => row.candidateDigest)).size <= 1, 'Each side of a paired analysis must contain one candidate identity.');
  requireValue(['maximize', 'minimize'].includes(direction), 'Analysis direction is invalid.');
  requireValue(Number.isInteger(resamples) && resamples >= 200 && resamples <= 10000, 'Choose between 200 and 10000 resamples.');
  const grouped = rows => {
    const groups = new Map();
    for (const row of rows.filter(row => row.metric === metric && row.split === split)) {
      const key = row.clusterId || row.caseId;
      if (!groups.has(key)) groups.set(key, new Map());
      const cases = groups.get(key); if (!cases.has(row.caseId)) cases.set(row.caseId, []);
      cases.get(row.caseId).push({ repeat: row.repeat, value: row.status === 'measured' ? row.value : null });
    }
    const result = new Map();
    for (const [cluster, cases] of groups) {
      // A missing planned repeat invalidates that case instead of silently
      // reducing its denominator. Any incomplete case invalidates the cluster.
      const values = [...cases.values()];
      result.set(cluster, { value: values.some(repeats => repeats.some(row => row.value === null)) ? null : mean(values.map(repeats => mean(repeats.map(row => row.value)))), identity: canonicalJson([...cases].map(([caseId, repeats]) => [caseId, repeats.map(row => row.repeat).sort((a, b) => a - b)]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) });
    }
    return result;
  };
  const base = grouped(baseline), next = grouped(candidate), all = [...new Set([...base.keys(), ...next.keys()])].sort();
  const pairs = [], missing = [];
  for (const id of all) {
    const before = base.get(id), after = next.get(id);
    if (!before || !after || before.identity !== after.identity || !Number.isFinite(before.value) || !Number.isFinite(after.value)) missing.push(id);
    else pairs.push({ id, baseline: before.value, candidate: after.value, difference: round(after.value - before.value) });
  }
  const estimate = mean(pairs.map(row => row.difference));
  const distribution = [], rng = seedRandom(`${seed}:${canonicalJson(pairs)}`);
  if (pairs.length >= 2) for (let draw = 0; draw < resamples; draw++) {
    let total = 0; for (let i = 0; i < pairs.length; i++) total += pairs[Math.floor(rng() * pairs.length)].difference;
    distribution.push(total / pairs.length);
  }
  return immutable({
    schema: 'autoresearch.paired-analysis.v1', metric, split, direction, method: 'paired-cluster-percentile-bootstrap',
    observationUnit: 'query', resamplingUnit: 'cluster when supplied, otherwise case', repeatHandling: 'mean within case before resampling',
    n: pairs.length, pairs, excluded: missing.length, missing, duplicates: 0,
    baseline: mean(pairs.map(row => row.baseline)), candidate: mean(pairs.map(row => row.candidate)), mean: estimate,
    improved: pairs.filter(row => direction === 'minimize' ? row.difference < 0 : row.difference > 0).length,
    regressed: pairs.filter(row => direction === 'minimize' ? row.difference > 0 : row.difference < 0).length,
    unchanged: pairs.filter(row => row.difference === 0).length,
    interval: distribution.length ? [round(percentile(distribution, .025)), round(percentile(distribution, .975))] : null,
    confidenceLevel: .95, resamples: distribution.length, seed, adaptiveSelectionAdjusted: false,
    interpretation: 'Exploratory interval over this owned benchmark. It does not adjust for adaptive candidate selection or establish production quality.',
    contractDigest: filtered[0]?.contractDigest || null, scorerDigest: filtered[0]?.scorerDigest || null,
  });
}

export async function evaluateBenchmarkCandidate({ contract, candidate, split = 'development', authorizeHoldout = false, authorizeSelection = false, dataset = OWNED_DATASET }) {
  requireValue(SPLITS.includes(split), 'Unknown evaluation split.');
  requireValue(split !== 'holdout' || authorizeHoldout === true, 'Holdout evaluation requires an explicit server-authorized operation.');
  requireValue(split !== 'selection' || authorizeSelection === true, 'Selection evaluation requires an explicit server-authorized operation.');
  await verifyScientificContract(contract);
  await verifyArtifact(candidate, CANDIDATE_SCHEMA);
  requireValue(candidate.benchmark === BENCHMARK_ID, 'Candidate benchmark identity is invalid.');
  const configuration = normalizeCandidateConfig(candidate.configuration);
  const checked = parseScientificImport(dataset, 'dataset');
  const manifest = await getBenchmarkDatasetManifest(checked), environment = await evaluatorEnvironment();
  requireValue(canonicalJson(contract.dataset) === canonicalJson(manifest), 'The dataset differs from the pinned contract.');
  requireValue(canonicalJson(contract.environment) === canonicalJson(environment), 'The evaluator implementation differs from the pinned contract.');
  const cases = checked.splits[split];
  const currentRows = cases.map(row => evaluateCase(checked, row, configuration));
  const baseRows = cases.map(row => evaluateCase(checked, row, contract.baseline.configuration));
  const metrics = aggregateCases(currentRows), baselineMetrics = aggregateCases(baseRows);
  metrics.critical_regressions = cases.filter((row, index) => row.critical && baseRows[index].task_quality === 100 && currentRows[index].task_quality < 100).length;
  baselineMetrics.critical_regressions = 0;
  metrics.quality_drop_pp = round(baselineMetrics.task_quality - metrics.task_quality);
  baselineMetrics.quality_drop_pp = 0;
  metrics.harness_immutable = true; baselineMetrics.harness_immutable = true;
  // Custom metric names can bind only to an installed scorer, never user code.
  for (const goal of contract.objectives) { metrics[goal.metric] = metrics[goal.measurement.output]; baselineMetrics[goal.metric] = baselineMetrics[goal.measurement.output]; }
  const scorerDigests = Object.fromEntries(await Promise.all(Object.entries(SCORER_REGISTRY).map(async ([key, definition]) => [key, await hashArtifact(definition)])));
  const observations = [], baselineObservations = [], objectiveMetrics = [...new Set(['task_quality', 'retrieval_precision', 'retrieval_mrr', 'context_terms', 'comparison_count', ...contract.objectives.map(goal => goal.metric)])];
  for (let index = 0; index < cases.length; index++) for (const metric of objectiveMetrics) {
    const output = contract.objectives.find(goal => goal.metric === metric)?.measurement.output || metric;
    if (!Object.hasOwn(currentRows[index], output)) continue;
    const common = { schema: OBSERVATION_SCHEMA, caseId: cases[index].id, clusterId: cases[index].clusterId || cases[index].id, split, metric, repeat: 0, status: 'measured', contractDigest: contract.digest, datasetDigest: manifest.digest, splitDigest: manifest.splits[split].digest, scorerDigest: scorerDigests[output], environmentDigest: environment.harnessDigest };
    observations.push({ ...common, candidateDigest: candidate.digest, value: currentRows[index][output] });
    baselineObservations.push({ ...common, candidateDigest: contract.baseline.digest, value: baseRows[index][output] });
  }
  const observationArtifact = await createArtifact('autoresearch.observation-batch.v1', { contractDigest: contract.digest, candidateDigest: candidate.digest, split, observations, baselineObservations });
  const primary = contract.objectives[0], primaryOutput = primary.measurement.output;
  const caseScores = cases.map((row, index) => ({ id: row.id, category: row.critical ? 'Required retrieval' : 'Retrieval', baseline: baseRows[index][primaryOutput], candidate: currentRows[index][primaryOutput], retrieved: currentRows[index].retrieved, baselineRetrieved: baseRows[index].retrieved, critical: row.critical }));
  const analysis = analyzeObservations({ baseline: baselineObservations, candidate: observations, metric: contract.objectives[0].metric, direction: contract.objectives[0].direction, split, seed: `${contract.digest}:${candidate.digest}:${split}` });
  const analysisArtifact = await createArtifact('autoresearch.analysis-artifact.v1', { observationDigest: observationArtifact.digest, contractDigest: contract.digest, candidateDigest: candidate.digest, analysis });
  const gates = guardrailResults(contract, metrics);
  const eligible = !gates.some(gate => gate.severity === 'hard' && gate.result !== 'passed') && contract.objectives.every(goal => typeof metrics[goal.metric] === 'number' && Number.isFinite(metrics[goal.metric]));
  return createArtifact('autoresearch.benchmark-evaluation.v1', {
    mode: 'measured-benchmark', benchmark: BENCHMARK_ID, split, contractDigest: contract.digest, candidateDigest: candidate.digest,
    datasetDigest: manifest.digest, environmentDigest: environment.harnessDigest, metrics, baselineMetrics,
    observations, baselineObservations, caseScores, caseScoreMetric: primary.metric, caseScoreScale: 1,
    gates, constraintResults: gates, eligible, critical: metrics.critical_regressions,
    regressions: currentRows.filter((row, index) => row.task_quality < baseRows[index].task_quality).length,
    analysis, artifacts: [
      { schema: observationArtifact.schema, digest: observationArtifact.digest, mediaType: 'application/json', bytes: new TextEncoder().encode(canonicalJson(observationArtifact)).byteLength, materialization: 'Reconstruct from the evaluation observations and baselineObservations with the pinned schema, contractDigest, candidateDigest and split.' },
      { schema: analysisArtifact.schema, digest: analysisArtifact.digest, mediaType: 'application/json', bytes: new TextEncoder().encode(canonicalJson(analysisArtifact)).byteLength, observationDigest: observationArtifact.digest, materialization: 'Reconstruct from the evaluation analysis and observationDigest with the pinned schema, contractDigest and candidateDigest.' },
    ],
    usage: { modelCalls: 0, providerRequests: 0, billedProviderUsd: 0, infrastructureUsd: null, billingState: 'infrastructure-unpriced', note: 'No paid model/provider call occurs. Worker CPU and storage are not priced by this evaluator.' },
    reproducibility: { deterministic: true, repeats: 1, candidateDigest: candidate.digest, baselineDigest: contract.baseline.digest, observationDigest: observationArtifact.digest, implementationDigest: environment.harnessDigest },
  });
}

/** Public projection: no dataset cases, queries, relevance labels, or private corpus. */
export async function benchmarkCapabilities() {
  return { id: BENCHMARK_ID, version: BENCHMARK_VERSION, name: 'Owned retrieval benchmark', dataset: await getBenchmarkDatasetManifest(), environment: await evaluatorEnvironment(), scorers: SCORER_REGISTRY, candidateSchema: CANDIDATE_SCHEMA, allowsUploadedCode: false, productionTaskQualityClaim: false };
}
