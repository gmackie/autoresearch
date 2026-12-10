import assert from 'node:assert/strict';
import { createBenchmarkCampaignDefinition, evaluateBenchmarkCandidate } from '../backend/scientific.js';
import { createArtifact, hashArtifact, verifyArtifact } from '../src/scientific-contract.js';
import { admitTrial, advanceTrialRecord, applyContractChange, cancelResearchTrial, createResearchCampaign, reconcileTrialUsage, setCampaignExecution, settleTrial, upgradeResearchState } from '../src/research-engine.js';
import { RECEIPT_SCHEMA, RUNNER_PROTOCOL, RunnerError, cancelRunner, pollRunner, prepareRunnerAssignment, reconcileRunnerUsage, requestModelProposal, resolveRunner, runBenchmarkTrial, runOwnedTrial, submitRunner, validateRunnerReceipt, verifyRunnerAssignment } from '../backend/runner.js';

let passed = 0;
async function check(label, run) { await run(); console.log(`PASS ${label}`); passed++; }
const definition = await createBenchmarkCampaignDefinition();
const now = Date.now();
const campaign = createResearchCampaign({ ...definition, stop: { ...definition.stop, maxIterations: 8 }, swarm: { mode: 'parallel', agents: 2, maxInFlight: 2, strategy: 'hill-climb' } }, { id: 'runner-check', now });
function fresh(c = campaign) { return upgradeResearchState({ campaigns: [c], trials: [], agents: [], events: [], eventLog: [] }, now); }
function admit(state = fresh(), id = 'admit-1') { const admitted = admitTrial(state, state.campaigns[0].id, { now, requestId: id, forceStep: true }); assert.ok(admitted.trial, admitted.reason); return admitted; }
const admitted = admit();
const assignment = await prepareRunnerAssignment({ campaign, trial: admitted.trial, now });
const measured = await runBenchmarkTrial({ campaign, trial: admitted.trial, assignment, now });

