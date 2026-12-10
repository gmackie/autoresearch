import {createDefaultGoalContract,normalizeGoalContract,validateGoalContract,orderGoalObjectives,goalPriorityLabel} from './goal-catalog.js';
import {systemLinksDigestInput} from './system-links.js';
import {normalizeSearchPolicy,SEARCH_STEP_SCHEMA,SEARCH_COORDINATES,coordinateAlternatives,searchNeighbors,searchSeedIndex} from './search-policy.js';
import {evaluationContractFor,cases,criticalCase} from './model.js';

export const ENGINE_VERSION='research-runtime-v3';
export const ACTIVE_PHASES=['proposing','running','scoring'];
export const TERMINAL_PHASES=['completed','failed','cancelled'];
export const TRIAL_DURATION_MS=12000;
const clone=value=>structuredClone(value);
const round=(value,digits=4)=>Number(value.toFixed(digits));
const seedHash=text=>[...String(text)].reduce((hash,ch)=>(Math.imul(hash,31)+ch.charCodeAt(0))>>>0,2166136261);
const unitRandom=(seed,index)=>{let v=(seed+Math.imul(index+1,2654435761))>>>0;v^=v<<13;v^=v>>>17;v^=v<<5;return(v>>>0)/4294967295;};
const has=(record,key)=>Object.hasOwn(record||{},key);
const put=(record,key,value)=>Object.defineProperty(record,key,{value,writable:true,enumerable:true,configurable:true});
const EPSILON=1e-8;
const PHASE_ORDER={proposing:0,running:1,scoring:2,completed:3,failed:3,cancelled:3};
const PINNED_FIELDS=['baseline','baselineMetrics','dataset','cases','holdoutCases','datasetVersion','harness','scorers','holdoutDataset','holdoutVersion','runner','scientificContract','scientificContractDigest','baselineArtifact','datasetId'];
export const isMeasuredCampaign=campaign=>!!campaign?.runner&&((typeof campaign.runner==='string'?campaign.runner:campaign.runner.kind)!=='synthetic');
const measurementMode=campaign=>isMeasuredCampaign(campaign)?'measured':'synthetic';
const pinnedFields=source=>Object.fromEntries(PINNED_FIELDS.filter(key=>source?.[key]!=null).map(key=>[key,clone(source[key])]));
export const primaryObjective=campaign=>orderGoalObjectives(campaign.objectives||[])[0]||{id:'quality',label:campaign.metric||'Task quality',metric:'task_quality',direction:'maximize',unit:'points',target:null,priority:'primary'};
export const isActiveTrial=trial=>ACTIVE_PHASES.includes(trial.phase);
export const isCompletedTrial=trial=>trial.phase==='completed'||(!trial.phase&&Number.isFinite(trial.score));
export function metricValue(trial,key){
  if(trial?.metrics&&Object.hasOwn(trial.metrics,key))return trial.metrics[key];
  // A recorded duration is not a sample of task latencies from which to infer p95.
  const legacy={task_quality:trial?.score,defect_detection:trial?.score,handoff_quality:trial?.score,input_tokens:trial?.tokens,cost_usd:trial?.cost};
  return Object.hasOwn(legacy,key)?legacy[key]:null;
}
export function baselineValue(campaign,key=primaryObjective(campaign).metric){return campaign.baselineMetrics?.[key]??(key.includes('quality')||key==='defect_detection'?campaign.baseline:null);}
export function formatMetric(value,objective={}){if(typeof value!=='number'||!Number.isFinite(value))return'—';const key=typeof objective==='string'?objective:objective.metric;const unit=typeof objective==='object'?objective.unit:'';if(key==='cost_usd'||unit==='USD')return `$${value.toFixed(value<1?3:2)}`;if(key==='p95_latency_ms'||unit==='ms')return value>=1000?`${(value/1000).toFixed(2)}s`:`${Math.round(value)}ms`;if(key==='input_tokens'||unit==='tokens')return value>=1000?`${(value/1000).toFixed(1)}k`:`${Math.round(value)}`;if(key==='val_bpb'||unit==='bits/byte')return value.toFixed(4);if(Math.abs(value)<.1&&value!==0)return value.toPrecision(3);return value.toLocaleString('en-US',{maximumFractionDigits:1});}
export function improvement(campaign,value){const goal=primaryObjective(campaign),baseline=baselineValue(campaign,goal.metric);if(!Number.isFinite(value)||!Number.isFinite(baseline))return null;return goal.direction==='minimize'?baseline-value:value-baseline;}
export function improvementLabel(campaign,value=campaign.bestPrimary){const goal=primaryObjective(campaign),base=baselineValue(campaign);const delta=improvement(campaign,value);if(delta==null)return'No evidence yet';if(goal.unit==='points')return`${delta>=0?'+':''}${delta.toFixed(1)} pp`;if(base!==0){const magnitude=Math.abs(delta/base*100).toFixed(1);if(goal.direction==='minimize')return`${delta>=0?'−':'+'}${magnitude}% ${delta>=0?'less':'more'}`;return`${delta>=0?'+':'−'}${magnitude}% ${delta>=0?'gain':'loss'}`;}return`${delta>=0?'+':''}${formatMetric(delta,goal)}`;}

function baselineMetrics(campaign){if(isMeasuredCampaign(campaign))return{...(campaign.baselineMetrics||{})};const b=campaign.baseline??78.4;return {task_quality:b,defect_detection:campaign.id==='verify'?94.2:b,handoff_quality:campaign.id==='handoff'?81.2:b,input_tokens:18400,cost_usd:campaign.id==='triage'?.49:.85,p95_latency_ms:campaign.id==='verify'?760000:5400,tool_calls:12,val_bpb:1.52,...campaign.baselineMetrics};}
function seedMetrics(trial,campaign){
 const metrics={...trial.metrics};
 const scoreMetric=/defect/i.test(campaign.metric||'')?'defect_detection':/handoff/i.test(campaign.metric||'')?'handoff_quality':'task_quality';
 for(const [key,value] of [[scoreMetric,trial.score],['input_tokens',trial.tokens],['cost_usd',trial.cost]])if(!has(metrics,key)&&Number.isFinite(value))metrics[key]=value;
 // The legacy rows are explicitly synthetic fixtures. Their named checks are
 // migrated, but unrelated performance metrics remain unmeasured.
 if(!isMeasuredCampaign(campaign)&&!trial.phase&&Number.isFinite(trial.score)){
   if(!has(metrics,'permissions_preserved')&&Number.isFinite(trial.critical))metrics.permissions_preserved=trial.critical===0;
   if(!has(metrics,'harness_immutable'))metrics.harness_immutable=true;
 }
 return metrics;
}
function fleetFor(campaign){const names=['Ada','Turing','Hopper','Shannon','Lovelace','Dijkstra','Knuth','Liskov','Lamport','McCarthy','Hamilton','Kay','Pearl','Fei-Fei','Minsky','Norvig'];return Array.from({length:campaign.swarm.agents},(_,i)=>({id:`${campaign.id}:agent:${i+1}`,campaign:campaign.id,name:names[i],role:['Explorer','Optimizer','Boundary critic','Context specialist'][i%4],islandId:campaign.swarm.mode==='islands'?`island-${i%Math.min(3,campaign.swarm.agents)+1}`:'shared',status:'idle',trialId:null,completed:0,leaseEpoch:1,heartbeat:null,mode:measurementMode(campaign)}));}
export function upgradeResearchState(input,now=Date.now()){
 const state=clone(input);state.schemaVersion=2;state.events ||= [];state.eventLog ||= [];state.agents ||= [];
 state.campaigns=(state.campaigns||[]).map(c=>{
   const contract=createDefaultGoalContract(c),execution={enabled:false,startedAt:null,pausedAt:null,stopReason:null,epoch:1,...c.execution};
   const metrics=baselineMetrics(c);for(const goal of contract.objectives)if(!isMeasuredCampaign(c)&&!Number.isFinite(metrics[goal.metric]))metrics[goal.metric]=goal.target!=null?(goal.direction==='minimize'?goal.target*1.4:goal.target*.7):1;
   return{...c,...contract,optimization:contract,maxTrials:contract.stop.maxIterations,budget:contract.stop.budgetUsd,baselineMetrics:metrics,execution,sequence:c.sequence||0,reservedUsd:c.reservedUsd||0,reservations:c.reservations||{},settled:c.settled||{},requestIds:c.requestIds||{},noImprovementTrials:c.noImprovementTrials||0,bestPrimary:c.bestPrimary??metrics[contract.objectives[0].metric],bestTrialId:c.bestTrialId||null,frontier:c.frontier||[],status:execution.enabled?'running':c.status==='running'?'paused':c.status,mode:measurementMode(c),doId:`campaign:${c.id}`};
 });
 state.trials=(state.trials||[]).map(t=>{
   const c=state.campaigns.find(c=>c.id===t.campaign);if(!c)return t;
   const phase=t.phase||(Number.isFinite(t.score)?'completed':'proposing');
   const trial={...t,phase,status:phase,percent:t.percent??(phase==='completed'?100:10),metrics:seedMetrics(t,c),leaseEpoch:t.leaseEpoch||1,agentId:t.agentId||`${c.id}:agent:${((t.seq-1)%c.swarm.agents)+1}`,islandId:t.islandId||(c.swarm.mode==='islands'?`island-${(t.seq-1)%Math.min(3,c.swarm.agents)+1}`:'shared'),startedAt:t.startedAt??now-(c.iterations-t.seq+1)*45000,finishedAt:t.finishedAt??(phase==='completed'?now-(c.iterations-t.seq)*45000:null),doId:`trial:${t.id}`,mode:measurementMode(c)};
   if(isActiveTrial(trial)){trial.eligible=false;if(!Number.isFinite(t.metrics?.cost_usd)){trial.cost=null;delete trial.metrics.cost_usd;}}
   else if(phase==='completed'){
     trial.gates=evaluateConstraints(trial,c);trial.constraintResults=trial.gates;
     trial.eligible=t.eligible!==false&&!trial.gates.some(g=>g.severity==='hard'&&g.result!=='passed');
   }else trial.eligible=false;
   if(t.id==='ctx-024'&&!t.caseScores){trial.caseScores=cases.map(x=>({id:x.id,baseline:x.base,candidate:x.candidate,category:x.category}));trial.caseScoreScale=100;trial.caseScoreMetric='task_quality';}
   if(t.id==='verify-012'&&!t.caseScores){trial.caseScores=[{id:criticalCase.id,baseline:1,candidate:0,category:'Critical regressions'}];trial.caseScoreScale=100;trial.caseScoreMetric='defect_detection';}
   return trial;
 });
 for(const c of state.campaigns){c.reservedUsd=activeReservations(c);recomputeCampaign(state,c);if(!state.agents.some(a=>a.campaign===c.id))state.agents.push(...fleetFor(c));}
 return state;
}

