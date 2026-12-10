import assert from 'node:assert/strict';
import {
  activeReservations, addResearchCampaign, admitTrial, advanceTrialRecord,
  applyContractChange, bestCandidate, createResearchCampaign, dominates, evaluateConstraints, explainObjectiveComparison,
  improvementLabel, metricValue, setCampaignExecution, settleTrial, stopReason,
  tickResearchState, upgradeResearchState,
} from '../src/research-engine.js';
import {bestTrial as statisticalBest, constraintResult, metricValue as statisticalMetric} from '../src/statistics.js';
import {initialState} from '../src/model.js';
import {goalPriorityLabel,normalizeGoalContract,rankGoalObjectives,validateGoalContract} from '../src/goal-catalog.js';

let checks=0;
function check(name,run){run();checks++;console.log(`PASS ${name}`);}
const objective=(metric,direction='maximize',priority='primary')=>({id:metric,label:metric,metric,direction,priority,unit:metric==='cost_usd'?'USD':'points',target:null});
const QUALITY=objective('task_quality');
const COST=objective('cost_usd','minimize','secondary');
const STABILITY=objective('stability','maximize','tertiary');
const CALLS=objective('tool_calls','minimize','quaternary');
const FOUR=[QUALITY,COST,STABILITY,CALLS];
const FOUR_BASELINE={task_quality:80,cost_usd:.6,stability:90,tool_calls:10};
function campaignState(overrides={}){
  const raw={name:'Engine scenario',description:'Exercise invariant boundaries.',scope:'src/prompts/**',objectives:[QUALITY],constraints:[],selectionStrategy:'single',stop:{maxIterations:null,budgetUsd:1000,maxMinutes:null,plateauTrials:null,stopOnTarget:false},swarm:{mode:'parallel',agents:3,maxInFlight:2,strategy:'hill-climb'},baseline:80,baselineMetrics:{task_quality:80,cost_usd:.6},...overrides};
  const campaign=createResearchCampaign(raw,{id:'test',now:0});
  return {campaigns:[campaign],trials:[],agents:[],events:[],eventLog:[]};
}
function start(state){return setCampaignExecution(state,'test','start',0);}
function admit(state,key='request',options={}){
  const result=admitTrial(state,'test',{now:1,requestId:key,...options});
  assert.ok(result.trial,result.reason);return result;
}
function completion(trial,metrics={task_quality:81,cost_usd:.5},extra={}){
  return {...trial,phase:'completed',status:'completed',percent:100,finishedAt:12001,metrics,score:metrics.task_quality??null,cost:metrics.cost_usd??.5,critical:0,eligible:true,...extra};
}
function finish(state,key,metrics,extra={}){
  const admitted=admit(state,key);return settleTrial(admitted.state,completion(admitted.trial,metrics,extra),12001);
}
const c=state=>state.campaigns[0];

check('Unset iteration cap survives 40 completed attempts',()=>{
  let state=start(campaignState());
  for(let i=0;i<40;i++)state=finish(state,`unlimited-${i}`,{task_quality:81+i/10,cost_usd:.1});
  assert.equal(c(state).stop.maxIterations,null);assert.equal(c(state).iterations,40);
  assert.equal(stopReason(state,c(state),13000),null);
  assert.equal(admit(state,'unlimited-41').trial.seq,41);
});

check('Iteration cap includes in-flight attempts and retains null separately',()=>{
  let state=start(campaignState({stop:{maxIterations:2,budgetUsd:10}}));
  state=admit(state,'first').state;state=admit(state,'second').state;
  assert.equal(admitTrial(state,'test',{requestId:'third'}).reason,'Iteration limit reached');
  state=settleTrial(state,completion(state.trials[0]),12001);
  assert.equal(c(state).execution.enabled,false);assert.equal(c(state).inFlight,1);
  state=settleTrial(state,completion(state.trials[1]),12001);
  assert.equal(c(state).iterations,2);assert.equal(c(state).status,'completed');
});

check('Pending metrics cannot masquerade as a free winning trial',()=>{
  const state=campaignState({objectives:[{...COST,priority:'primary'}]});
  const {trial}=admit(state,'manual',{forceStep:true});
  assert.equal(trial.cost,null);assert.equal(trial.critical,null);assert.equal(trial.eligible,false);
  assert.equal(statisticalMetric(trial,'cost_usd'),null);assert.equal(statisticalBest([trial],COST),null);
  assert.equal(constraintResult(trial,{metric:'critical_regressions',value:0,operator:'<='}).status,'unmeasured');
});

