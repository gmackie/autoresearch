import {bestCandidate} from './research-engine.js';
import {orderGoalObjectives} from './goal-catalog.js';

/** Pure statistical summaries. These functions never turn a search result into an approval. */
export const finite = value => typeof value === 'number' && Number.isFinite(value);
export const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
export function variance(values) {
  if (values.length < 2) return null;
  const center = mean(values);
  return values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1);
}
export function quantile(values, probability) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const position = Math.max(0, Math.min(1, probability)) * (sorted.length - 1);
  const lower = Math.floor(position), upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}
function hash(text) {
  let state = 2166136261;
  for (const char of String(text)) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return state >>> 0;
}
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export const METRICS = {
  task_quality: { label: 'Task quality', unit: 'points', direction: 'maximize' },
  input_tokens: { label: 'Input tokens', unit: 'tokens', direction: 'minimize' },
  cost_usd: { label: 'Trial cost', unit: 'USD', direction: 'minimize' },
  p95_latency_ms: { label: 'p95 latency', unit: 'ms', direction: 'minimize' },
  tool_calls: { label: 'Tool calls', unit: 'calls', direction: 'minimize' },
  defect_detection: { label: 'Defect detection', unit: 'points', direction: 'maximize' },
  handoff_quality: { label: 'Handoff quality', unit: 'points', direction: 'maximize' },
  val_bpb: { label: 'Validation loss', unit: 'bits/byte', direction: 'minimize' },
};
const metricAliases = {
  quality: 'task_quality', taskQuality: 'task_quality', task_quality_score: 'task_quality',
  tokens: 'input_tokens', inputTokens: 'input_tokens', cost: 'cost_usd', costUsd: 'cost_usd',
  latency: 'p95_latency_ms', p95Latency: 'p95_latency_ms', p95LatencyMs: 'p95_latency_ms',
  toolCalls: 'tool_calls', defectDetection: 'defect_detection', handoffQuality: 'handoff_quality', valBpb: 'val_bpb',
};
export const canonicalMetric = key => metricAliases[key] || key;
export function primaryObjective(campaign = {}) {
  const objectives = campaign.objectives || [];
  const objective = objectives.find(item => item.priority === 'primary') || objectives[0];
  const legacyKey = /defect/i.test(campaign.metric || '') ? 'defect_detection' : /handoff/i.test(campaign.metric || '') ? 'handoff_quality' : 'task_quality';
  const metric = canonicalMetric(objective?.metric || legacyKey);
  return { ...METRICS[metric], label: objective?.label || METRICS[metric]?.label || campaign.metric || metric, unit: objective?.unit || METRICS[metric]?.unit || 'units', direction: objective?.direction || METRICS[metric]?.direction || 'maximize', ...objective, metric };
}
export function metricValue(trial, key) {
  if (!trial) return null;
  const canonical = canonicalMetric(key);
  if (finite(trial.metrics?.[canonical])) return trial.metrics[canonical];
  if (finite(trial.metrics?.[key])) return trial.metrics[key];
  for (const [alias, target] of Object.entries(metricAliases)) {
    if (target === canonical && alias !== 'latency' && finite(trial.metrics?.[alias])) return trial.metrics[alias];
  }
  const legacy = { task_quality: trial.score, defect_detection: trial.score, handoff_quality: trial.score, input_tokens: trial.tokens, cost_usd: trial.cost, tool_calls: trial.toolCalls, val_bpb: trial.valBpb };
  // A single recorded runtime is not an observed p95. Require that named metric.
  return finite(legacy[canonical]) ? legacy[canonical] : null;
}
export function eligible(trial) {
  return trial.eligible === true && (!trial.phase||trial.phase==='completed') && !(trial.critical > 0) && !['failed', 'cancelled', 'rejected'].includes(trial.decision) && !['failed', 'cancelled', 'running', 'queued', 'proposing', 'evaluating'].includes(trial.status);
}
export function bestTrial(trials, campaign) {
  // Use the same incumbent policy as admission and settlement, including all ranked goals.
  return bestCandidate(campaign, trials.filter(eligible));
}
export function baselineValue(campaign, trials, objective) {
  if (finite(campaign.baselineMetrics?.[objective.metric])) return campaign.baselineMetrics[objective.metric];
  if (finite(objective.baseline)) return objective.baseline;
  const reference = [...trials].sort((a, b) => a.seq - b.seq).find(trial => trial.parent === 'baseline' || trial.seq === 1);
  const recorded = metricValue(reference, objective.metric);
  if (finite(recorded)) return recorded;
  if (['task_quality', 'defect_detection', 'handoff_quality'].includes(objective.metric) && finite(campaign.baseline)) return campaign.baseline;
  return null;
}
export function formatMetric(value, metricOrObjective, { signed = false, compact = false } = {}) {
  if (!finite(value)) return '—';
  const objective = typeof metricOrObjective === 'string' ? { metric: metricOrObjective, ...METRICS[canonicalMetric(metricOrObjective)] } : metricOrObjective;
  const unit = String(objective?.unit || 'units');
  const number = Math.abs(value) < 1e-9 ? 0 : value;
  const sign = signed && number > 0 ? '+' : '';
  if (/USD|\$/.test(unit) || objective?.metric === 'cost_usd') return `${number < 0 ? '−' : sign}$${Math.abs(number).toFixed(Math.abs(number) < 1 ? 3 : 2)}`;
  if (/token|call|count/i.test(unit)) return `${sign}${new Intl.NumberFormat('en-US', { maximumFractionDigits: signed ? 1 : 0, notation: compact ? 'compact' : 'standard' }).format(number)}`;
  if (unit === 'ms') return `${sign}${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(number)} ms`;
  if (/bits|bpb/.test(unit)) return `${sign}${number.toFixed(3)}`;
  return `${sign}${number.toFixed(1)}`;
}