export function createResearchCampaign(raw,{id=`campaign-${crypto.randomUUID().slice(0,8)}`,now=Date.now()}={}){
 const contract=normalizeGoalContract(raw);const errors=validateGoalContract(contract);if(errors.length)throw new Error(errors.map(x=>x.message).join(' '));const goal=contract.objectives[0];const base={id,...contract,optimization:contract,icon:goal.metric==='defect_detection'?'verify':'context',status:'ready',metric:goal.label,baseline:isMeasuredCampaign(raw)?null:78.4,best:isMeasuredCampaign(raw)?null:78.4,delta:'No trials yet',iterations:0,maxTrials:contract.stop.maxIterations,spent:0,budget:contract.stop.budgetUsd,owner:'GM',dataset:'Agent tasks · v12',cases:240,holdoutCases:120,phase:0,review:false,...evaluationContractFor({id:'context'}),...pinnedFields(raw),contractId:raw.contractId||`demo-${id}-contract-v1`,createdAt:now,contractVersion:1};
 return upgradeResearchState({campaigns:[base],trials:[],events:[],agents:[]},now).campaigns[0];
}
export function addResearchCampaign(state,campaign,now=Date.now()){const next=clone(state),added=clone(campaign);next.campaigns.push(added);next.agents||=[];next.agents.push(...fleetFor(added));appendEvent(next,added,'campaign.created','Campaign created',added.description,null,now);return next;}
function appendEvent(state,campaign,type,text,detail,trial,now){campaign.sequence=(campaign.sequence||0)+1;const e={id:`${campaign.id}:event:${campaign.sequence}`,eventId:`${campaign.id}:${campaign.sequence}`,sequence:campaign.sequence,campaign:campaign.id,trial:trial?.id||null,type,text,detail,time:'Just now',at:now,actor:trial?.agentId||'Campaign coordinator',objectId:trial?`trial:${trial.id}`:`campaign:${campaign.id}`,mode:measurementMode(campaign)};state.events=[e,...(state.events||[])].slice(0,80);state.eventLog=[...(state.eventLog||[]),e].slice(-400);campaign.lastEventAt=now;return e;}
function sortedTrials(state,c){return state.trials.filter(t=>t.campaign===c.id&&isCompletedTrial(t)&&t.eligible===true&&t.decision!=='rejected'&&!t.selectionPending);}
function orderedObjectives(c){return c.objectives?.length?orderGoalObjectives(c.objectives):[primaryObjective(c)];}
function rankingObjectives(c){return c.selectionStrategy==='lexicographic'?orderedObjectives(c):[primaryObjective(c)];}
const measured=(trial,goals)=>goals.every(goal=>Number.isFinite(metricValue(trial,goal.metric)));
const equalObjectives=(a,b,goals)=>measured(a,goals)&&measured(b,goals)&&goals.every(goal=>metricValue(a,goal.metric)===metricValue(b,goal.metric));
export function dominates(a,b,objectives){let strict=false;for(const goal of objectives){const av=metricValue(a,goal.metric),bv=metricValue(b,goal.metric);if(!Number.isFinite(av)||!Number.isFinite(bv))return false;const delta=goal.direction==='minimize'?bv-av:av-bv;if(delta<0)return false;if(delta>0)strict=true;}return strict;}
function compare(a,b,goals){if(!measured(a,goals)||!measured(b,goals))return null;for(const goal of goals){const av=metricValue(a,goal.metric),bv=metricValue(b,goal.metric);const d=goal.direction==='minimize'?bv-av:av-bv;if(d!==0)return d;}return 0;}
export function bestCandidate(c,candidates){
 candidates=candidates.filter(t=>isCompletedTrial(t)&&t.eligible===true&&t.decision!=='rejected'&&!t.selectionPending&&(!c.id||!t.campaign||t.campaign===c.id));
 const goals=rankingObjectives(c),baseline={metrics:c.baselineMetrics};
 if(c.selectionStrategy==='pareto'){
   const complete=candidates.filter(t=>measured(t,c.objectives));
   const frontier=complete.filter(t=>!dominates(baseline,t,c.objectives)&&!complete.some(other=>other.id!==t.id&&dominates(other,t,c.objectives)));
   return frontier.sort((a,b)=>compare(b,a,goals)).find(t=>compare(t,baseline,goals)>=0&&!equalObjectives(t,baseline,c.objectives))||null;
 }
 const ranked=candidates.filter(t=>measured(t,goals)).sort((a,b)=>compare(b,a,goals));
 return ranked.find(t=>compare(t,baseline,goals)>0)||null;
}