check('Minimizing ranks lower cost and does not promote a worse result',()=>{
  let state=start(campaignState({objectives:[{...COST,priority:'primary'}]}));
  state=finish(state,'better',{task_quality:80,cost_usd:.4});
  const best=c(state).bestTrialId;assert.equal(c(state).bestPrimary,.4);assert.equal(state.trials[0].decision,'kept');
  state=finish(state,'worse',{task_quality:99,cost_usd:.5});
  assert.equal(c(state).bestTrialId,best);assert.equal(c(state).bestPrimary,.4);assert.equal(state.trials[1].decision,'discarded');
  assert.match(improvementLabel(c(state)),/−33\.3% less/);
  assert.match(improvementLabel({...c(state),objectives:[{...QUALITY,unit:'units'}],baselineMetrics:{task_quality:80}},88),/^\+10\.0% gain$/);
});

check('Lexicographic ranking prioritizes primary, then breaks exact ties',()=>{
  let state=start(campaignState({objectives:[QUALITY,COST],selectionStrategy:'lexicographic'}));
  state=finish(state,'a',{task_quality:82,cost_usd:.5});
  state=finish(state,'b',{task_quality:81,cost_usd:.1});
  assert.equal(c(state).bestTrialId,state.trials[0].id);
  state=finish(state,'tie',{task_quality:82,cost_usd:.4});
  assert.equal(c(state).bestTrialId,state.trials[2].id);assert.equal(state.trials[2].decision,'kept');assert.equal(c(state).noImprovementTrials,0);
  state=finish(state,'missing-primary',{cost_usd:.01});
  assert.equal(c(state).bestTrialId,state.trials[2].id);assert.equal(state.trials[3].decision,'discarded');
});

check('Named priority contracts preserve explicit order and migrate repeated-secondary legacy goals',()=>{
  const raw={...c(campaignState()).optimization,objectives:[STABILITY,QUALITY,CALLS,COST]};
  const named=normalizeGoalContract(raw);
  assert.deepEqual(named.objectives.map(goal=>goal.metric),FOUR.map(goal=>goal.metric));
  assert.deepEqual(named.objectives.map(goal=>goal.priority),['primary','secondary','tertiary','quaternary']);
  assert.deepEqual(named.objectives.map(goal=>goal.rank),[1,2,3,4]);
  assert.deepEqual(named.objectives.map((_,index)=>goalPriorityLabel(index)),['Primary','Secondary','Tertiary','Quaternary']);
  const legacy=normalizeGoalContract({...raw,objectives:[COST,QUALITY,{...STABILITY,priority:'secondary'},{...CALLS,priority:'secondary'}]});
  assert.deepEqual(legacy.objectives,named.objectives);
  const reordered=normalizeGoalContract({...raw,objectives:rankGoalObjectives([named.objectives[3],...named.objectives.slice(0,3)])});
  assert.deepEqual(reordered.objectives.map(goal=>goal.metric),['tool_calls','task_quality','cost_usd','stability']);
  const extended=normalizeGoalContract({...raw,objectives:rankGoalObjectives(Array.from({length:16},(_,index)=>objective(`metric_${index}`)))});
  assert.equal(extended.objectives[15].priority,'priority-16');assert.equal(validateGoalContract(extended).length,0);
  assert.ok(validateGoalContract({...extended,objectives:[...extended.objectives,objective('too_many')]}).some(error=>/at most 16/.test(error.message)));
});

