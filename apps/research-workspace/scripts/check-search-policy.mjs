import assert from 'node:assert/strict';
import { SEARCH_METHODS, DEFAULT_SEARCH_POLICY, normalizeSearchPolicy, validateSearchPolicy, searchCandidateConfiguration } from '../src/search-policy.js';
import { createDefaultGoalContract } from '../src/goal-catalog.js';
import { admitTrial, applyContractChange, cancelResearchTrial, createResearchCampaign, finalizeSearchBoundary, setCampaignExecution, settleTrial, upgradeResearchState } from '../src/research-engine.js';
import { BASELINE_CONFIGURATION, createArtifact, createCandidateArtifact, hashArtifact, proposeBenchmarkCandidate, verifyScientificContract } from '../src/scientific-contract.js';
import { createBenchmarkCampaignDefinition } from '../backend/scientific.js';
import { prepareRunnerAssignment, runBenchmarkTrial, runOwnedTrial, verifyRunnerAssignment } from '../backend/runner.js';

let count=0,clock=Date.now();
async function check(label,run){await run();console.log(`PASS ${label}`);count++;}
const policy=(method,extra={})=>normalizeSearchPolicy({method,...extra});
function stateFor(method,extra={}){
 const base=createDefaultGoalContract({name:'Search verification',description:'Check actual candidate exploration policy.'});
 const campaign=createResearchCampaign({...base,objectives:[{id:'quality',label:'Quality',metric:'task_quality',direction:'maximize',unit:'points',target:null}],constraints:[],selectionStrategy:'single',stop:{...base.stop,maxIterations:null,budgetUsd:1000},swarm:{mode:'parallel',agents:3,maxInFlight:3,strategy:'hill-climb'},baselineMetrics:{task_quality:0},search:policy(method),...extra},{id:'search-check',now:clock});
 return upgradeResearchState({campaigns:[campaign],trials:[],agents:[],events:[],eventLog:[]},clock);
}
const c=state=>state.campaigns[0];
function admit(state,key=`req-${state.trials.length}`){return admitTrial(state,c(state).id,{now:++clock,requestId:key,forceStep:true});}
async function finish(state,trial,value,extra={}){
 const parent=trial.parentCandidate||state.trials.find(t=>t.id===trial.parent)?.candidate||await createCandidateArtifact(BASELINE_CONFIGURATION);
 const candidate=extra.candidate||await proposeBenchmarkCandidate({seq:trial.seq,parent,trialId:trial.id,searchStep:trial.search,searchPolicy:c(state).search});
 return settleTrial(state,{...trial,candidate,phase:'completed',status:'completed',percent:100,cost:.1,metrics:{task_quality:value},eligible:true,heartbeat:++clock,...extra},clock);
}
async function one(state,value,extra={}){const admission=admit(state);assert.ok(admission.trial,admission.reason);return finish(admission.state,admission.trial,value,extra);}

await check('Strict optional policy preserves legacy omission and rejects unsupported settings',()=>{
 assert.equal(normalizeSearchPolicy(undefined),null);assert.equal(normalizeSearchPolicy(null),null);
 assert.deepEqual(policy('greedy'),DEFAULT_SEARCH_POLICY);assert.equal(Object.isFrozen(policy('greedy')),true);
 for(const invalid of [{method:'bayesian'},{method:'annealing'},{seed:-1},{seed:'12'},{batchSize:1},{beamWidth:17},{restartAfter:0},{credentials:'secret'},{schema:'v2'}])assert.equal(validateSearchPolicy(invalid).length,1);
 assert.equal(SEARCH_METHODS.length,6);
});

await check('Greedy follows the eligible incumbent and protects admitted ancestry',async()=>{
 let state=await one(stateFor('greedy'),5),next=admit(state);assert.equal(next.trial.parent,state.trials[0].id);
 state=await finish(next.state,next.trial,99,{eligible:false,search:{method:'random-search'}});
 assert.equal(c(state).bestTrialId,state.trials[0].id);assert.equal(state.trials[1].search.method,'greedy');
 next=admit(state);assert.equal(next.trial.parent,state.trials[0].id);
});