const searchBaseline=c=>({id:'baseline',seq:0,phase:'completed',eligible:true,metrics:c.baselineMetrics,candidate:c.baselineArtifact});
function searchParentOrder(c,a,b){
 if(c.selectionStrategy==='pareto'){if(dominates(a,b,c.objectives))return-1;if(dominates(b,a,c.objectives))return 1;}
 return -(compare(a,b,c.selectionStrategy==='pareto'?orderedObjectives(c):rankingObjectives(c))||0)||(a.seq||0)-(b.seq||0)||a.id.localeCompare(b.id);
}
function searchParentConfiguration(c,state,parentId){return state.trials.find(t=>t.campaign===c.id&&t.id===parentId)?.candidate?.configuration||c.baselineArtifact?.configuration||{topK:1,titleWeight:0,removeStopWords:false,expandSynonyms:false,minScore:0,lengthPenalty:0};}
function remainingSearchSlots(state,c,amount){
 const count=state.trials.filter(t=>t.campaign===c.id).length;
 const trials=c.stop.maxIterations==null?Infinity:Math.max(0,c.stop.maxIterations-count);
 const budget=amount===0?Infinity:Math.max(0,Math.floor((c.stop.budgetUsd-c.spent-activeReservations(c)+EPSILON)/amount));
 return Math.min(trials,budget);
}
/** Reconstructible from durable admissions; no process-local optimizer state. */
function planSearchStep(state,c,agent,seq,defaultParent,amount,maxStoredTrials=Infinity){
 const policy=normalizeSearchPolicy(c.search);if(!policy)return{parent:defaultParent,step:null};
 const scope=c.swarm.mode==='islands'?agent.islandId:'shared';
 const history=state.trials.filter(t=>t.campaign===c.id&&t.search?.method===policy.method&&t.search.scope===scope).sort((a,b)=>a.seq-b.seq);
 let parent=defaultParent;
 const step={schema:SEARCH_STEP_SCHEMA,method:policy.method,sequence:seq,seed:policy.seed,parentTrialId:parent,scope,operator:{kind:'neighbor',index:searchSeedIndex(policy.seed,seq,1000000)}};
 if(['best-of-n','coordinate'].includes(policy.method)){
   const last=history.at(-1),members=last?history.filter(t=>t.search.cohortId===last.search.cohortId):[];
   const open=members.length&&members.length<last.search.cohortSize&&!members[0].searchResolution;
   if(members.some(isActiveTrial)&&!open)return{reason:'Search cohort is still running'};
   if(open){
     parent=last.search.parentTrialId;Object.assign(step,{parentTrialId:parent,cohortId:last.search.cohortId,cohortIndex:members.length,cohortSize:last.search.cohortSize});
     if(policy.method==='coordinate')step.coordinate=last.search.coordinate;
   }else{
     const cohortNumber=new Set(history.map(t=>t.search.cohortId)).size;
     const coordinate=SEARCH_COORDINATES[cohortNumber%SEARCH_COORDINATES.length];
     const requested=policy.method==='coordinate'?coordinateAlternatives(searchParentConfiguration(c,state,parent),coordinate).length:policy.batchSize;
     Object.assign(step,{cohortId:`${c.id}:cohort:${seq}`,cohortIndex:0,cohortSize:Math.max(1,Math.min(requested,remainingSearchSlots(state,c,amount),maxStoredTrials-state.trials.filter(t=>t.campaign===c.id).length))});
     if(policy.method==='coordinate')step.coordinate=coordinate;
   }
   const configuration=searchParentConfiguration(c,state,parent);
   if(policy.method==='coordinate')step.operator={kind:'coordinate',key:step.coordinate,value:coordinateAlternatives(configuration,step.coordinate)[step.cohortIndex]};
   else step.operator={kind:'neighbor',index:searchSeedIndex(policy.seed,Number(step.cohortId.split(':').at(-1)),searchNeighbors(configuration).length)+step.cohortIndex};
 }else if(policy.method==='random-search'){
   parent='baseline';step.parentTrialId=parent;step.operator={kind:'sample'};
 }else if(policy.method==='random-restart'){
   const laneHistory=history.filter(t=>t.agentId===agent.id),last=laneHistory.at(-1);
   const trajectory=last?laneHistory.filter(t=>t.search.trajectoryId===last.search.trajectoryId):[];
   let local=searchBaseline(c),stale=0;
   for(const record of trajectory){
     if(!TERMINAL_PHASES.includes(record.phase))continue;
     const canParent=record.phase==='completed'&&record.eligible===true&&record.decision!=='rejected'&&measured(record,c.selectionStrategy==='pareto'?c.objectives:rankingObjectives(c));
     if(canParent&&(record.search.restarted||searchParentOrder(c,record,local)<0)){local=record;stale=0;}else stale++;
   }
   const restart=!!last&&stale>=policy.restartAfter;
   parent=restart?'baseline':local.id;
   Object.assign(step,{parentTrialId:parent,trajectoryId:restart||!last?`${agent.id}:trajectory:${seq}`:last.search.trajectoryId,trajectoryStep:restart?0:trajectory.length,restarted:restart});
   if(restart)step.operator={kind:'sample'};
 }else if(policy.method==='beam'){
   const candidates=[searchBaseline(c),...sortedTrials(state,c).filter(t=>scope==='shared'||t.islandId===scope)].filter(t=>measured(t,c.selectionStrategy==='pareto'?c.objectives:rankingObjectives(c))).sort((a,b)=>searchParentOrder(c,a,b));
   const seen=new Set(),pool=[];
   for(const candidate of candidates){const config=candidate.candidate?.configuration,key=config?JSON.stringify(Object.keys(config).sort().map(k=>[k,config[k]])):candidate.id;if(seen.has(key))continue;seen.add(key);pool.push(candidate);if(pool.length>=policy.beamWidth)break;}
   if(!pool.length)pool.push(searchBaseline(c));
   const rank=history.length%pool.length;parent=pool[rank].id;
   Object.assign(step,{parentTrialId:parent,beamParentRank:rank,beamParents:pool.map(t=>t.id)});
 }
 return{parent,step};
}

/** A frozen cohort has one selection boundary, regardless of completion order. */
function resolveSearchCohorts(state,c,now,{force=false,boundaryReason=null}={}){
 if(!['best-of-n','coordinate'].includes(c.search?.method))return false;
 const records=state.trials.filter(t=>t.campaign===c.id&&t.search?.cohortId),ids=[...new Set(records.filter(t=>t.selectionPending).map(t=>t.search.cohortId))];
 let changed=false;
 for(const id of ids){
   const members=records.filter(t=>t.search.cohortId===id).sort((a,b)=>a.seq-b.seq),active=members.some(isActiveTrial);
   const amount=isMeasuredCampaign(c)?(c.runner?.kind==='benchmark'?0:Number(c.runner?.reservationUsd)):.78;
   const noCapacity=!state.trials.some(t=>t.campaign===c.id&&isActiveTrial(t))&&remainingSearchSlots(state,c,amount)<1;
   const deadline=c.stop.maxMinutes!=null&&Number.isFinite(c.execution?.startedAt)&&now-c.execution.startedAt>=c.stop.maxMinutes*60000;
   if(active||(!force&&!deadline&&!noCapacity&&members.length<members[0].search.cohortSize))continue;
   const prior=sortedTrials(state,c).filter(t=>!members.some(row=>row.id===t.id)),baseline=searchBaseline(c),incumbent=bestCandidate(c,prior)||baseline;
   const eligible=members.filter(t=>isCompletedTrial(t)&&t.eligible===true&&t.decision!=='rejected'&&measured(t,c.selectionStrategy==='pareto'?c.objectives:rankingObjectives(c)));
   const winners=c.selectionStrategy==='pareto'?eligible.filter(t=>![baseline,...prior,...eligible.filter(row=>row.id!==t.id&&(row.seq<t.seq||!equalObjectives(row,t,c.objectives)))].some(other=>dominates(other,t,c.objectives)||equalObjectives(other,t,c.objectives))):[...eligible].sort((a,b)=>searchParentOrder(c,a,b)).filter((t,index)=>index===0&&compare(t,incumbent,rankingObjectives(c))>0);
   for(const t of members){
     t.selectionPending=false;const kept=winners.some(w=>w.id===t.id);
     t.decision=t.phase==='failed'?'failed':kept?'kept':'discarded';
     t.searchResolution={cohortId:id,admitted:members.length,requested:t.search.cohortSize,truncated:members.length<t.search.cohortSize,winnerIds:winners.map(w=>w.id),resolvedAt:now,...(boundaryReason?{boundaryReason}:{})};
     const winner=winners[0],reference=winner&&winner.id!==t.id?winner:incumbent;
     t.selectionDecision={...explainObjectiveComparison(c,t,reference),decision:t.decision,cohortId:id};
     t.selectionDecision.reason=`Group of ${members.length} ${c.search.method==='coordinate'?'coordinate alternatives':'alternatives'} completed. ${t.selectionDecision.reason}`;
     appendEvent(state,c,`trial.${t.decision}`,`Candidate #${t.seq} ${t.decision}`,t.selectionDecision.reason,t,now);
   }
   c.noImprovementTrials=winners.length?0:(c.noImprovementTrials||0)+members.length;changed=true;
 }
 return changed;
}