check('All four goals decide hill climbing, protect higher ranks and explain recorded selections',()=>{
  let state=start(campaignState({objectives:FOUR,baselineMetrics:FOUR_BASELINE,selectionStrategy:'lexicographic'}));
  const metrics=[
    {task_quality:82,cost_usd:.5,stability:92,tool_calls:8},
    {task_quality:82,cost_usd:.4,stability:1,tool_calls:100},
    {task_quality:82,cost_usd:.4,stability:2,tool_calls:1000},
    {task_quality:82,cost_usd:.4,stability:2,tool_calls:500},
  ];
  metrics.forEach((values,index)=>{
    const previous=c(state).bestTrialId||'baseline';
    state=finish(state,`rank-${index+1}`,values);
    const trial=state.trials.at(-1),decision=trial.selectionDecision;
    assert.equal(c(state).bestTrialId,trial.id);assert.equal(trial.decision,'kept');assert.equal(c(state).noImprovementTrials,0);
    assert.equal(decision.decisiveRank,index+1);assert.equal(decision.outcome,'better');assert.equal(decision.referenceId,previous);
    assert.equal(decision.comparisons.length,4);assert.match(decision.reason,new RegExp(`^${goalPriorityLabel(index)} goal`));
    assert.equal(trial.parent,previous);
  });
  const winner=c(state).bestTrialId;
  const regressions=[
    {task_quality:81,cost_usd:.1,stability:100,tool_calls:1},
    {task_quality:82,cost_usd:.5,stability:100,tool_calls:1},
    {task_quality:82,cost_usd:.4,stability:1,tool_calls:1},
    {task_quality:82,cost_usd:.4,stability:2,tool_calls:501},
  ];
  regressions.forEach((values,index)=>{
    state=finish(state,`regression-${index+1}`,values);
    assert.equal(c(state).bestTrialId,winner);assert.equal(state.trials.at(-1).decision,'discarded');
    assert.equal(state.trials.at(-1).selectionDecision.decisiveRank,index+1);assert.equal(state.trials.at(-1).selectionDecision.outcome,'worse');
    assert.equal(state.trials.at(-1).parent,winner);
  });
  assert.equal(c(state).noImprovementTrials,4);
  state=finish(state,'missing-quaternary',{task_quality:99,cost_usd:.1,stability:100});
  const missing=state.trials.at(-1).selectionDecision;
  assert.equal(c(state).bestTrialId,winner);assert.equal(missing.outcome,'missing');assert.equal(missing.decisiveRank,null);
  assert.equal(missing.comparisons[3].candidateValue,null);assert.match(missing.reason,/quaternary/);
  state=finish(state,'new-quaternary',{task_quality:82,cost_usd:.4,stability:2,tool_calls:499});
  assert.equal(c(state).noImprovementTrials,0);assert.equal(c(state).bestMetrics.tool_calls,499);
  assert.match(state.eventLog.at(-1).detail,/Quaternary goal/);
});

check('Priority reordering changes the winner and forks evidence while legacy metadata alone does not',()=>{
  let state=start(campaignState({objectives:FOUR,baselineMetrics:FOUR_BASELINE,selectionStrategy:'lexicographic'}));
  state=finish(state,'quality',{task_quality:90,cost_usd:.6,stability:95,tool_calls:8});
  state=finish(state,'cost',{task_quality:85,cost_usd:.3,stability:95,tool_calls:8});
  const reordered=rankGoalObjectives([c(state).objectives[1],c(state).objectives[0],...c(state).objectives.slice(2)]);
  assert.equal(bestCandidate(c(state),state.trials).id,state.trials[0].id);
  assert.equal(bestCandidate({...c(state),objectives:reordered},state.trials).id,state.trials[1].id);
  const fork=applyContractChange(state,'test',{...c(state).optimization,objectives:reordered},50000);
  assert.equal(fork.forked,true);assert.equal(fork.campaign.objectives[0].metric,'cost_usd');
  assert.equal(fork.campaign.bestTrialId,null);assert.equal(fork.campaign.bestPrimary,.6);assert.equal(fork.campaign.parentCampaignId,'test');
  assert.equal(state.campaigns[0].bestTrialId,state.trials[0].id);assert.equal(fork.state.trials.length,state.trials.length);
  const legacy=structuredClone(state);
  const legacyGoals=c(legacy).objectives.map(({rank,...goal},index)=>({...goal,priority:index?'secondary':'primary'}));
  c(legacy).objectives=legacyGoals;c(legacy).optimization.objectives=legacyGoals;
  const budgetEdit=applyContractChange(legacy,'test',{...c(legacy).optimization,stop:{...c(legacy).stop,budgetUsd:2000}},50001);
  assert.equal(budgetEdit.forked,false);assert.equal(budgetEdit.campaign.contractId,c(state).contractId);
  assert.equal(budgetEdit.campaign.objectives[3].priority,'quaternary');assert.equal(budgetEdit.campaign.bestTrialId,c(state).bestTrialId);
});