await check('Measured campaigns retain scientific identity without fabricating missing metrics', () => {
  assert.equal(campaign.runner.kind, 'benchmark'); assert.equal(campaign.scientificContract.digest, definition.scientificContract.digest);
  assert.equal(campaign.baselineMetrics.cost_usd, undefined); assert.equal(campaign.baselineMetrics.input_tokens, undefined); assert.equal(campaign.mode, 'measured');
  assert.equal(admitted.trial.reservedCost, 0); assert.equal(admitted.state.agents[0].mode, 'measured');
});
await check('Pinned scientific edits fork before the first trial and retain the dataset identity', () => {
  const scoped = { ...campaign, datasetId: 'approved-dataset' }, before = fresh(scoped), changed = structuredClone(scoped);
  changed.objectives[0].target = 99;
  const fork = applyContractChange(before, scoped.id, changed, now + 1);
  assert.equal(fork.forked, true); assert.equal(fork.campaign.datasetId, 'approved-dataset'); assert.equal(fork.campaign.runner.kind, 'benchmark');
  assert.equal(fork.state.campaigns[0].scientificContract.digest, scoped.scientificContract.digest); assert.equal(fork.state.trials.length, 0);
});
await check('Owned runner executes actual cases and preserves bounded financial scope', async () => {
  assert.equal(measured.phase, 'completed'); assert.equal(measured.synthetic, false);
  assert.equal(measured.caseScores.length, definition.cases); assert.ok(measured.observations.length >= definition.cases * 4);
  for (const goal of campaign.objectives) assert.ok(Number.isFinite(measured.metrics[goal.metric]));
  assert.equal(measured.metrics.p95_latency_ms, undefined); assert.equal(measured.metrics.cost_usd, undefined); assert.equal(measured.tokens, null);
  assert.equal(measured.usageSettlement.scope, 'external-runner-charges'); assert.equal(measured.usageSettlement.platformCompute, 'unpriced'); assert.equal(measured.usageSettlement.invoiceComplete, false);
  await verifyArtifact(measured.receipt); assert.equal(measured.receipt.candidateDigest, measured.candidate.digest);
});
await check('A clean repeat reproduces observations and scientific evidence', async () => {
  const repeated = await runOwnedTrial(assignment, { now });
  assert.deepEqual(repeated.metrics, measured.metrics); assert.deepEqual(repeated.observations, measured.observations);
  assert.equal(repeated.digest, measured.digest); assert.equal(repeated.receipt.observationsDigest, measured.receipt.observationsDigest);
});
await check('Changed assignment contents and expired leases cannot execute', async () => {
  await assert.rejects(() => runOwnedTrial({ ...assignment, allowanceUsd: 9 }, { now }), /digest/);
  await assert.rejects(() => runOwnedTrial(assignment, { now: assignment.deadline + 1 }), /deadline|allowance/);
  const changed = structuredClone(assignment); changed.candidate.configuration.topK = 5;
  await assert.rejects(() => runOwnedTrial(changed, { now }), /digest/);
});
await check('Runner context follows the exact scientific pins and rejects campaign or assignment drift', async () => {
  const links = { source: { repositoryId: 'repo-runner', revision: '1'.repeat(40), repositoryName: 'Editable name' }, runway: { workspaceId: 'runway-workspace', deploymentId: 'observed-reference' } };
  const linkedDefinition = await createBenchmarkCampaignDefinition({ systemLinks: links });
  const linkedCampaign = createResearchCampaign(linkedDefinition, { id: 'linked-runner', now });
  const linkedTrial = admit(fresh(linkedCampaign), 'linked-admit').trial;
  const linkedAssignment = await prepareRunnerAssignment({ campaign: linkedCampaign, trial: linkedTrial, now });
  assert.deepEqual(linkedAssignment.systemLinks, linkedCampaign.scientificContract.systemLinks);
  assert.equal(linkedAssignment.systemLinks.source.repositoryName, undefined);
  const output = await runOwnedTrial(linkedAssignment, { now });
  assert.equal(output.systemLinksDigest, linkedAssignment.systemLinksDigest);
  assert.equal(output.receipt.systemLinksDigest, linkedAssignment.systemLinksDigest);
  assert.equal(output.checkpoint.systemLinksDigest, linkedAssignment.systemLinksDigest);
  const drift = { ...linkedCampaign, systemLinks: { ...linkedCampaign.systemLinks, source: { ...links.source, revision: '2'.repeat(40) } } };
  await assert.rejects(() => prepareRunnerAssignment({ campaign: drift, trial: linkedTrial, now }), /system links differ/);
  const forged = await createArtifact(linkedAssignment.schema, { ...linkedAssignment, systemLinks: { ...linkedAssignment.systemLinks, source: { ...linkedAssignment.systemLinks.source, revision: '3'.repeat(40) } } });
  await assert.rejects(() => verifyRunnerAssignment(forged, { now }), /system links differ/);
});
await check('Real work never advances through the synthetic timer or falls back', () => {
  assert.equal(advanceTrialRecord(admitted.trial, campaign, now + 60000), admitted.trial);
  assert.throws(() => resolveRunner({ runner: { kind: 'missing-provider' } }), /Unknown runner/);
  assert.throws(() => resolveRunner({ runner: { kind: 'service', reservationUsd: 1 } }), /binding/);
});
await check('Parallel lanes preserve parent artifact identity and independent admission', async () => {
  const firstSettled = settleTrial(admitted.state, measured, now + 100);
  const next = admit(firstSettled, 'admit-2');
  assert.equal(next.trial.parentCandidate.digest, firstSettled.trials.find(t => t.id === next.trial.parent)?.candidate?.digest || campaign.baselineArtifact.digest);
  const nextAssignment = await prepareRunnerAssignment({ campaign: firstSettled.campaigns[0], trial: next.trial, now });
  assert.equal(nextAssignment.parentDigest, next.trial.parentCandidate.digest); assert.notEqual(nextAssignment.id, assignment.id);
});
await check('Canceling one search lane fences its result and preserves other trials', () => {
  const second = admit(admitted.state, 'parallel-2');
  const cancelled = cancelResearchTrial(second.state, campaign.id, admitted.trial.id, now + 1);
  assert.equal(cancelled.trials[0].phase, 'cancelled'); assert.equal(cancelled.trials[1].phase, 'proposing');
  assert.equal(cancelled.campaigns[0].execution.epoch, campaign.execution.epoch);
  assert.equal(settleTrial(cancelled, measured, now + 2), cancelled);
});