/** Finalize admitted evidence when a trusted coordinator reaches a real stop. */
export function finalizeSearchBoundary(input,campaignId,now=Date.now(),reason=null){
 if(typeof reason!=='string'||!reason.trim()||input.trials.some(t=>t.campaign===campaignId&&isActiveTrial(t))||!input.trials.some(t=>t.campaign===campaignId&&t.selectionPending))return input;
 const state=clone(input),campaign=state.campaigns.find(c=>c.id===campaignId);if(!campaign)return input;
 if(!resolveSearchCohorts(state,campaign,now,{force:true,boundaryReason:reason}))return input;
 recomputeCampaign(state,campaign);return state;
}

/** Explain the recorded objective vector without inventing weights or tolerances. */
export function explainObjectiveComparison(c,candidate,reference={id:'baseline',metrics:c.baselineMetrics}){
 const strategy=c.selectionStrategy||'single',all=orderedObjectives(c),goals=strategy==='single'?[all[0]]:all;
 const comparisons=all.map((goal,index)=>{
   const candidateValue=metricValue(candidate,goal.metric),referenceValue=metricValue(reference,goal.metric);
   const delta=Number.isFinite(candidateValue)&&Number.isFinite(referenceValue)?(goal.direction==='minimize'?referenceValue-candidateValue:candidateValue-referenceValue):null;
   return{rank:index+1,priority:['primary','secondary','tertiary','quaternary'][index]||`priority-${index+1}`,label:goal.label,metric:goal.metric,direction:goal.direction,candidateValue:Number.isFinite(candidateValue)?candidateValue:null,referenceValue:Number.isFinite(referenceValue)?referenceValue:null,outcome:delta===null?'missing':delta>0?'better':delta<0?'worse':'equal',usedForSelection:strategy!=='single'||index===0};
 });
 const result={strategy,outcome:'equal',decisiveRank:null,metric:null,label:null,candidateValue:null,referenceValue:null,referenceId:reference?.id||'baseline',reason:'All selection objectives tie; the incumbent is retained.',comparisons};
 if(candidate?.phase&&!isCompletedTrial(candidate))return{...result,outcome:isActiveTrial(candidate)?'missing':'blocked',reason:isActiveTrial(candidate)?'Candidate evaluation is still pending.':'The trial did not complete successfully.'};
 if(candidate?.eligible===false)return{...result,outcome:'blocked',reason:'The candidate is ineligible; required constraints must pass before objective ranking.'};
 const considered=comparisons.filter(row=>row.usedForSelection),missing=considered.filter(row=>row.outcome==='missing');
 if(missing.length)return{...result,outcome:'missing',reason:`Unmeasured selection ${missing.length===1?'goal':'goals'}: ${missing.map(row=>`${goalPriorityLabel(row.rank-1).toLowerCase()} (${row.metric})`).join(', ')}. All selection objectives need measurements.`};
 if(strategy==='pareto'){
   const better=dominates(candidate,reference,goals),worse=dominates(reference,candidate,goals),equal=equalObjectives(candidate,reference,goals);
   return{...result,outcome:better?'better':worse?'worse':equal?'equal':'tradeoff',reason:better?'The candidate Pareto-dominates the reference across the measured objectives.':worse?'The reference Pareto-dominates this candidate.':equal?'All objective values equal the reference; duplicate evidence does not improve the frontier.':'The candidates trade off measured objectives; neither dominates the other.'};
 }
 const decisive=considered.find(row=>row.outcome!=='equal');
 if(!decisive)return result;
 const ties=decisive.rank>1?` after ${decisive.rank-1} higher-priority ${decisive.rank===2?'goal tied':'goals tied'}`:'';
 return{...result,outcome:decisive.outcome,decisiveRank:decisive.rank,metric:decisive.metric,label:decisive.label,candidateValue:decisive.candidateValue,referenceValue:decisive.referenceValue,reason:`${goalPriorityLabel(decisive.rank-1)} goal “${decisive.label}” ${decisive.outcome==='better'?'improved':'regressed'}${ties}.${decisive.outcome==='worse'?' Lower-priority gains cannot override it.':''}`};
}
function recomputeCampaign(state,c){
 const valid=sortedTrials(state,c),goal=primaryObjective(c),baseline={id:'baseline',metrics:c.baselineMetrics};
 const best=bestCandidate(c,valid);
 c.bestPrimary=best?metricValue(best,goal.metric):baselineValue(c);c.bestTrialId=best?.id||null;c.bestMetrics=best?{...best.metrics}:{...c.baselineMetrics};
 c.best=c.bestPrimary;
 const complete=valid.filter(t=>measured(t,c.objectives));
 c.frontier=complete.filter(a=>!dominates(baseline,a,c.objectives)&&!complete.some(b=>b.id!==a.id&&dominates(b,a,c.objectives))).map(t=>t.id);
 c.delta=improvementLabel(c,c.bestPrimary);c.iterations=state.trials.filter(t=>t.campaign===c.id&&TERMINAL_PHASES.includes(t.phase)).length;c.inFlight=state.trials.filter(t=>t.campaign===c.id&&isActiveTrial(t)).length;return c;
}
export function activeReservations(campaign){return round(Object.values(campaign.reservations||{}).reduce((sum,r)=>sum+(['reserved','unsettled'].includes(r.status)?(Number.isFinite(r.amount)&&r.amount>=0?r.amount:Infinity):0),0));}
export function stopReason(state,campaign,now=Date.now()){
 const c=campaign, stop=c.stop||{};if(c.accountingAlert)return'Runner usage exceeded the authorized reservation';const active=state.trials.filter(t=>t.campaign===c.id&&isActiveTrial(t)).length;const finished=state.trials.filter(t=>t.campaign===c.id&&TERMINAL_PHASES.includes(t.phase)).length;
 if(stop.maxIterations!=null&&finished+active>=stop.maxIterations)return'Iteration limit reached';
 if(!Number.isFinite(c.spent)||c.spent<0||!Number.isFinite(stop.budgetUsd)||stop.budgetUsd<=0||!Number.isFinite(activeReservations(c)))return'Invalid budget accounting';
 if(round(c.spent+activeReservations(c))>=stop.budgetUsd)return'Campaign budget exhausted';
 if(stop.maxMinutes!=null&&Number.isFinite(c.execution?.startedAt)&&now-c.execution.startedAt>=stop.maxMinutes*60000)return'Elapsed-time limit reached';
 if(stop.plateauTrials!=null&&c.noImprovementTrials>=stop.plateauTrials)return'Plateau patience reached';
 const goal=primaryObjective(c);if(stop.stopOnTarget&&goal.target!=null&&c.bestTrialId&&(goal.direction==='minimize'?c.bestPrimary<=goal.target:c.bestPrimary>=goal.target))return'Primary target reached';
 return null;
}
export function setCampaignExecution(input,id,action,now=Date.now()){
 const state=clone(input),c=state.campaigns.find(x=>x.id===id);if(!c)throw new Error('Campaign not found');
 if(action==='start'){if(c.execution.enabled)return input;const reason=stopReason(state,c,now);if(reason){if(!state.trials.some(t=>t.campaign===id&&isActiveTrial(t))){resolveSearchCohorts(state,c,now,{force:true,boundaryReason:reason});recomputeCampaign(state,c);}c.execution.enabled=false;c.execution.stopReason=reason;c.status=state.trials.some(t=>t.campaign===id&&isActiveTrial(t))?'paused':'completed';appendEvent(state,c,'campaign.limited','Search stopped',reason,null,now);return state;}c.execution.enabled=true;c.execution.startedAt ??= now;c.execution.pausedAt=null;c.execution.stopReason=null;c.status='running';appendEvent(state,c,'campaign.started','Hill climb started',`${c.swarm.agents} ${c.swarm.agents===1?'agent':'agents'} · ${c.swarm.maxInFlight} concurrent trials`,null,now);}
 else if(action==='pause'){if(!c.execution.enabled&&c.status==='paused')return input;c.execution.enabled=false;c.execution.pausedAt=now;c.status='paused';appendEvent(state,c,'campaign.paused','New admissions paused','In-flight trials can finish; evidence is retained',null,now);}
 else if(action==='stop'){
   if(c.execution.stopReason==='Stopped manually'&&!state.trials.some(t=>t.campaign===id&&isActiveTrial(t)))return input;
   c.execution.enabled=false;c.execution.epoch=(c.execution.epoch||1)+1;c.execution.stopReason='Stopped manually';c.status='completed';
   for(const t of state.trials.filter(t=>t.campaign===id&&isActiveTrial(t))){
     const reservation=c.reservations[t.id],knownCost=Number.isFinite(t.cost)&&t.cost>=0?Math.min(t.cost,reservation?.amount??0):0;
     t.phase='cancelled';t.status='cancelled';t.decision='discarded';t.finishedAt=now;t.percent=100;t.eligible=false;t.cost=knownCost;
     if(t.search?.cohortId)t.selectionPending=true;
     if(has(t.metrics,'cost_usd'))t.metrics.cost_usd=knownCost;
     c.spent=round(c.spent+knownCost,4);
     const unsettled=isMeasuredCampaign(c)&&c.runner?.kind!=='benchmark';
     if(reservation){reservation.status=unsettled?'unsettled':'released';reservation.actualCost=knownCost;if(unsettled)reservation.amount=Math.max(0,reservation.amount-knownCost);}
     if(isMeasuredCampaign(c)){t.usageSettlement={...(t.usageSettlement||{}),status:unsettled?'unknown':'reconciled',chargedUsd:knownCost,final:!unsettled,reservedUsd:unsettled?reservation?.amount||0:0,scope:'external-runner-charges',platformCompute:'unpriced'};if(unsettled&&has(t.metrics,'cost_usd'))delete t.metrics.cost_usd;}
     put(c.settled,t.id,true);
   }
   c.reservedUsd=activeReservations(c);state.agents=(state.agents||[]).map(a=>a.campaign===id?{...a,status:'idle',trialId:null,leaseEpoch:c.execution.epoch}:a);resolveSearchCohorts(state,c,now,{force:true,boundaryReason:'Stopped manually'});recomputeCampaign(state,c);appendEvent(state,c,'campaign.stopped','Hill climb stopped',isMeasuredCampaign(c)?'Active leases fenced; unresolved runner charges remain reserved':'Reservations released and active lease epoch fenced',null,now);
 }else throw new Error('Unknown campaign command');
 return state;
}