check('Single and Pareto modes retain distinct meanings with four visible priorities',()=>{
  const single=c(campaignState({objectives:FOUR,baselineMetrics:FOUR_BASELINE,selectionStrategy:'single'}));
  const reference={id:'reference',phase:'completed',eligible:true,metrics:{task_quality:81,cost_usd:.5,stability:92,tool_calls:8}};
  const tied={id:'tied',phase:'completed',eligible:true,metrics:{task_quality:81,cost_usd:.4,stability:95,tool_calls:7}};
  const ignored=explainObjectiveComparison(single,tied,reference);
  assert.equal(ignored.outcome,'equal');assert.deepEqual(ignored.comparisons.map(row=>row.usedForSelection),[true,false,false,false]);
  const pareto={...single,selectionStrategy:'pareto'};
  assert.equal(explainObjectiveComparison(pareto,tied,reference).outcome,'better');
  const tradeoff=explainObjectiveComparison(pareto,{...tied,metrics:{...tied.metrics,task_quality:80}},reference);
  assert.equal(tradeoff.outcome,'tradeoff');assert.equal(tradeoff.decisiveRank,null);
  const blocked=explainObjectiveComparison({...single,selectionStrategy:'lexicographic'},{...tied,eligible:false},reference);
  assert.equal(blocked.outcome,'blocked');assert.equal(blocked.comparisons[3].candidateValue,7);
});

check('Pareto keeps real tradeoffs, excludes baseline-dominated and missing vectors',()=>{
  let state=start(campaignState({objectives:[QUALITY,COST],selectionStrategy:'pareto'}));
  state=finish(state,'dominated',{task_quality:79,cost_usd:.7});
  assert.equal(state.trials[0].decision,'discarded');assert.deepEqual(c(state).frontier,[]);
  state=finish(state,'quality',{task_quality:85,cost_usd:.7});
  state=finish(state,'cheap',{task_quality:79,cost_usd:.3});
  assert.deepEqual(new Set(c(state).frontier),new Set([state.trials[1].id,state.trials[2].id]));
  state=finish(state,'dominated-again',{task_quality:78,cost_usd:.4});
  assert.equal(state.trials[3].decision,'discarded');
  state=finish(state,'duplicate',{task_quality:79,cost_usd:.3});
  assert.equal(state.trials[4].decision,'discarded');
  assert.equal(dominates({metrics:{task_quality:80,cost_usd:.2}},{metrics:{task_quality:79,cost_usd:.3}},[QUALITY,COST]),true);
  assert.equal(dominates({metrics:{task_quality:100}},{metrics:{task_quality:79,cost_usd:.3}},[QUALITY,COST]),false);
  let partial=start(campaignState({objectives:[QUALITY,objective('stability','maximize','secondary')],selectionStrategy:'pareto'}));
  partial=finish(partial,'incomplete',{task_quality:99,cost_usd:.5});
  assert.equal(c(partial).bestTrialId,null);assert.equal(c(partial).bestPrimary,80);assert.deepEqual(c(partial).frontier,[]);
  let tied=start(campaignState({objectives:[QUALITY,COST],selectionStrategy:'pareto'}));
  tied=finish(tied,'secondary-only',{task_quality:80,cost_usd:.3});
  assert.equal(c(tied).bestTrialId,tied.trials[0].id);assert.equal(tied.trials[0].decision,'kept');
});