const serviceCampaign = { ...campaign, id: 'service-check', runner: { kind: 'service', id: 'owned-remote', reservationUsd: 1 }, stop: { ...campaign.stop, budgetUsd: 2 } };
const external = admit(fresh(serviceCampaign));
const serviceAssignment = await prepareRunnerAssignment({ campaign: serviceCampaign, trial: external.trial, now });
const evidence = await evaluateBenchmarkCandidate({ contract: serviceAssignment.contract, candidate: serviceAssignment.candidate });
const externalReceipt = await createArtifact(RECEIPT_SCHEMA, {
  protocol: RUNNER_PROTOCOL, assignmentId: serviceAssignment.id, assignmentDigest: serviceAssignment.digest,
  workspaceId: serviceAssignment.workspaceId, campaignId: serviceAssignment.campaignId, trialId: serviceAssignment.trialId,
  epoch: serviceAssignment.epoch, attempt: serviceAssignment.attempt, contractDigest: serviceAssignment.contractDigest,
  candidateDigest: serviceAssignment.candidateDigest, evidenceDigest: evidence.digest,
  observationsDigest: await hashArtifact(evidence.observations), status: 'completed', finishedAt: now,
  usage: { final: false, chargedUsd: null },
});
const token = crypto.randomUUID() + crypto.randomUUID();
function envelope(fields = {}) { return { protocol: RUNNER_PROTOCOL, assignmentId: serviceAssignment.id, assignmentDigest: serviceAssignment.digest, epoch: serviceAssignment.epoch, attempt: serviceAssignment.attempt, handle: 'provider-job-1', status: 'accepted', ...fields }; }
const calls = [];
const env = { RESEARCH_RUNNER_TOKEN: token, RESEARCH_RUNNER: { async fetch(request) {
  if (request.url.endsWith('/capabilities')) return Response.json({ protocol: RUNNER_PROTOCOL, idempotentSubmit: true, statusByAssignment: true, enforcesAllowance: true });
  calls.push({ url: request.url, headers: Object.fromEntries(request.headers), body: await request.json() });
  if (request.url.endsWith('/usage')) return Response.json(envelope({ usage: { final: true, receiptId: 'usage-receipt-1', chargedUsd: .4 } }));
  if (request.url.endsWith('/status')) return Response.json(envelope({ status: 'completed', result: evidence, receipt: externalReceipt }));
  if (request.url.endsWith('/cancel')) return Response.json(envelope({ status: 'cancelled' }));
  return Response.json(envelope());
} } };