export function admitTrial(input,campaignId,{now=Date.now(),requestId=crypto.randomUUID(),forceStep=false,maxStoredTrials=Infinity}={}){
 const existing=input.campaigns.find(x=>x.id===campaignId);if(!existing)return{state:input,trial:null,reason:'Campaign not found'};
 const stopped=reason=>({state:finalizeSearchBoundary(input,campaignId,now,reason),trial:null,reason});
 if(typeof requestId!=='string'||!requestId.trim()||requestId.length>256)return{state:input,trial:null,reason:'A valid admission request ID is required'};
 if(has(existing.requestIds,requestId)){const trial=input.trials.find(t=>t.campaign===campaignId&&t.id===existing.requestIds[requestId])||null;return{state:input,trial,reason:trial?null:'Admission record is missing its trial'};}
 if(maxStoredTrials!==Infinity&&(!Number.isSafeInteger(maxStoredTrials)||maxStoredTrials<1))return{state:input,trial:null,reason:'Invalid stored trial capacity'};
 if(input.trials.filter(t=>t.campaign===campaignId).length>=maxStoredTrials)return stopped('Stored trial capacity reached');
 if(!existing.execution?.enabled&&!forceStep)return{state:input,trial:null,reason:'Campaign admissions are paused'};
 const reason=stopReason(input,existing,now);if(reason)return stopped(reason);
 const active=input.trials.filter(t=>t.campaign===campaignId&&isActiveTrial(t));if(active.length>=existing.swarm.maxInFlight)return{state:input,trial:null,reason:'Concurrency limit reached'};
 const amount=isMeasuredCampaign(existing)?(existing.runner?.kind==='benchmark'?0:Number(existing.runner?.reservationUsd)):.78;if(!Number.isFinite(amount)||amount<0||(existing.runner?.kind==='service'&&amount<=0))return{state:input,trial:null,reason:'A bounded runner reservation is required'};if(round(existing.spent+activeReservations(existing)+amount)>existing.stop.budgetUsd)return stopped('Remaining budget is below the trial reservation');
 const state=clone(input),c=state.campaigns.find(x=>x.id===campaignId);state.agents||=[];if(!state.agents.some(a=>a.campaign===campaignId))state.agents.push(...fleetFor(c));const agent=state.agents.find(a=>a.campaign===campaignId&&!active.some(t=>t.agentId===a.id));if(!agent)return{state:input,trial:null,reason:'All agents are occupied'};
 const seq=Math.max(0,...state.trials.filter(t=>t.campaign===campaignId&&Number.isFinite(t.seq)).map(t=>t.seq))+1,id=`${campaignId}-try-${String(seq).padStart(4,'0')}`;
 const islandCandidates=sortedTrials(state,c).filter(t=>c.swarm.mode!=='islands'||t.islandId===agent.islandId);
 const frontier=islandCandidates.filter(t=>c.frontier.includes(t.id));
 const migrationInterval=Number(c.runner?.migrationInterval??5),laneCompleted=state.trials.filter(t=>t.campaign===c.id&&t.islandId===agent.islandId&&isCompletedTrial(t)).length;
 const migrate=isMeasuredCampaign(c)&&c.swarm.mode==='islands'&&Number.isSafeInteger(migrationInterval)&&migrationInterval>0&&laneCompleted>0&&laneCompleted%migrationInterval===0;
 const migrationParent=migrate?bestCandidate(c,sortedTrials(state,c).filter(t=>t.islandId!==agent.islandId)):null;
 const defaultParent=migrationParent?.id||(c.selectionStrategy==='pareto'?frontier[(seq-1)%Math.max(1,frontier.length)]:bestCandidate(c,islandCandidates))?.id||(c.swarm.mode==='islands'?'baseline':c.bestTrialId)||'baseline';
 const planned=planSearchStep(state,c,agent,seq,defaultParent,amount,maxStoredTrials);if(planned.reason)return{state:input,trial:null,reason:planned.reason};const parent=planned.parent;
 const labels=['Preserve constraints with less context','Refine the ranking policy','Test a simpler routing rule','Explore a diverse candidate','Tighten tool selection','Retain dependency boundaries'];
 const trial={id,seq,label:labels[(seq-1)%labels.length],score:null,metrics:{},decision:'running',eligible:false,campaign:campaignId,cost:null,latency:null,tokens:null,revision:`${isMeasuredCampaign(c)?'candidate':'demo'}-${seedHash(id).toString(16)}`,parent,holdout:'pending',critical:null,regressions:null,created:'Just now',rationale:`${agent.name} explores ${primaryObjective(c).label.toLowerCase()} under the pinned contract.`,changes:['A controlled change to the allowed optimization surface.','Evaluation definitions and access boundaries stay pinned.'],phase:'proposing',status:'proposing',percent:5,startedAt:now,finishedAt:null,agentId:agent.id,islandId:agent.islandId,leaseEpoch:c.execution.epoch||1,leaseExpiresAt:now+90000,reservedCost:amount,requestId,mode:measurementMode(c),doId:`trial:${id}`};
 if(planned.step)trial.search=planned.step;
 if(isMeasuredCampaign(c)){trial.parentCandidate=clone(state.trials.find(t=>t.id===parent)?.candidate||c.baselineArtifact||null);trial.runnerKind=c.runner.kind;trial.usageSettlement={status:'reserved',chargedUsd:null,reservedUsd:amount,scope:'external-runner-charges',platformCompute:'unpriced'};trial.changedPaths=['retrieval.config.json'];if(migrationParent&&parent===migrationParent.id)trial.migration={policy:'best-eligible',sourceIsland:migrationParent.islandId,targetIsland:agent.islandId,parentTrialId:migrationParent.id,afterCompleted:laneCompleted};}
 c.requestIds||={};c.reservations||={};put(c.requestIds,requestId,id);put(c.reservations,id,{amount,status:'reserved',epoch:trial.leaseEpoch});c.reservedUsd=activeReservations(c);c.inFlight=active.length+1;c.phase=0;c.execution.startedAt ??= now;c.execution.stopReason=null;c.status=c.execution.enabled?'running':'paused';agent.status='proposing';agent.trialId=id;agent.leaseEpoch=trial.leaseEpoch;agent.heartbeat=now;state.trials.push(trial);appendEvent(state,c,'trial.admitted',`Trial #${seq} admitted`,`${agent.name} · $${amount.toFixed(2)} reserved · ${agent.islandId}`,trial,now);
 return{state,trial,reason:null};
}