check('Concurrency, budget, and request identity are committed together',()=>{
  let state=start(campaignState({stop:{maxIterations:null,budgetUsd:1.56}}));
  const input=state,original=structuredClone(state),first=admit(state,'__proto__');state=first.state;
  assert.deepEqual(input,original);
  assert.equal(c(original).reservedUsd,0);assert.equal(original.trials.length,0);
  const replay=admitTrial(state,'test',{requestId:'__proto__'});
  assert.equal(replay.state,state);assert.equal(replay.trial.id,first.trial.id);
  state=admit(state,'toString').state;
  assert.equal(activeReservations(c(state)),1.56);assert.equal(c(state).inFlight,2);
  assert.equal(admitTrial(state,'test',{requestId:'overflow'}).trial,null);
  state=settleTrial(state,completion(first.trial,{task_quality:81,cost_usd:.5}),12001);
  assert.equal(c(state).spent,.5);assert.equal(activeReservations(c(state)),.78);
  assert.ok(c(state).spent+activeReservations(c(state))<=c(state).stop.budgetUsd);
  assert.equal(admitTrial(state,'test',{requestId:'too-expensive'}).trial,null);
  const settledReplay=settleTrial(state,completion(first.trial),13000);
  assert.equal(settledReplay,state);assert.equal(c(settledReplay).spent,.5);
  let roomy=start(campaignState());roomy=admit(roomy,'one').state;roomy=admit(roomy,'two').state;
  assert.equal(admitTrial(roomy,'test',{requestId:'three'}).reason,'Concurrency limit reached');
  assert.equal(new Set(roomy.trials.map(t=>t.agentId)).size,2);
});

check('Reservation cannot be overdrawn or refunded by a terminal callback',()=>{
  const {state,trial}=admit(start(campaignState()),'budget');
  for(const cost of [-1,NaN,Infinity,.79])assert.equal(settleTrial(state,completion(trial,{task_quality:90,cost_usd:cost}),12001),state);
  assert.equal(settleTrial(state,completion(trial,{task_quality:90,cost_usd:.3},{cost:.4}),12001),state);
  assert.equal(c(state).spent,0);assert.equal(activeReservations(c(state)),.78);
});

check('Pause drains existing work; only an explicit step can admit while paused',()=>{
  const first=admit(start(campaignState()),'first');let state=setCampaignExecution(first.state,'test','pause',1000);
  assert.equal(admitTrial(state,'test',{requestId:'auto'}).reason,'Campaign admissions are paused');
  assert.equal(admitTrial(state,'test',{requestId:'first'}).trial.id,first.trial.id);
  state=settleTrial(state,completion(first.trial),12001);assert.equal(c(state).spent,.5);assert.equal(c(state).status,'paused');
  state=admit(state,'manual',{forceStep:true}).state;assert.equal(c(state).inFlight,1);assert.equal(c(state).execution.enabled,false);
  state=tickResearchState(state,24001);assert.equal(c(state).iterations,2);assert.equal(state.trials.length,2);
});

check('Manual stop fences stale epochs and releases each reservation once',()=>{
  const first=admit(start(campaignState()),'stale');let state=setCampaignExecution(first.state,'test','stop',1000);
  assert.equal(state.trials[0].phase,'cancelled');assert.equal(state.trials[0].cost,0);assert.equal(activeReservations(c(state)),0);assert.equal(c(state).spent,0);
  assert.equal(settleTrial(state,completion(first.trial),12001),state);
  const stopped=state;assert.equal(setCampaignExecution(state,'test','stop',2000),stopped);
  state=setCampaignExecution(state,'test','start',2000);const fresh=admit(state,'fresh',{now:2001});
  assert.equal(fresh.trial.leaseEpoch,2);assert.equal(settleTrial(fresh.state,{...completion(fresh.trial),leaseEpoch:1},14001),fresh.state);
  const partial=settleTrial(fresh.state,{...fresh.trial,phase:'running',percent:40,cost:.2,metrics:{cost_usd:.2},heartbeat:6000},6001);
  const stoppedPartial=setCampaignExecution(partial,'test','stop',7000);
  assert.equal(c(stoppedPartial).spent,.2);assert.equal(stoppedPartial.trials[1].cost,.2);assert.equal(activeReservations(c(stoppedPartial)),0);
  assert.equal(setCampaignExecution(stoppedPartial,'test','stop',8000),stoppedPartial);
});

check('Callbacks cannot regress phase, change ownership, or settle a different campaign',()=>{
  const first=admit(start(campaignState()),'progress');let state=settleTrial(first.state,{...first.trial,phase:'scoring',percent:80,heartbeat:10000},10000);
  assert.equal(settleTrial(state,{...first.trial,phase:'running',percent:90,heartbeat:11000},11000),state);
  assert.equal(settleTrial(state,{...first.trial,phase:'scoring',percent:90,heartbeat:9000},11000),state);
  assert.equal(settleTrial(state,{...completion(first.trial),campaign:'other'},12001),state);
  const done=completion(state.trials[0],{task_quality:85,cost_usd:.5},{agentId:'impostor',islandId:'elsewhere',reservedCost:50,seq:999,startedAt:999});
  state=settleTrial(state,done,12001);assert.equal(state.trials[0].agentId,first.trial.agentId);assert.equal(state.trials[0].seq,1);assert.equal(state.trials[0].startedAt,1);assert.equal(state.trials[0].reservedCost,.78);
});

