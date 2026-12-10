import { repositoryRuntimeCapabilities } from './repository-inputs.js';

const terminal = value => ['completed', 'failed', 'cancelled'].includes(value);
const stage = (id, status, detail) => ({ id, status, detail });
export function repositoryResultSummary(record) {
  if (!record) return null;
  return { id: record.id, label: record.label || record.id, status: record.status, phase: record.phase || record.status, configuration: record.configuration,
    eligible: record.eligible === true && !record.selectionPending, selectionPending: !!record.selectionPending, metrics: record.metrics || {},
    summary: record.error || (record.selectionPending ? 'Awaiting comparison group' : record.comparison?.reason || null),
    parentId: record.parentId || null, search: record.search || null, candidateDigest: record.candidateDigest || null,
    evidenceDigest: record.evidenceDigest || null, receipt: record.receipt || null, checks: record.checks || {},
    commands: [], artifacts: [], commandCount: record.commandCount || 0, artifactCount: record.artifactCount || 0, evidenceAvailable: !!record.evidenceDigest, changedPaths: record.changedPaths || [],
    comparison: record.comparison || null, measured: terminal(record.status) && !!record.receipt,
    finishedAt: record.finishedAt || null };
}

export function projectRepositoryRun(state, material, env) {
  const capabilities = repositoryRuntimeCapabilities(env);
  const active = state.jobs.some(job => !terminal(job.status));
  const selected = state.selectedCandidateId === 'baseline' ? state.baseline : state.trials.find(trial => trial.id === state.selectedCandidateId) || state.baseline;
  const baselinePassed = state.baseline?.status === 'completed' && state.baseline.eligible === true;
  const validation = state.validation, validated = validation?.status === 'passed';
  const approval = state.approval;
  const approved = validated && approval?.candidateId === validation.candidateId && approval.validationDigest === validation.digest;
  const runningSearch = state.enabled || state.trials.some(trial => !terminal(trial.status));
  const completeSearch = baselinePassed && state.trials.length > 0 && !runningSearch && state.trials.every(trial => terminal(trial.status) && !trial.selectionPending);
  const selectedEligible = selected?.id !== 'baseline' && selected?.eligible === true && !selected.selectionPending;
  const links = material.contract.systemLinks, runway = links.runway;
  const handoffPins = !!runway?.workspaceId && !!runway?.planId && /^sha256:[a-f0-9]{64}$/.test(runway?.planRevision || '');
  const commands = [], artifacts = [];
  const actions = [
    { id: 'baseline', label: state.baseline?.status === 'failed' ? 'Retry baseline' : 'Run baseline', enabled: capabilities.configured && !active && !baselinePassed && !state.selectionLocked, reason: capabilities.configured ? active ? 'An evaluation is already active.' : baselinePassed ? 'The baseline has already been measured.' : null : 'The isolated repository runner is unavailable.' },
    { id: 'start', label: state.trials.length ? 'Resume search' : 'Start search', enabled: capabilities.configured && baselinePassed && !active && !state.enabled && !state.selectionLocked && !state.exhausted, reason: state.selectionLocked ? 'Final validation locked this search; prepare a new experiment to continue.' : !baselinePassed ? 'Measure an eligible baseline first.' : state.exhausted ? state.stopReason : null },
    { id: 'pause', label: 'Pause new groups', enabled: state.enabled === true, reason: 'Admitted candidates retain their immutable comparison group.' },
    { id: 'stop', label: 'Stop search', enabled: active || state.enabled, reason: null },
    { id: 'validate', label: 'Validate selected candidate', enabled: completeSearch && selectedEligible && !state.selectionLocked, reason: !completeSearch ? 'Finish the comparison group and pause or stop search first.' : !selectedEligible ? 'Choose an eligible measured candidate.' : state.selectionLocked ? 'The exact selection is already locked.' : null },
    { id: 'approve', label: 'Approve validated candidate', enabled: validated && !approved, reason: validated ? null : 'Independent final validation must pass before review approval.' },
    { id: 'handoff', label: state.handoff ? 'Reconcile Runway handoff' : 'Request Runway preview', enabled: approved && handoffPins, reason: !approved ? 'Approve the exact validated evidence first.' : !handoffPins ? 'Pin a Runway workspace, plan and plan revision when preparing the experiment.' : null },
  ];
  const measured = material.contract.objectives.map(goal => ({ metric: goal.metric, label: goal.label, value: typeof selected?.metrics?.[goal.metric] === 'number' ? selected.metrics[goal.metric] : null, unit: goal.unit, samples: selected?.receipt ? material.contract.repository.evaluation.repetitions : null }));
  const stageRows = [
    stage('inputs', 'passed', 'Source bytes, canonical Git tree and commit, mutation domain, commands, evaluator and workload are pinned.'),
    stage('baseline', baselinePassed ? 'passed' : active && state.jobs.some(job => job.kind === 'baseline' && !terminal(job.status)) ? 'running' : state.baseline?.status === 'failed' || state.baseline?.status === 'completed' ? 'failed' : 'pending', state.baseline?.error || (baselinePassed ? 'Independent build and required tests completed on the pinned source.' : 'Explicit baseline execution is required before candidate search.')),
    stage('search', runningSearch ? 'running' : completeSearch ? 'passed' : baselinePassed ? 'pending' : 'blocked', state.stopReason || `${state.trials.filter(trial => terminal(trial.status)).length} of ${state.trials.length} admitted candidates finished.`),
    stage('validation', validation?.status === 'running' ? 'running' : validated ? 'passed' : validation?.status === 'failed' ? 'failed' : completeSearch ? 'pending' : 'blocked', validation?.reason || 'The exact selected candidate and baseline are independently evaluated on held-out cases.'),
    stage('handoff', state.handoff?.status === 'succeeded' ? 'passed' : state.handoff && !['blocked', 'failed', 'cancelled', 'attention'].includes(state.handoff.status) ? 'running' : state.handoff || state.handoffError ? 'blocked' : approved && handoffPins ? 'pending' : 'blocked', state.handoffError || state.handoff?.reason || (!approved ? 'Exact evidence needs a recorded review approval.' : !handoffPins ? 'A pinned Runway plan is required.' : 'Runway admission and delivery are tracked separately from research eligibility.')),
  ];
  return { id: state.id, name: state.name, workspaceId: state.workspaceId, status: state.status, sequence: state.sequence, createdAt: state.createdAt, updatedAt: state.updatedAt,
    summary: state.stopReason || state.status, selectedCandidateId: state.selectedCandidateId || 'baseline', contractDigest: material.contract.digest,
    definition: material.definition, source: material.contract.source, domain: { digest: material.contract.mutationDomainDigest, coordinates: material.domain.coordinates.map(coordinate => ({ id: coordinate.id, path: coordinate.path, alternatives: coordinate.alternatives.map(({ content, ...metadata }) => metadata) })), combinations: material.domain.combinations },
    provenance: { kind: 'imported-snapshot', verified: true, detail: 'Imported source bytes and Git identities are verified. Importing a snapshot does not grant or attest current access to a Source repository or deployment provider.' },
    candidates: [repositoryResultSummary(state.baseline), ...state.trials.map(repositoryResultSummary)].filter(Boolean), validation: validation || null, approval: approval || null, handoff: state.handoff || null,
    statistics: { admitted: state.trials.length, completed: state.trials.filter(trial => trial.status === 'completed').length, eligible: state.trials.filter(trial => trial.eligible && !trial.selectionPending).length, active: state.jobs.filter(job => !terminal(job.status)).length, sourceBytes: material.source.totalBytes, externalChargeUsd: 0, platformCompute: 'unpriced' },
    execution: { status: state.status, mode: 'repository', summary: state.stopReason || 'Isolated, measured repository execution', stages: stageRows, actions,
      runner: { configured: capabilities.configured, id: material.contract.profile.id, digest: material.contract.profile.digest }, isolation: { kind: 'cloudflare-worker-loader', verified: !!selected?.receipt },
      assignmentId: selected?.receipt?.assignmentId || null, contractDigest: material.contract.digest, candidateDigest: selected?.candidateDigest || null,
      measurements: measured, commands, artifacts, commandCount: selected?.commandCount || 0, artifactCount: selected?.artifactCount || 0, evidenceAvailable: !!selected?.evidenceDigest,
      limitations: ['This profile compiles and executes a single JavaScript module with an independently installed workload. It does not execute package scripts, install dependencies, run a browser or query a database.', 'Cloudflare compute is not priced by this research budget. External calls and paid model execution are disabled.'],
    } };
}