export function evaluateConstraints(trial,campaign){
 const metric={...trial.metrics};
 if(!has(metric,'critical_regressions')&&Number.isFinite(trial.critical))metric.critical_regressions=trial.critical;
 const quality=metricValue(trial,'task_quality'),baseline=campaign.baselineMetrics?.task_quality??campaign.baseline;
 if(!has(metric,'quality_drop_pp')&&Number.isFinite(quality)&&Number.isFinite(baseline))metric.quality_drop_pp=Math.max(0,baseline-quality);
 if(Array.isArray(trial.changedPaths))metric.mutation_scope=trial.changedPaths;
 const evidence=Array.isArray(trial.constraintResults)?trial.constraintResults:Array.isArray(trial.gates)?trial.gates:[];
 return(campaign.constraints||[]).map(rule=>{
   const explicit=evidence.find(row=>row.id===rule.id);
   let observed=metric[rule.metric]??explicit?.observed??explicit?.value,result='unknown';
   if(rule.operator==='within'&&rule.metric==='mutation_scope'&&Array.isArray(observed)&&observed.every(path=>typeof path==='string')){
     const patterns=String(rule.value).split(',').map(x=>x.trim()).filter(Boolean);
     const matches=(path,pattern)=>{const escaped=pattern.replace(/[.+?^${}()|[\]\\]/g,'\\$&').replace(/\*\*/g,'\u0000').replace(/\*/g,'[^/]*').replace(/\u0000/g,'.*');return new RegExp(`^${escaped}$`).test(path);};
     const safePath=path=>path.length>0&&!path.startsWith('/')&&!path.includes('\\')&&!path.split('/').some(part=>part==='..'||part==='.');
     result=patterns.length&&observed.every(path=>safePath(path)&&patterns.some(pattern=>matches(path,pattern)))?'passed':'failed';
   }else if(observed!=null&&!(typeof observed==='number'&&!Number.isFinite(observed))){
     const expected=rule.value,numeric=Number.isFinite(observed)&&Number.isFinite(expected);
     const comparisons={'<=':()=>numeric?observed<=expected:null,'>=':()=>numeric?observed>=expected:null,'<':()=>numeric?observed<expected:null,'>':()=>numeric?observed>expected:null,'=':()=>observed===expected,'==':()=>observed===expected,'===':()=>observed===expected,'!=':()=>observed!==expected};
     const passed=comparisons[rule.operator]?.();if(typeof passed==='boolean')result=passed?'passed':'failed';
   }else if(observed==null&&explicit){
     const status=explicit.result||explicit.status;
     if(typeof explicit.passed==='boolean')result=explicit.passed?'passed':'failed';
     else if(['passed','met','satisfied'].includes(status))result='passed';
     else if(['failed','violated'].includes(status))result='failed';
   }
   return{...rule,observed:observed??null,result,status:result,value:observed??null,passed:result==='unknown'?null:result==='passed'};
 });
}
function generatedResult(t,c){
 const seed=seedHash(t.id),goal=primaryObjective(c),base=c.baselineMetrics;const exploration=t.seq%5===0;const gain=exploration?-.03:.015+unitRandom(seed,1)*.035;
 const metrics={...base,task_quality:round(Math.min(99.8,base.task_quality+(unitRandom(seed,2)-.35)*1.4),1),input_tokens:Math.round(base.input_tokens*(.68+unitRandom(seed,3)*.22)),cost_usd:round(.48+unitRandom(seed,4)*.26,3),p95_latency_ms:Math.round(base.p95_latency_ms*(.65+unitRandom(seed,5)*.25)),tool_calls:Math.max(3,Math.round(base.tool_calls*(.55+unitRandom(seed,6)*.3)))};
 // Apply every requested objective after incidental metrics so a secondary
 // objective is not silently overwritten by a generic synthetic value.
 for(const g of orderedObjectives(c)){
   const start=g===goal&&Number.isFinite(c.bestPrimary)?c.bestPrimary:c.bestMetrics?.[g.metric]??base[g.metric]??1;
   const magnitude=Math.max(Math.abs(start)*Math.abs(gain),g.unit==='points'?.2:.0001);
   metrics[g.metric]=round(g.direction==='minimize'?Math.max(.00001,start-(gain>=0?magnitude:-magnitude)):start+(gain>=0?magnitude:-magnitude));
   if(['task_quality','defect_detection','handoff_quality'].includes(g.metric))metrics[g.metric]=Math.min(99.8,metrics[g.metric]);
 }
 metrics.input_tokens=Math.round(metrics.input_tokens);metrics.tool_calls=Math.max(1,Math.round(metrics.tool_calls));metrics.cost_usd=Math.min(t.reservedCost??.78,round(metrics.cost_usd,4));
 const critical=t.seq%11===0?1:0,score=round(metrics.task_quality,1);const baseline=base[goal.metric]??1,candidate=metrics[goal.metric];const caseScores=Array.from({length:48},(_,i)=>{const centered=(i-23.5)/47;const b=Math.max(.000001,baseline*(1+centered*.20));const d=(candidate-baseline)+Math.max(Math.abs(candidate-baseline),Math.abs(baseline)*.012)*(unitRandom(seed,i+20)-.5);return{id:`SIM-${String(i+1).padStart(3,'0')}`,baseline:round(b),candidate:round(Math.max(.000001,b+d)),category:['Retrieval','Reasoning','Tool use','Boundaries'][i%4]};});
 metrics.permissions_preserved=critical===0;metrics.harness_immutable=true;
 const result={...t,metrics,score,cost:metrics.cost_usd,tokens:metrics.input_tokens,latency:metrics.p95_latency_ms/1000,critical,regressions:critical?4:t.seq%3,changedPaths:['src/prompts/retrieval.ts'],caseScores,caseScoreMetric:goal.metric,caseScoreScale:1,replicates:Array.from({length:3},(_,i)=>round(candidate*(1+(i-1)*.008))),baselineReplicates:Array.from({length:3},(_,i)=>round(baseline*(1+(i-1)*.008))),phase:'completed',status:'completed',percent:100,holdout:critical?'blocked':'pending'};
 result.gates=evaluateConstraints(result,c);result.constraintResults=result.gates;result.eligible=!result.gates.some(g=>g.severity==='hard'&&g.result!=='passed');result.rationale=result.eligible?'The trial passed its hard constraints. Compare its objective metrics and development evidence.':`Ineligible: ${result.gates.filter(g=>g.severity==='hard'&&g.result!=='passed').map(g=>`${g.label} (${g.result})`).join('; ')}.`;return result;
}
export function advanceTrialRecord(trial,campaign,now=Date.now()){
 if(isMeasuredCampaign(campaign))return trial;
 if(TERMINAL_PHASES.includes(trial.phase)||!campaign)return trial;const elapsed=Math.max(0,now-trial.startedAt);
 if(elapsed>=TRIAL_DURATION_MS)return{...generatedResult(trial,campaign),finishedAt:now,heartbeat:now};
 const phase=elapsed<3000?'proposing':elapsed<9000?'running':'scoring';return{...trial,phase,status:phase,eligible:false,percent:Math.min(94,Math.max(5,Math.floor(elapsed/TRIAL_DURATION_MS*100))),heartbeat:now};
}
export function settleTrial(input,incoming,now=Date.now()){
 if(!incoming||typeof incoming!=='object')return input;
 const original=input.campaigns.find(c=>c.id===incoming.campaign),old=input.trials.find(t=>t.id===incoming.id&&t.campaign===incoming.campaign);if(!original||!old)return input;
 const reservation=original.reservations?.[old.id];
 if(incoming.leaseEpoch!==old.leaseEpoch||incoming.leaseEpoch!==(original.execution.epoch||1)||has(original.settled,old.id))return input;
 if(!reservation||reservation.status!=='reserved'||reservation.epoch!==incoming.leaseEpoch||TERMINAL_PHASES.includes(old.phase))return input;
 if(!has(PHASE_ORDER,incoming.phase)||PHASE_ORDER[incoming.phase]<PHASE_ORDER[old.phase])return input;
 if(!Number.isFinite(incoming.percent)||incoming.percent<0||incoming.percent>100||(!TERMINAL_PHASES.includes(incoming.phase)&&incoming.percent<old.percent))return input;
 if(Number.isFinite(incoming.heartbeat)&&Number.isFinite(old.heartbeat)&&incoming.heartbeat<old.heartbeat)return input;
 const terminal=TERMINAL_PHASES.includes(incoming.phase);
 if(terminal&&(!Number.isFinite(incoming.cost)||incoming.cost<0||incoming.cost>reservation.amount+EPSILON))return input;
 if(terminal&&Number.isFinite(incoming.metrics?.cost_usd)&&Math.abs(incoming.metrics.cost_usd-incoming.cost)>EPSILON)return input;
 if(!terminal&&incoming.cost!=null&&(!Number.isFinite(incoming.cost)||incoming.cost<0||incoming.cost>reservation.amount+EPSILON))return input;
 const state=clone(input),c=state.campaigns.find(x=>x.id===old.campaign),index=state.trials.findIndex(x=>x.id===old.id&&x.campaign===old.campaign);
 const t={...old,...clone(incoming)};
 // Progress/result callbacks can update evidence, not ownership or reservations.
 for(const key of ['id','campaign','seq','agentId','islandId','leaseEpoch','leaseExpiresAt','requestId','reservedCost','startedAt','doId','parent'])t[key]=old[key];
 for(const key of ['search','parentCandidate','selectionPending','searchResolution']){if(Object.hasOwn(old,key))t[key]=clone(old[key]);else delete t[key];}
 // Keep runner ordering in the runner's clock domain. Receipt timestamps must
 // not make a later source update appear stale after network/coordinator delay.
 t.status=t.phase;t.finishedAt=terminal?now:null;t.heartbeat=Number.isFinite(incoming.heartbeat)?incoming.heartbeat:now;t.receivedAt=now;
 state.trials[index]=t;const agent=(state.agents||[]).find(a=>a.id===t.agentId&&a.campaign===c.id);
 if(agent){agent.status=t.phase;agent.heartbeat=t.heartbeat;}
 if(t.phase!==old.phase)appendEvent(state,c,`trial.${t.phase}`,`Trial #${t.seq} ${t.phase}`,`${agent?.name||'Agent'} · ${t.islandId}`,t,now);
 if(terminal){
   t.percent=100;if(isMeasuredCampaign(c)&&!['reconciled','not-applicable'].includes(t.usageSettlement?.status))delete t.metrics.cost_usd;t.gates=evaluateConstraints(t,c);t.constraintResults=t.gates;
   t.eligible=t.phase==='completed'&&incoming.eligible!==false&&!t.gates.some(g=>g.severity==='hard'&&g.result!=='passed');
   const baselineTrial={id:'baseline',metrics:c.baselineMetrics};
   const priorEligible=sortedTrials(state,c).filter(x=>x.id!==t.id),incumbent=bestCandidate(c,priorEligible)||baselineTrial;
   const competitors=[baselineTrial,...priorEligible];
   const paretoBlocker=c.selectionStrategy==='pareto'?competitors.find(x=>dominates(x,t,c.objectives)||equalObjectives(x,t,c.objectives)):null;
   const keep=t.eligible&&(c.selectionStrategy==='pareto'
     ? measured(t,c.objectives)&&!paretoBlocker
     : compare(t,incumbent,rankingObjectives(c))>0);
   const cohort=!!t.search?.cohortId;
   t.decision=cohort?'pending':t.phase==='completed'?(keep?'kept':'discarded'):t.phase==='failed'?'failed':'discarded';
   if(cohort)t.selectionPending=true;
   t.selectionDecision={...explainObjectiveComparison(c,t,paretoBlocker||incumbent),decision:t.decision};
   if(cohort){t.selectionDecision.outcome='pending';t.selectionDecision.reason='Evaluation recorded; selection waits for the frozen-parent group to finish.';}
   else if(c.selectionStrategy==='pareto'&&keep)t.selectionDecision.reason=`Retained on the non-dominated frontier. ${t.selectionDecision.reason}`;
   const unresolved=isMeasuredCampaign(c)&&!['reconciled','not-applicable'].includes(t.usageSettlement?.status);
   c.reservations[t.id].status=unresolved?'unsettled':'settled';c.reservations[t.id].actualCost=t.cost;
   if(unresolved){c.reservations[t.id].amount=Math.max(0,c.reservations[t.id].amount-t.cost);t.usageSettlement={...(t.usageSettlement||{}),status:'unknown',chargedUsd:t.cost,final:false,reservedUsd:c.reservations[t.id].amount,scope:'external-runner-charges',platformCompute:'unpriced'};delete t.metrics.cost_usd;}
   c.spent=round(c.spent+t.cost,4);c.reservedUsd=activeReservations(c);c.settled||={};put(c.settled,t.id,true);
   if(!cohort)c.noImprovementTrials=keep?0:(c.noImprovementTrials||0)+1;
   resolveSearchCohorts(state,c,now);recomputeCampaign(state,c);c.phase=4;
   if(agent){agent.status='idle';agent.trialId=null;agent.completed=(agent.completed||0)+1;}
   if(!cohort||t.selectionPending)appendEvent(state,c,`trial.${t.decision}`,`Candidate #${t.seq} ${t.decision}`,t.selectionDecision.reason,t,now);
   const stop=c.execution.stopReason||stopReason(state,c,now);
   if(stop){const newlyStopped=c.execution.stopReason!==stop;c.execution.enabled=false;c.execution.stopReason=stop;c.status=c.inFlight?'paused':'completed';if(newlyStopped)appendEvent(state,c,'campaign.limited','Search stopped',stop,null,now);}
 }else{t.eligible=false;t.decision='running';delete t.selectionDecision;c.phase={proposing:0,running:1,scoring:2}[t.phase]??3;}
 return state;
}
export function tickResearchState(input,now=Date.now()){
 let state=input;for(const t of input.trials.filter(isActiveTrial)){const c=state.campaigns.find(c=>c.id===t.campaign);state=settleTrial(state,advanceTrialRecord(t,c,now),now);}
 for(const initial of state.campaigns.filter(c=>c.execution.enabled)){
   for(let n=0;n<initial.swarm.maxInFlight;n++){const admitted=admitTrial(state,initial.id,{now,requestId:`${initial.id}:tick:${now}:${n}`});state=admitted.state;if(!admitted.trial){if(admitted.reason!=='Concurrency limit reached'&&admitted.reason!=='All agents are occupied'){const c=state.campaigns.find(c=>c.id===initial.id);if(!state.trials.some(t=>t.campaign===c.id&&isActiveTrial(t))){state=clone(finalizeSearchBoundary(state,c.id,now,admitted.reason));const target=state.campaigns.find(c=>c.id===initial.id);target.execution.enabled=false;target.execution.stopReason=admitted.reason;target.status='completed';appendEvent(state,target,'campaign.limited','Search stopped',admitted.reason,null,now);}}break;}}
 }
 return state;
}