check('Coordinator receipt delay does not fence a fresh runner heartbeat',()=>{
  const first=admit(start(campaignState()),'network-delay');
  const progress=advanceTrialRecord(first.trial,c(first.state),10000);
  let state=settleTrial(first.state,progress,10100);
  assert.equal(state.trials[0].heartbeat,10000);assert.equal(state.trials[0].receivedAt,10100);
  const next=advanceTrialRecord(progress,c(state),10050);
  state=settleTrial(state,next,10200);assert.equal(state.trials[0].heartbeat,10050);
  const terminal=advanceTrialRecord(next,c(state),12001);
  assert.equal(terminal.heartbeat,12001);
  state=settleTrial(state,terminal,12100);assert.equal(state.trials[0].phase,'completed');assert.equal(c(state).iterations,1);
});

check('Unknown or invalid hard constraints never become eligible',()=>{
  const hard={id:'custom',label:'Custom safety evaluator',metric:'custom_check',operator:'<=',value:1,severity:'hard'};
  let state=start(campaignState({constraints:[hard]}));
  state=finish(state,'unknown',{task_quality:99,cost_usd:.5});
  assert.equal(state.trials[0].eligible,false);assert.equal(state.trials[0].gates[0].result,'unknown');assert.equal(c(state).bestTrialId,null);
  state=finish(state,'invalid',{task_quality:99,cost_usd:.5,custom_check:NaN});assert.equal(state.trials[1].eligible,false);
  state=finish(state,'known',{task_quality:81,cost_usd:.5,custom_check:.5});assert.equal(state.trials[2].eligible,true);
  assert.equal(constraintResult(state.trials[2],hard).status,'met');
  const missingBoolean=evaluateConstraints({metrics:{},critical:0},c(campaignState({constraints:[{...hard,metric:'harness_immutable',operator:'==',value:true}]})));
  assert.equal(missingBoolean[0].result,'unknown');
  const soft=evaluateConstraints({metrics:{}},{constraints:[{...hard,severity:'soft'}]});assert.equal(soft[0].passed,null);
});

check('Scope checks use recorded paths and reject traversal',()=>{
  const rule={id:'scope',label:'Allowed edits',metric:'mutation_scope',operator:'within',value:'src/prompts/**',severity:'hard'};
  assert.equal(evaluateConstraints({changedPaths:['src/prompts/a.ts']},{constraints:[rule]})[0].result,'passed');
  assert.equal(evaluateConstraints({changedPaths:['src/prompts/../../secret']},{constraints:[rule]})[0].result,'failed');
  assert.equal(evaluateConstraints({metrics:{}},{constraints:[rule]})[0].result,'unknown');
});

check('Target and plateau stops latch while other trials drain',()=>{
  let state=start(campaignState({objectives:[{...QUALITY,target:82}],stop:{maxIterations:null,budgetUsd:10,stopOnTarget:true}}));
  state=admit(state,'target').state;state=admit(state,'remaining').state;
  state=settleTrial(state,completion(state.trials[0],{task_quality:83,cost_usd:.5}),12001);
  assert.equal(c(state).execution.enabled,false);assert.equal(c(state).execution.stopReason,'Primary target reached');
  state=settleTrial(state,completion(state.trials[1],{task_quality:84,cost_usd:.5}),12001);
  assert.equal(c(state).status,'completed');assert.equal(tickResearchState(state,13000).trials.length,2);
  let plateau=start(campaignState({stop:{maxIterations:null,budgetUsd:10,plateauTrials:1}}));
  plateau=admit(plateau,'bad').state;plateau=admit(plateau,'good').state;
  plateau=settleTrial(plateau,completion(plateau.trials[0],{task_quality:79,cost_usd:.5}),12001);
  plateau=settleTrial(plateau,completion(plateau.trials[1],{task_quality:90,cost_usd:.5}),12001);
  assert.equal(c(plateau).execution.stopReason,'Plateau patience reached');assert.equal(c(plateau).execution.enabled,false);
  const timed=campaignState({stop:{maxIterations:null,budgetUsd:10,maxMinutes:1}});const running=start(timed);assert.equal(stopReason(running,c(running),60000),'Elapsed-time limit reached');
});