await check('Best-of-N waits for its frozen-parent cohort and selects independently of completion order',async()=>{
 let state=stateFor('best-of-n',{search:policy('best-of-n',{batchSize:3})});const trials=[];
 for(let i=0;i<3;i++){const a=admit(state);state=a.state;trials.push(a.trial);}
 assert.equal(new Set(trials.map(t=>t.parent)).size,1);assert.equal(new Set(trials.map(t=>t.search.cohortId)).size,1);
 state=await finish(state,trials[2],7);assert.equal(c(state).bestTrialId,null);assert.equal(state.trials[2].selectionPending,true);
 assert.equal(admit(state,'blocked-by-cohort').reason,'Search cohort is still running');
 state=await finish(state,trials[0],4);assert.equal(c(state).bestTrialId,null);
 state=await finish(state,trials[1],9);assert.equal(c(state).bestTrialId,trials[1].id);assert.equal(state.trials.filter(t=>t.decision==='kept').length,1);
 assert.ok(state.trials.every(t=>t.selectionPending===false));
 assert.equal(admit(state).trial.parent,trials[1].id);
});

await check('Cohorts work with one worker, shorten at an iteration cap, and do not stop on partial plateaus',async()=>{
 const oneLane={mode:'solo',agents:1,maxInFlight:1,strategy:'hill-climb'};
 let state=stateFor('best-of-n',{search:policy('best-of-n',{batchSize:3}),swarm:oneLane,stop:{budgetUsd:100,maxIterations:4,plateauTrials:1}});
 state=setCampaignExecution(state,c(state).id,'start',++clock);
 state=await one(state,-1);assert.equal(c(state).execution.enabled,true);assert.equal(c(state).noImprovementTrials,0);
 state=await one(state,3);assert.equal(state.trials[1].parent,'baseline');assert.equal(c(state).bestTrialId,null);
 state=await one(state,2);assert.equal(c(state).bestTrialId,state.trials[1].id);
 const a=admit(state);assert.equal(a.trial.search.cohortSize,1);assert.equal(a.trial.parent,state.trials[1].id);
 state=await finish(a.state,a.trial,4);assert.equal(c(state).bestTrialId,a.trial.id);assert.equal(c(state).execution.stopReason,'Iteration limit reached');
});

await check('Failed and cancelled alternatives cannot win; manual stop resolves only admitted evidence',async()=>{
 let state=stateFor('best-of-n',{search:policy('best-of-n',{batchSize:4})}),a=admit(state);state=a.state;
 state=await finish(state,a.trial,7);
 const b=admit(state);state=b.state;state=cancelResearchTrial(state,c(state).id,b.trial.id,++clock);
 assert.equal(c(state).bestTrialId,null);
 state=setCampaignExecution(state,c(state).id,'stop',++clock);
 assert.equal(c(state).bestTrialId,a.trial.id);assert.equal(state.trials[0].searchResolution.truncated,true);assert.equal(state.trials[0].searchResolution.admitted,2);assert.equal(state.trials[1].eligible,false);
 const oldCohort=state.trials[0].search.cohortId;state=setCampaignExecution(state,c(state).id,'start',++clock);
 assert.notEqual(admit(state).trial.search.cohortId,oldCohort);
});

await check('Pareto cohorts retain genuine tradeoffs but not equal duplicates',async()=>{
 const second={id:'cost',label:'Latency',metric:'p95_latency_ms',direction:'minimize',unit:'ms',target:null};
 let state=stateFor('best-of-n',{search:policy('best-of-n',{batchSize:3}),selectionStrategy:'pareto',objectives:[{id:'quality',label:'Quality',metric:'task_quality',direction:'maximize',unit:'points',target:null},second],baselineMetrics:{task_quality:0,p95_latency_ms:10}});
 const trials=[];for(let i=0;i<3;i++){const a=admit(state);state=a.state;trials.push(a.trial);}
 state=await finish(state,trials[1],2,{metrics:{task_quality:2,p95_latency_ms:20}});
 state=await finish(state,trials[2],2,{metrics:{task_quality:2,p95_latency_ms:20}});
 state=await finish(state,trials[0],1,{metrics:{task_quality:1,p95_latency_ms:5}});
 assert.deepEqual(state.trials.filter(t=>t.decision==='kept').map(t=>t.id),[trials[0].id,trials[1].id]);assert.equal(state.trials[2].decision,'discarded');
});