export function applyContractChange(input,id,raw,now=Date.now()){
 const c=input.campaigns.find(c=>c.id===id);if(!c)throw new Error('Campaign not found');
 const contract=normalizeGoalContract({...raw,systemLinks:raw.systemLinks===undefined?c.systemLinks:raw.systemLinks,search:raw.search===undefined?c.search:raw.search,repository:raw.repository===undefined?c.repository:raw.repository}),issues=validateGoalContract(contract);if(issues.length)throw new Error(issues.map(x=>x.message).join(' '));
 const pins={...pinnedFields(c),...pinnedFields(raw)};
 const previousContract=normalizeGoalContract(c);
 const scientific=JSON.stringify([previousContract.objectives,previousContract.constraints,previousContract.selectionStrategy,previousContract.scope,systemLinksDigestInput(previousContract.systemLinks),previousContract.search,previousContract.repository,pinnedFields(c)])!==JSON.stringify([contract.objectives,contract.constraints,contract.selectionStrategy,contract.scope,systemLinksDigestInput(contract.systemLinks),contract.search,contract.repository,pins])||(raw.contractId!=null&&raw.contractId!==c.contractId);
 if(scientific&&(input.trials.some(t=>t.campaign===id)||c.scientificContract)){
   const version=(c.contractVersion||1)+1,baseId=`${id}-v${version}-${now}`;
   let forkId=baseId,suffix=1;while(input.campaigns.some(item=>item.id===forkId))forkId=`${baseId}-${suffix++}`;
   const forkPins={...pins};
   // A measured fork is a new definition. The authenticated runtime must rebuild
   // its scientific identity and baseline before it is runnable; old artifacts
   // cannot claim to bind a different source/project/deployment context.
   if(isMeasuredCampaign(c))for(const key of ['scientificContract','scientificContractDigest','baselineArtifact','baseline','baselineMetrics'])delete forkPins[key];
   const nextCampaign=createResearchCampaign({...contract,...forkPins,contractId:`${isMeasuredCampaign(c)?'pending':'demo'}-${forkId}-contract-v${version}`},{id:forkId,now});
   if(isMeasuredCampaign(c))nextCampaign.contractPending=true;
   nextCampaign.parentCampaignId=id;nextCampaign.parentContractId=c.contractId;nextCampaign.contractVersion=version;
   const state=addResearchCampaign(input,nextCampaign,now);return{state,campaign:state.campaigns.find(item=>item.id===forkId),forked:true};
 }
 const next=clone(input),target=next.campaigns.find(c=>c.id===id);
 if(next.trials.some(t=>t.campaign===id&&isActiveTrial(t)))throw new Error('Pause admissions and let active trials finish before changing the contract.');
 if(next.trials.some(t=>t.campaign===id&&t.selectionPending)&&(contract.swarm.mode!==c.swarm.mode||contract.swarm.agents!==c.swarm.agents))throw new Error('Finish the pending search group or Stop the experiment before changing its agent mode or agent count. Concurrent-trial limits can still change.');
 Object.assign(target,contract,pins,{optimization:contract,maxTrials:contract.stop.maxIterations,budget:contract.stop.budgetUsd,metric:primaryObjective(contract).label});
 for(const key of ['search','repository'])if(!Object.hasOwn(contract,key))delete target[key];
 for(const goal of contract.objectives)if(!isMeasuredCampaign(target)&&!Number.isFinite(target.baselineMetrics?.[goal.metric]))target.baselineMetrics={...target.baselineMetrics,[goal.metric]:goal.target!=null?(goal.direction==='minimize'?goal.target*1.4:goal.target*.7):1};
 if(scientific){target.contractVersion=(c.contractVersion||1)+1;target.parentContractId=c.contractId;target.contractId=raw.contractId||`demo-${id}-contract-v${target.contractVersion}`;target.noImprovementTrials=0;}
 const previousAgents=next.agents||[];next.agents=[...previousAgents.filter(a=>a.campaign!==id),...fleetFor(target).map(agent=>({...agent,completed:previousAgents.find(a=>a.id===agent.id)?.completed||0,leaseEpoch:target.execution.epoch}))];
 recomputeCampaign(next,target);const reason=stopReason(next,target,now);if(reason){resolveSearchCohorts(next,target,now,{force:true,boundaryReason:reason});recomputeCampaign(next,target);target.execution.enabled=false;target.execution.stopReason=reason;target.status='completed';}
 appendEvent(next,target,'campaign.configured','Campaign settings updated','Goals, stop rules, and swarm limits are inspectable',null,now);return{state:next,campaign:target,forked:false};
}