check('Scientific changes fork without reusing evidence or changing pinned baseline',()=>{
  let state=start(campaignState({dataset:'Distinct tasks',datasetVersion:'v77',harness:'harness-fixed',scorers:['scorer@2'],holdoutDataset:'Sealed tasks',holdoutVersion:'v4'}));
  state=finish(state,'evidence',{task_quality:83,cost_usd:.5});const snapshot=structuredClone(state);
  const raw={...c(state).optimization,objectives:[{...COST,priority:'primary'}]};
  const fork=applyContractChange(state,'test',raw,50000);
  assert.equal(fork.forked,true);assert.notEqual(fork.campaign.contractId,c(state).contractId);assert.equal(fork.campaign.parentContractId,c(state).contractId);
  assert.deepEqual(fork.campaign.baselineMetrics,c(state).baselineMetrics);assert.equal(fork.campaign.dataset,'Distinct tasks');assert.equal(fork.campaign.datasetVersion,'v77');assert.equal(fork.campaign.harness,'harness-fixed');
  assert.equal(fork.campaign.iterations,0);assert.equal(fork.campaign.spent,0);assert.equal(fork.campaign.bestPrimary,.6);assert.equal(fork.campaign.execution.enabled,false);
  assert.deepEqual(state,snapshot);assert.deepEqual(fork.state.campaigns.find(item=>item.id==='test'),c(state));
  const another=applyContractChange(fork.state,'test',raw,50000);assert.notEqual(another.campaign.id,fork.campaign.id);
  const changedDataset=applyContractChange(state,'test',{...c(state).optimization,datasetVersion:'v78'},50001);assert.equal(changedDataset.forked,true);
});

check('Operational edits retain evidence and active in-place edits are refused',()=>{
  let state=start(campaignState());state=finish(state,'first',{task_quality:83,cost_usd:.5});
  const updated=applyContractChange(state,'test',{...c(state).optimization,stop:{...c(state).stop,maxIterations:10}},20000);
  assert.equal(updated.forked,false);assert.equal(updated.campaign.iterations,1);assert.equal(updated.campaign.bestPrimary,83);assert.equal(updated.campaign.contractId,c(state).contractId);
  const active=admit(updated.state,'active').state;
  assert.throws(()=>applyContractChange(active,'test',{...c(active).optimization,stop:{...c(active).stop,maxIterations:20}},21000),/active trials finish/);
  const added=createResearchCampaign({...c(state).optimization,name:'Another'},{id:'other',now:1}),before=structuredClone(added);addResearchCampaign(state,added,2);assert.deepEqual(added,before);
  const empty=campaignState(),custom=objective('custom_loss','minimize');custom.target=.25;
  const changed=applyContractChange(empty,'test',{...c(empty).optimization,objectives:[custom]},1);
  assert.equal(changed.forked,false);assert.equal(changed.campaign.bestPrimary,.35);assert.equal(changed.campaign.baselineMetrics.custom_loss,.35);
});

check('A small custom metric improvement is not discarded by a global tolerance',()=>{
  let state=start(campaignState({objectives:[objective('tiny_loss','minimize')],baselineMetrics:{task_quality:80,cost_usd:.6,tiny_loss:1e-10}}));
  state=finish(state,'tiny',{tiny_loss:1e-11,cost_usd:.5});
  assert.equal(c(state).bestPrimary,1e-11);assert.equal(state.trials[0].decision,'kept');
});

check('Synthetic secondary goals retain their requested direction',()=>{
  const {state,trial}=admit(start(campaignState({objectives:[QUALITY,objective('input_tokens','maximize','secondary')]})),'secondary');
  const result=advanceTrialRecord(trial,c(state),12001);
  assert.ok(result.metrics.input_tokens>c(state).baselineMetrics.input_tokens);assert.ok(result.metrics.task_quality>80);
  assert.equal(result.constraintResults,result.gates);
});