await check('Paused cohorts remain open, but lowered limits and elapsed deadlines resolve their admitted evidence',async()=>{
 let state=await one(stateFor('best-of-n',{search:policy('best-of-n',{batchSize:3})}),5);
 const paused=setCampaignExecution(state,c(state).id,'pause',++clock);assert.equal(paused.trials[0].selectionPending,true);assert.equal(c(paused).bestTrialId,null);
 const limited=applyContractChange(paused,c(paused).id,{...c(paused).optimization,stop:{...c(paused).stop,maxIterations:1}},++clock);
 assert.equal(limited.state.trials[0].selectionPending,false);assert.equal(limited.campaign.bestTrialId,limited.state.trials[0].id);assert.equal(limited.state.trials[0].searchResolution.boundaryReason,'Iteration limit reached');
 const budget=applyContractChange(paused,c(paused).id,{...c(paused).optimization,stop:{...c(paused).stop,budgetUsd:.1}},++clock);
 assert.equal(budget.state.trials[0].selectionPending,false);assert.equal(budget.campaign.execution.stopReason,'Campaign budget exhausted');
 const timed=applyContractChange(paused,c(paused).id,{...c(paused).optimization,stop:{...c(paused).stop,maxMinutes:1}},++clock).state;
 const resumed=setCampaignExecution(timed,c(timed).id,'start',c(timed).execution.startedAt+60001);
 assert.equal(resumed.trials[0].selectionPending,false);assert.equal(resumed.trials[0].searchResolution.boundaryReason,'Elapsed-time limit reached');
 const forcedStep=admitTrial(timed,c(timed).id,{now:c(timed).execution.startedAt+60001,requestId:'late-step',forceStep:true});
 assert.equal(forcedStep.trial,null);assert.equal(forcedStep.state.trials[0].selectionPending,false);
});

await check('Storage capacity bounds new groups and safely finalizes a partial existing group',async()=>{
 let state=stateFor('best-of-n',{search:policy('best-of-n',{batchSize:4})});
 const bounded=admitTrial(state,c(state).id,{now:++clock,requestId:'bounded',forceStep:true,maxStoredTrials:2});assert.equal(bounded.trial.search.cohortSize,2);
 state=await finish(bounded.state,bounded.trial,5);const second=admitTrial(state,c(state).id,{now:++clock,requestId:'bounded-second',forceStep:true,maxStoredTrials:2});state=await finish(second.state,second.trial,7);
 assert.ok(state.trials.every(t=>t.selectionPending===false));assert.equal(admitTrial(state,c(state).id,{now:++clock,requestId:'over-cap',forceStep:true,maxStoredTrials:2}).trial,null);
 let partial=await one(stateFor('best-of-n',{search:policy('best-of-n',{batchSize:4})}),6);
 const capped=admitTrial(partial,c(partial).id,{now:++clock,requestId:'new-lower-cap',forceStep:true,maxStoredTrials:1});assert.equal(capped.state.trials[0].selectionPending,false);assert.equal(capped.state.trials[0].searchResolution.truncated,true);
 assert.equal(finalizeSearchBoundary(partial,c(partial).id,clock,null),partial);
 const active=admit(partial);assert.equal(finalizeSearchBoundary(active.state,c(partial).id,clock,'Stored trial capacity reached'),active.state);
});

await check('Pending groups reject topology changes while allowing concurrency changes and explicit stop',async()=>{
 const state=await one(stateFor('best-of-n',{search:policy('best-of-n',{batchSize:4})}),5),base=c(state).optimization;
 assert.throws(()=>applyContractChange(state,c(state).id,{...base,swarm:{...base.swarm,mode:'islands'}},++clock),/Finish the pending search group/);
 assert.throws(()=>applyContractChange(state,c(state).id,{...base,swarm:{...base.swarm,agents:4}},++clock),/Finish the pending search group/);
 const adjusted=applyContractChange(state,c(state).id,{...base,swarm:{...base.swarm,maxInFlight:2}},++clock);assert.equal(adjusted.forked,false);assert.equal(adjusted.state.trials[0].selectionPending,true);assert.equal(adjusted.campaign.swarm.maxInFlight,2);
 const stopped=setCampaignExecution(adjusted.state,c(state).id,'stop',++clock),changed=applyContractChange(stopped,c(state).id,{...c(stopped).optimization,swarm:{...c(stopped).swarm,mode:'islands'}},++clock);
 assert.equal(changed.forked,false);assert.equal(changed.campaign.swarm.mode,'islands');assert.equal(changed.state.trials[0].selectionPending,false);
});