/** Each matched case ID contributes exactly one independent pair. */
export function matchedPairs(rows = [], scale = 1) {
  const ids = new Set(), pairs = [];
  let excluded = 0, duplicates = 0;
  for (const row of rows) {
    const id = row?.id;
    if (id == null || !finite(row.baseline) || !finite(row.candidate)) { excluded++; continue; }
    if (ids.has(String(id))) { duplicates++; continue; }
    ids.add(String(id));
    pairs.push({ ...row, id: String(id), baseline: row.baseline * scale, candidate: row.candidate * scale, difference: (row.candidate - row.baseline) * scale });
  }
  return { pairs: pairs.sort((a,b) => a.id.localeCompare(b.id)), excluded, duplicates };
}

/** Paired percentile bootstrap, deterministic seed, 2,000 Monte Carlo resamples by default. */
export function pairedSummary(rows = [], { scale = 1, direction = 'maximize', seed = 'autoresearch', resamples = 2000 } = {}) {
  const { pairs, excluded, duplicates } = matchedPairs(rows, scale);
  const differences = pairs.map(row => row.difference);
  const estimate = mean(differences);
  const improved = differences.filter(delta => direction === 'minimize' ? delta < -1e-9 : delta > 1e-9).length;
  const regressed = differences.filter(delta => direction === 'minimize' ? delta > 1e-9 : delta < -1e-9).length;
  const result = { n: pairs.length, pairs, excluded, duplicates, mean: estimate, baseline: mean(pairs.map(row => row.baseline)), candidate: mean(pairs.map(row => row.candidate)), variance: variance(differences), improved, regressed, unchanged: pairs.length - improved - regressed, interval: null, distribution: [], resamples: 0, method: 'paired-percentile-bootstrap', confidenceLevel: 0.95, adaptiveSelectionAdjusted: false };
  if (pairs.length < 2) return result;
  const rng = random(hash(`${seed}:${differences.join(',')}`));
  const count = Math.max(200, Math.min(10000, Math.floor(resamples)));
  const distribution = Array.from({ length: count }, () => {
    let sum = 0;
    for (let i = 0; i < differences.length; i++) sum += differences[Math.floor(rng() * differences.length)];
    return sum / differences.length;
  });
  return { ...result, interval: [quantile(distribution, .025), quantile(distribution, .975)], distribution, resamples: count };
}

export function stageEvidence(trial, stage = 'development', objective = {}) {
  if (!trial) return { rows: [], score: null, scale: 1, metric: objective.metric, replicates: [], status: 'unavailable' };
  const evaluation = trial.evaluations?.[stage] || {};
  const stagePrefix = stage === 'development' ? '' : stage === 'selection' ? 'selection' : 'holdout';
  const rows = evaluation.caseScores || (stagePrefix ? trial[`${stagePrefix}CaseScores`] : trial.caseScores) || [];
  const scale = evaluation.caseScoreScale ?? (stagePrefix ? trial[`${stagePrefix}CaseScoreScale`] : trial.caseScoreScale) ?? 1;
  const metric = evaluation.caseScoreMetric || (stagePrefix ? trial[`${stagePrefix}CaseScoreMetric`] : trial.caseScoreMetric) || objective.metric;
  const score = stage === 'development' ? metricValue(trial, objective.metric) : finite(evaluation.metrics?.[objective.metric]) ? evaluation.metrics[objective.metric] : stage === 'holdout' && ['task_quality', 'defect_detection', 'handoff_quality'].includes(objective.metric) && finite(trial.holdoutScore) ? trial.holdoutScore : finite(evaluation.score) && metric === objective.metric ? evaluation.score : null;
  const replicates = (evaluation.replicates || (stagePrefix ? trial[`${stagePrefix}Replicates`] : trial.replicates) || []).filter(finite);
  const status = stage === 'development' ? 'available' : evaluation.status || (stage === 'holdout' ? trial.holdout : null) || 'unavailable';
  return { rows, score, scale: finite(scale) ? scale : 1, metric: canonicalMetric(metric), replicates, status };
}