check('Legacy durations stay separate from named p95 and upgrades keep fixture eligibility',()=>{
  assert.equal(metricValue({latency:1.2},'p95_latency_ms'),null);
  const upgraded=upgradeResearchState(initialState(),1000000);
  assert.equal(metricValue(upgraded.trials.find(t=>t.id==='ctx-024'),'p95_latency_ms'),null);
  assert.equal(upgraded.trials.find(t=>t.id==='ctx-024').eligible,true);
  assert.equal(upgraded.trials.find(t=>t.id==='verify-012').eligible,false);
  assert.equal(upgraded.campaigns.find(item=>item.id==='context').bestPrimary,87.6);
});

check('KanBanger labels are display metadata and immutable source changes fork measured history',()=>{
  const systemLinks={kanbanger:{workspaceId:'workspace:imports',projectId:'project:one',name:'Research project'},source:{repositoryId:'repo-one',revision:'a'.repeat(40)}};
  const initial=campaignState({systemLinks});
  assert.equal(c(initial).project,'Research project');
  const state=finish(start(initial),'linked-evidence',{task_quality:82,cost_usd:.4});
  const before=structuredClone(c(state).systemLinks);
  const renamed=applyContractChange(state,'test',{...c(state).optimization,systemLinks:{...systemLinks,kanbanger:{...systemLinks.kanbanger,name:'Project renamed'}}},20000);
  assert.equal(renamed.forked,false);assert.equal(renamed.campaign.project,'Project renamed');
  assert.deepEqual(c(state).systemLinks,before,'Display edits cannot mutate original evidence metadata.');
  const changed=applyContractChange(renamed.state,'test',{...renamed.campaign.optimization,systemLinks:{...renamed.campaign.systemLinks,source:{...systemLinks.source,revision:'b'.repeat(40)}}},30000);
  assert.equal(changed.forked,true);assert.equal(changed.campaign.parentCampaignId,'test');
  assert.equal(changed.campaign.systemLinks.source.revision,'b'.repeat(40));
  assert.equal(changed.state.campaigns.find(row=>row.id==='test').systemLinks.source.revision,'a'.repeat(40));
  assert.equal(changed.state.trials[0].campaign,'test');
});

check('Legacy configuration updates preserve linked identities and branch-only references cannot run',()=>{
  const state=campaignState({systemLinks:{source:{repositoryId:'repo-one',revision:'a'.repeat(40)}}});
  const {systemLinks,...olderClientContract}=c(state).optimization;
  const updated=applyContractChange(state,'test',{...olderClientContract,stop:{...olderClientContract.stop,budgetUsd:2000}},1);
  assert.equal(updated.campaign.systemLinks.source.revision,'a'.repeat(40));
  assert.throws(()=>campaignState({systemLinks:{source:{repositoryId:'repo-one',revision:'main'}}}),/40-character/);
  assert.throws(()=>campaignState({systemLinks:{kanbanger:{projectId:'project-only'}}}),/workspace/);
});

check('A measured fork requests a new server contract instead of reusing incompatible scientific artifacts',()=>{
  const systemLinks={source:{repositoryId:'repo-one',revision:'a'.repeat(40)}};
  const state=campaignState({systemLinks,runner:{kind:'benchmark'},scientificContract:{digest:'previous-contract',systemLinks},scientificContractDigest:'previous-contract',baselineArtifact:{digest:'previous-baseline'},baselineMetrics:{task_quality:80}});
  const changed=applyContractChange(state,'test',{...c(state).optimization,systemLinks:{source:{repositoryId:'repo-two',revision:'b'.repeat(40)}}},20000);
  assert.equal(changed.forked,true);assert.equal(changed.campaign.contractPending,true);
  assert.equal(changed.campaign.scientificContract,undefined);assert.equal(changed.campaign.scientificContractDigest,undefined);assert.equal(changed.campaign.baselineArtifact,undefined);
  assert.deepEqual(changed.campaign.baselineMetrics,{});assert.equal(changed.campaign.baseline,null);
  assert.equal(changed.state.campaigns.find(row=>row.id==='test').scientificContract.digest,'previous-contract');
});

console.log(`\n${checks} research-engine scenarios passed.`);