await check('Coordinate sweep changes only one knob and advances after exhausting its alternatives',async()=>{
 let state=stateFor('coordinate',{swarm:{mode:'solo',agents:1,maxInFlight:1,strategy:'hill-climb'}});
 for(let i=0;i<4;i++)state=await one(state,[1,5,3,2][i]);
 assert.deepEqual(state.trials.map(t=>t.search.operator.value),[1,2,3,4]);assert.ok(state.trials.every(t=>t.search.coordinate==='titleWeight'&&t.parent==='baseline'));
 for(const trial of state.trials)assert.deepEqual(Object.keys(trial.candidate.configuration).filter(key=>trial.candidate.configuration[key]!==BASELINE_CONFIGURATION[key]),['titleWeight']);
 assert.equal(c(state).bestTrialId,state.trials[1].id);
 const next=admit(state);assert.equal(next.trial.search.coordinate,'removeStopWords');assert.equal(next.trial.search.cohortSize,1);assert.equal(next.trial.parent,state.trials[1].id);
});

await check('Random search samples independently and replays deterministically',async()=>{
 let state=stateFor('random-search',{search:policy('random-search',{seed:42})});state=await one(state,10);
 const next=admit(state);assert.equal(next.trial.parent,'baseline');assert.equal(next.trial.search.operator.kind,'sample');
 const first=searchCandidateConfiguration(BASELINE_CONFIGURATION,next.trial.search,c(state).search),repeat=searchCandidateConfiguration(BASELINE_CONFIGURATION,next.trial.search,c(state).search);
 assert.deepEqual(first,repeat);assert.notDeepEqual(first,state.trials[0].candidate.configuration);
 const replay=admitTrial(next.state,c(state).id,{requestId:next.trial.requestId,forceStep:true});assert.deepEqual(replay.trial.search,next.trial.search);
});

await check('Random restart retains the global best but explores a fresh lane trajectory after a plateau',async()=>{
 let state=stateFor('random-restart',{search:policy('random-restart',{restartAfter:2,seed:7}),swarm:{mode:'solo',agents:1,maxInFlight:1,strategy:'hill-climb'}});
 state=await one(state,10);const global=state.trials[0].id;state=await one(state,9);state=await one(state,8);
 const restart=admit(state);assert.equal(restart.trial.search.restarted,true);assert.equal(restart.trial.parent,'baseline');assert.equal(restart.trial.search.operator.kind,'sample');
 state=await finish(restart.state,restart.trial,1);assert.equal(c(state).bestTrialId,global);
 const local=admit(state);assert.equal(local.trial.parent,restart.trial.id);assert.equal(local.trial.search.trajectoryId,restart.trial.search.trajectoryId);
 state=await finish(local.state,local.trial,2);assert.equal(c(state).bestTrialId,global);
});

await check('Beam expands multiple distinct eligible parents without confusing width and concurrency',async()=>{
 let state=stateFor('beam',{search:policy('beam',{beamWidth:3}),swarm:{mode:'solo',agents:1,maxInFlight:1,strategy:'hill-climb'}});
 for(const value of [10,8,7])state=await one(state,value);
 const next=admit(state);assert.equal(next.trial.search.beamParents.length,3);assert.equal(new Set(next.trial.search.beamParents).size,3);
 assert.ok(next.trial.search.beamParents.includes(state.trials[0].id));assert.equal(c(state).swarm.maxInFlight,1);
 state=await finish(next.state,next.trial,100,{eligible:false});const later=admit(state);assert.ok(!later.trial.search.beamParents.includes(next.trial.id));
 const duplicate=await createCandidateArtifact(state.trials[0].candidate.configuration,{parentDigest:state.trials[0].candidate.digest,trialId:later.trial.id});
 state=await finish(later.state,later.trial,9,{candidate:duplicate});const pool=admit(state).trial.search.beamParents;
 assert.ok(!(pool.includes(state.trials[0].id)&&pool.includes(later.trial.id)));
});

await check('Policy edits fork scientific history and omitted older-client fields retain the current policy',async()=>{
 let state=await one(stateFor('greedy'),5);
 const changed=applyContractChange(state,c(state).id,{...c(state).optimization,search:policy('beam')},++clock);assert.equal(changed.forked,true);assert.equal(changed.campaign.search.method,'beam');assert.equal(c(changed.state).search.method,'greedy');
 const {search,...older}=c(state).optimization;const operational=applyContractChange(state,c(state).id,{...older,stop:{...c(state).stop,budgetUsd:2000}},++clock);assert.equal(operational.forked,false);assert.deepEqual(operational.campaign.search,c(state).search);
});