export function paretoFront(trials, dimensions) {
  const pool = trials.filter(trial => eligible(trial) && dimensions.every(dimension => finite(metricValue(trial, dimension.metric))));
  return pool.filter(candidate => !pool.some(other => {
    if (other.id === candidate.id) return false;
    const comparisons = dimensions.map(dimension => {
      const difference = metricValue(other, dimension.metric) - metricValue(candidate, dimension.metric);
      return dimension.direction === 'minimize' ? -difference : difference;
    });
    return comparisons.every(value => value >= 0) && comparisons.some(value => value > 0);
  }));
}

export function constraintResult(trial, constraint) {
  const gate=trial?.gates?.find?.(row=>row.id===constraint.id);
  if(gate)return {status:gate.result==='passed'?'met':gate.result==='failed'?'violated':'unmeasured',value:gate.observed??null};
  const explicit = trial?.constraintResults?.find?.(row => row.id === constraint.id);
  if (explicit && typeof explicit.passed === 'boolean') return { status: explicit.passed ? 'met' : 'violated', value: explicit.value ?? null };
  const metric = constraint.metric;
  const value = metric === 'critical_regressions' ? trial?.critical : metricValue(trial, metric);
  const target = typeof constraint.value === 'number' ? constraint.value : Number(constraint.value);
  if (!finite(value) || !finite(target)) return { status: 'unmeasured', value: null };
  const operators = { '<=': (a,b) => a <= b, '>=': (a,b) => a >= b, '<': (a,b) => a < b, '>': (a,b) => a > b, '=': (a,b) => a === b, '==': (a,b) => a === b, '===': (a,b) => a === b, '!=': (a,b) => a !== b };
  const test = operators[constraint.operator];
  return test ? { status: test(value, target) ? 'met' : 'violated', value } : { status: 'unmeasured', value: null };
}

function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[=+@\t\r\n]/.test(text) || /^-\D/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
export function trialCsv(campaign, trials, objective) {
  const objectives=orderGoalObjectives(campaign.objectives?.length?campaign.objectives:[objective]);
  const header = ['campaign_id','trial_id','candidate','primary_metric','direction','value','eligible','decision','cost_usd','agent_id','island_id','matched_development_pairs','holdout_status','evidence_mode','selection_strategy','selection_outcome','decisive_priority','selection_reason',...objectives.flatMap((_,index)=>[`objective_${index+1}_metric`,`objective_${index+1}_direction`,`objective_${index+1}_value`])];
  const rows = trials.map(trial => [campaign.id,trial.id,trial.label,objective.metric,objective.direction,metricValue(trial,objective.metric),eligible(trial),trial.decision,metricValue(trial,'cost_usd'),trial.agentId || '',trial.islandId || '',matchedPairs(trial.caseScores || []).pairs.length,trial.holdout || 'unavailable','synthetic-prototype',campaign.selectionStrategy||'single',trial.selectionDecision?.outcome||'',trial.selectionDecision?.decisiveRank??'',trial.selectionDecision?.reason||'',...objectives.flatMap(goal=>[goal.metric,goal.direction,metricValue(trial,goal.metric)])]);
  return [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
}

export const STATISTICS_SOURCES = [
  { label: 'Paired bootstrap resampling', publisher: 'SciPy reference', url: 'https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.bootstrap.html', note: 'Resample matching case indices together; this prototype uses a seeded percentile interval.' },
  { label: 'Adaptive analysis and holdout reuse', publisher: 'Dwork et al., 2015', url: 'https://arxiv.org/abs/1506.02629', note: 'Repeated adaptive use can overfit a holdout. Final confirmation needs a protected analysis plan.' },
  { label: 'Confidence sequences', publisher: 'Howard et al., 2021', url: 'https://arxiv.org/abs/1810.08240', note: 'Time-uniform methods address repeated peeking. They are research guidance here, not implemented inference.' },
  { label: 'Multi-objective optimization', publisher: 'Optuna documentation', url: 'https://optuna.readthedocs.io/en/stable/tutorial/20_recipes/002_multi_objective.html', note: 'Keep objective directions explicit and inspect the non-dominated candidate set.' },
];