await check('Service execution uses only the configured binding and stable assignment key', async () => {
  const response = await submitRunner(serviceAssignment, env); assert.equal(response.handle, 'provider-job-1');
  assert.equal(calls[0].url, 'https://runner.internal/v1/trials/submit'); assert.equal(calls[0].headers.authorization, `Bearer ${token}`);
  assert.equal(calls[0].headers['idempotency-key'], serviceAssignment.id); assert.equal(calls[0].body.assignment.digest, serviceAssignment.digest);
  const status = await pollRunner(response.handle, serviceAssignment, env); assert.equal(status.status, 'completed');
  const cancelled = await cancelRunner(response.handle, serviceAssignment, env); assert.equal(cancelled.status, 'cancelled');
});
await check('A transport timeout is ambiguous and never invokes the simulator', async () => {
  let attempts = 0;
  await assert.rejects(() => submitRunner(serviceAssignment, { ...env, RESEARCH_RUNNER: { fetch(request) { if(request.url.endsWith('/capabilities'))return env.RESEARCH_RUNNER.fetch(request);attempts++; throw new Error('Network down'); } } }), error => error instanceof RunnerError && error.ambiguous && error.code === 'RUNNER_TRANSPORT');
  assert.equal(attempts, 1);
});
await check('Stale epochs, changed artifacts and runner redirects are rejected', async () => {
  await assert.rejects(() => pollRunner(null, serviceAssignment, { ...env, RESEARCH_RUNNER: { fetch: () => Response.json(envelope({ epoch: 99 })) } }), /active assignment/);
  await assert.rejects(() => validateRunnerReceipt(externalReceipt, serviceAssignment, { ...evidence, metrics: { task_quality: 999 } }), /digest/);
  await assert.rejects(() => submitRunner(serviceAssignment, { ...env, RESEARCH_RUNNER: { fetch: request => request.url.endsWith('/capabilities') ? env.RESEARCH_RUNNER.fetch(request) : new Response(null, { status: 307, headers: { location: 'https://untrusted.invalid/' } }) } }), /redirect/i);
});
await check('Authenticated but incorrect measurements fail independent evaluation', async () => {
  const empty = await createArtifact(evidence.schema, { ...evidence, observations: [] });
  const emptyReceipt = await createArtifact(RECEIPT_SCHEMA, { ...externalReceipt, evidenceDigest: empty.digest, observationsDigest: await hashArtifact([]) });
  await assert.rejects(() => validateRunnerReceipt(emptyReceipt, serviceAssignment, empty), /no observations/);
  const invented = await createArtifact(evidence.schema, { ...evidence, metrics: { ...evidence.metrics, task_quality: 999 } });
  const inventedReceipt = await createArtifact(RECEIPT_SCHEMA, { ...externalReceipt, evidenceDigest: invented.digest });
  await assert.rejects(() => validateRunnerReceipt(inventedReceipt, serviceAssignment, invented), /Independent evaluation/);
  const lateReceipt = await createArtifact(RECEIPT_SCHEMA, { ...externalReceipt, finishedAt: serviceAssignment.deadline + 1 });
  await assert.rejects(() => validateRunnerReceipt(lateReceipt, serviceAssignment, evidence), /lease/);
});
const unresolved = settleTrial(external.state, { ...external.trial, ...evidence, phase: 'completed', percent: 100, score: evidence.metrics.task_quality, cost: 0, usageSettlement: { status: 'unknown', chargedUsd: null, final: false } }, now + 20);
await check('Unknown provider usage stays reserved after a completed measurement', () => {
  assert.equal(unresolved.campaigns[0].reservedUsd, 1); assert.equal(unresolved.campaigns[0].spent, 0);
  assert.equal(unresolved.campaigns[0].reservations[external.trial.id].status, 'unsettled'); assert.equal(unresolved.trials[0].usageSettlement.status, 'unknown');
  assert.equal(unresolved.trials[0].metrics.cost_usd, undefined);
  const more = admit(unresolved, 'service-2');
  assert.equal(admitTrial(more.state, serviceCampaign.id, { now, requestId: 'service-3', forceStep: true }).trial, null);
});
await check('Usage reconciliation charges once and preserves the historical decision', async () => {
  const usage = await reconcileRunnerUsage('provider-job-1', serviceAssignment, env);
  const reconciled = reconcileTrialUsage(unresolved, usage, now + 30);
  assert.equal(reconciled.campaigns[0].spent, .4); assert.equal(reconciled.campaigns[0].reservedUsd, 0);
  assert.deepEqual(reconciled.trials[0].selectionDecision, unresolved.trials[0].selectionDecision);
  assert.equal(reconcileTrialUsage(reconciled, usage, now + 40), reconciled);
  assert.throws(() => reconcileTrialUsage(reconciled, { ...usage, chargedUsd: .5 }), /reused/);
});
await check('Late overrun invoices are recorded and stop further admission', () => {
  const overrun = reconcileTrialUsage(unresolved, { campaignId: serviceCampaign.id, trialId: external.trial.id, leaseEpoch: external.trial.leaseEpoch, receiptId: 'overrun-1', chargedUsd: 1.25, final: true }, now + 50);
  assert.equal(overrun.campaigns[0].spent, 1.25); assert.equal(overrun.campaigns[0].accountingAlert.overrunUsd, .25); assert.equal(overrun.campaigns[0].execution.enabled, false);
});
await check('Campaign stop retains unknown runner billing after fencing late results', () => {
  const stopped = setCampaignExecution(external.state, serviceCampaign.id, 'stop', now + 1);
  assert.equal(stopped.trials[0].phase, 'cancelled'); assert.equal(stopped.campaigns[0].reservedUsd, 1); assert.equal(stopped.campaigns[0].spent, 0);
  assert.equal(stopped.trials[0].usageSettlement.status, 'unknown'); assert.equal(settleTrial(stopped, { ...external.trial, phase: 'completed', percent: 100, cost: .1 }, now + 5), stopped);
});
await check('Model proposals require explicit model, pricing and service policy', async () => {
  const proposer = { ...env, RESEARCH_PROPOSER_TOKEN: token, RESEARCH_PROPOSER_MODELS: 'owned-model', RESEARCH_PROPOSER: { fetch: async request => {
    const body = await request.json(); assert.equal(body.model, 'owned-model'); assert.ok(body.max_completion_tokens <= 2048); assert.equal(body.tools, undefined);
    assert.ok(!JSON.stringify(body).includes('relevant_authorized'));
    return Response.json({ id: 'proposal-1', choices: [{ message: { content: JSON.stringify({ configuration: { topK: 2 }, hypothesis: 'Retrieve a second relevant item.' }) } }], usage: { prompt_tokens: 80, completion_tokens: 30 } });
  } } };
  await assert.rejects(() => requestModelProposal({ assignment: serviceAssignment, model: 'unapproved' }, proposer), /allowlist/);
  const result = await requestModelProposal({ assignment: serviceAssignment, model: 'owned-model', price: { version: 'test-v1', inputUsdPerMillion: 1, outputUsdPerMillion: 2 } }, proposer);
  assert.equal(result.candidate.configuration.topK, 2); assert.equal(result.usage.chargedUsd, null); assert.equal(result.usage.billingStatus, 'unreconciled');
});
console.log(`\n${passed} real-runner scenarios passed.`);