await check('All six search methods execute actual owned cases with policy and operator receipts',async()=>{
 for(const method of SEARCH_METHODS.map(x=>x.id)){
   const definition=await createBenchmarkCampaignDefinition({search:policy(method,{seed:17})});
   const campaign=createResearchCampaign(definition,{id:`measured-${method}`,now:clock});
   let state=upgradeResearchState({campaigns:[campaign],trials:[],agents:[],events:[]},clock);
   const a=admitTrial(state,campaign.id,{now:clock,requestId:'actual',forceStep:true});assert.ok(a.trial,a.reason);
   const assignment=await prepareRunnerAssignment({campaign:a.state.campaigns[0],trial:a.trial,now:clock});
   const output=await runOwnedTrial(assignment,{now:clock});
   assert.equal(output.receipt.source,'owned-pinned-evaluator');assert.equal(output.receipt.searchPolicyDigest,definition.scientificContract.searchPolicyDigest);assert.equal(output.receipt.searchStepDigest,await hashArtifact(a.trial.search));
   assert.equal(output.checkpoint.search.method,method);assert.ok(output.observations.length>0);
   const repeat=await runOwnedTrial(assignment,{now:clock});assert.equal(repeat.digest,output.digest);
 }
});

await check('Scientific and runner validation reject rehashed policy, step, and candidate drift',async()=>{
 const definition=await createBenchmarkCampaignDefinition({search:policy('coordinate')});const campaign=createResearchCampaign(definition,{id:'pin-check',now:clock});
 const state=upgradeResearchState({campaigns:[campaign],trials:[],agents:[],events:[]},clock),a=admitTrial(state,campaign.id,{now:clock,requestId:'pin',forceStep:true});
 const assignment=await prepareRunnerAssignment({campaign,trial:a.trial,now:clock});
 await assert.rejects(()=>prepareRunnerAssignment({campaign:{...campaign,search:policy('beam')},trial:a.trial,now:clock}),/search settings differ/);
 const altered=await createArtifact(definition.scientificContract.schema,{...definition.scientificContract,search:policy('beam')});await assert.rejects(()=>verifyScientificContract(altered),/policy digest/);
 const step={...assignment.search,operator:{kind:'coordinate',key:'titleWeight',value:4}};
 const forged=await createArtifact(assignment.schema,{...assignment,search:step,searchStepDigest:await hashArtifact(step)});
 await assert.rejects(()=>verifyRunnerAssignment(forged,{now:clock}),/candidate differs/);
 const unpinned=await createArtifact(assignment.schema,{...assignment,searchPolicyDigest:'sha256:'+'0'.repeat(64)});await assert.rejects(()=>verifyRunnerAssignment(unpinned,{now:clock}),/search identity/);
});

await check('Legacy contracts and evidence omit new policy fields entirely',async()=>{
 const definition=await createBenchmarkCampaignDefinition();assert.equal(Object.hasOwn(definition.scientificContract,'search'),false);assert.equal(Object.hasOwn(definition.scientificContract,'searchPolicyDigest'),false);
 const campaign=createResearchCampaign(definition,{id:'legacy-search',now:clock}),state=upgradeResearchState({campaigns:[campaign],trials:[],agents:[],events:[]},clock),a=admitTrial(state,campaign.id,{now:clock,requestId:'legacy',forceStep:true});
 assert.equal(a.trial.search,undefined);const assignment=await prepareRunnerAssignment({campaign,trial:a.trial,now:clock});assert.equal(assignment.search,undefined);
 const output=await runBenchmarkTrial({campaign,trial:a.trial,assignment,now:clock});assert.equal(output.searchPolicyDigest,undefined);assert.equal(output.receipt.searchStepDigest,undefined);
});

await check('Owned benchmark rejects repository plans before constructing scientific evidence',async()=>{
 for(const input of [{repository:{kind:'frontend'}},{optimization:{repository:{kind:'backend'}}},{optimizationContract:{repository:{kind:'fullstack'}}},{runner:{kind:'repository-plan'}}])await assert.rejects(()=>createBenchmarkCampaignDefinition(input),/repository evaluator/);
});

console.log(`\n${count} search-policy scenarios passed.`);