/** Reconcile accounting after completion/cancellation without changing historical evidence.
 * Receipts are cumulative charges for one admitted trial; never apply a delta twice.
 * The authenticated runner adapter validates provider identity before calling this.
 */
export function reconcileTrialUsage(input,receipt,now=Date.now()){
 if(!receipt||typeof receipt!=='object'||typeof receipt.receiptId!=='string'||!receipt.receiptId||receipt.receiptId.length>160||!Number.isFinite(receipt.chargedUsd)||receipt.chargedUsd<0||typeof receipt.final!=='boolean')throw new Error('Invalid usage receipt');
 const campaign=input.campaigns.find(c=>c.id===receipt.campaignId),trial=input.trials.find(t=>t.campaign===receipt.campaignId&&t.id===receipt.trialId);
 if(!campaign||!trial||!isMeasuredCampaign(campaign)||!TERMINAL_PHASES.includes(trial.phase)||trial.leaseEpoch!==receipt.leaseEpoch)throw new Error('Usage receipt does not match a terminal trial');
 const prior=campaign.usageReceipts?.[receipt.receiptId];
 const fingerprint=JSON.stringify([receipt.campaignId,receipt.trialId,receipt.leaseEpoch,receipt.chargedUsd,receipt.final]);
 if(prior){if(prior!==fingerprint)throw new Error('Usage receipt ID was reused with different content');return input;}
 const reservation=campaign.reservations?.[trial.id],accounted=reservation?.actualCost??trial.cost??0;
 if(!reservation||reservation.status!=='unsettled')throw new Error('Trial usage is already settled');
 if(receipt.chargedUsd<accounted)throw new Error('Cumulative usage cannot move backwards');
 const overrun=Math.max(0,receipt.chargedUsd-trial.reservedCost);
 const state=clone(input),c=state.campaigns.find(x=>x.id===campaign.id),t=state.trials.find(x=>x.id===trial.id&&x.campaign===campaign.id),r=c.reservations[t.id];
 c.spent=round(c.spent+receipt.chargedUsd-accounted,4);r.actualCost=receipt.chargedUsd;r.amount=receipt.final?0:Math.max(0,t.reservedCost-receipt.chargedUsd);r.status=receipt.final?'settled':'unsettled';c.reservedUsd=activeReservations(c);c.usageReceipts||={};put(c.usageReceipts,receipt.receiptId,fingerprint);
 t.cost=receipt.chargedUsd;t.usageSettlement={...(t.usageSettlement||{}),status:receipt.final?'reconciled':'unknown',chargedUsd:receipt.chargedUsd,final:receipt.final,reservedUsd:r.amount,receiptId:receipt.receiptId,reconciledAt:now,overrunUsd:round(overrun,6)};
 if(overrun>EPSILON){c.execution.enabled=false;c.execution.stopReason='Runner usage exceeded the authorized reservation';c.status='paused';c.accountingAlert={trialId:t.id,receiptId:receipt.receiptId,overrunUsd:round(overrun,6),at:now};}
 // A late invoice is accounting evidence, not a rewritten scientific observation.
 appendEvent(state,c,'usage.reconciled','Runner usage reconciled',receipt.final?'Final external runner charge recorded':'Partial charge recorded; remaining authorization stays reserved',t,now);
 return state;
}

/** Cancel one admitted trial without fencing unrelated agents or changing scientific evidence. */
export function cancelResearchTrial(input,campaignId,trialId,now=Date.now()){
 const campaign=input.campaigns.find(c=>c.id===campaignId),trial=input.trials.find(t=>t.campaign===campaignId&&t.id===trialId);
 if(!campaign||!trial)throw new Error('Trial not found');
 if(TERMINAL_PHASES.includes(trial.phase))return input;
 const measured=isMeasuredCampaign(campaign),unsettled=measured&&campaign.runner?.kind!=='benchmark',cost=Number.isFinite(trial.cost)&&trial.cost>=0?trial.cost:0;
 return settleTrial(input,{...trial,phase:'cancelled',status:'cancelled',finishedAt:now,heartbeat:now,percent:100,eligible:false,cost,rationale:'This trial was cancelled; other search lanes remain active.',...(measured?{usageSettlement:{...(trial.usageSettlement||{}),status:unsettled?'unknown':'reconciled',chargedUsd:cost,final:!unsettled,scope:'external-runner-charges',platformCompute:'unpriced'}}:{})},now);
}
