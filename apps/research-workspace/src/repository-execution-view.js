import {repositoryEvidenceIdentity,repositoryEvidenceKey,matchRepositoryEvidence} from './repository-evidence.js';

/** Presentation of server-reported execution. Pins alone never prove a stage. */
export const REPOSITORY_EXECUTION_STAGES=Object.freeze([
  {id:'inputs',label:'Inputs',detail:'Verify the exact source, harness, workload and environment.'},
  {id:'baseline',label:'Baseline',detail:'Measure the pinned source before comparing changes.'},
  {id:'search',label:'Search',detail:'Keep the outcome and ancestry of every candidate.'},
  {id:'validation',label:'Final validation',detail:'Independently check the nominated candidate.'},
  {id:'handoff',label:'Handoff',detail:'Track review and receiver outcomes separately.'},
]);

const states={
  'not-started':{label:'Not started',tone:'pending'},
  pending:{label:'Pending',tone:'pending'},
  prepared:{label:'Prepared',tone:'ready'},
  paused:{label:'Paused',tone:'pending'},
  stopping:{label:'Stopping',tone:'running'},
  validating:{label:'Validating',tone:'running'},
  validated:{label:'Validated',tone:'passed'},
  'baseline-failed':{label:'Baseline failed',tone:'failed'},
  'validation-failed':{label:'Validation failed',tone:'failed'},
  approved:{label:'Approved',tone:'passed'},
  'handoff-pending':{label:'Handoff pending',tone:'pending'},
  delivered:{label:'Delivered',tone:'passed'},
  executed:{label:'Executed',tone:'ready'},
  skipped:{label:'Skipped',tone:'blocked'},
  queued:{label:'Queued',tone:'pending'},
  ready:{label:'Ready',tone:'ready'},
  blocked:{label:'Blocked',tone:'blocked'},
  running:{label:'Running',tone:'running'},
  passed:{label:'Passed',tone:'passed'},
  verified:{label:'Verified',tone:'passed'},
  succeeded:{label:'Succeeded',tone:'passed'},
  completed:{label:'Completed',tone:'passed'},
  failed:{label:'Failed',tone:'failed'},
  cancelled:{label:'Cancelled',tone:'pending'},
  unknown:{label:'Unknown',tone:'unknown'},
};
const actionLabels={prepare:'Verify inputs',baseline:'Run baseline',start:'Start search',pause:'Pause search',stop:'Stop search',validate:'Run final validation',approve:'Approve candidate',handoff:'Request handoff',cancel:'Cancel execution',refresh:'Refresh status'};
const object=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{};
const text=(value,fallback='',limit=2000)=>typeof value==='string'?value.slice(0,limit):fallback;
const rows=(value,limit=100)=>Array.isArray(value)?value.slice(0,limit):[];
const number=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
const duration=value=>number(value)!==null&&value>=0?value:null;
export function repositoryExecutionStatus(value){const id=typeof value==='string'&&Object.hasOwn(states,value)?value:'unknown';return {...states[id],id};}

/** All stage outcomes must come from an explicit projection, not field presence. */
export function repositoryExecutionView(input){
  const value=object(input),reported=rows(value.stages,5);
  const stageMap=new Map(reported.filter(row=>object(row).id).map(row=>[row.id,row]));
  const stages=REPOSITORY_EXECUTION_STAGES.map(stage=>{
    const record=object(stageMap.get(stage.id));
    return {...stage,status:repositoryExecutionStatus(record.status||'not-started'),detail:text(record.detail,stage.detail),evidenceDigest:text(record.evidenceDigest)};
  });
  const runner=object(value.runner),isolation=object(value.isolation);
  const blockers=rows(value.blockers,20).map(row=>text(typeof row==='string'?row:object(row).message)).filter(Boolean);
  const commands=rows(value.commands,100).map((raw,index)=>{
    const row=object(raw);
    const argv=Array.isArray(row.argv)&&row.argv.length<=128&&row.argv.every(arg=>typeof arg==='string')?row.argv.map(arg=>text(arg,'',8192)):[];
    const repeat=Number.isInteger(row.repeat)&&row.repeat>=0?row.repeat:null,warmup=row.warmup===true,commandId=text(row.id,`command-${index+1}`,160);
    return {id:`${commandId}:${repeat??'single'}:${warmup?'warmup':'measured'}:${index}`,commandId,label:text(row.label||row.id,`Command ${index+1}`,160),repeat,warmup,argv,cwd:text(row.cwd,'.',512),status:repositoryExecutionStatus(row.status),exitCode:Number.isInteger(row.exitCode)?row.exitCode:null,durationMs:duration(row.durationMs),stdoutDigest:text(row.stdoutDigest),stderrDigest:text(row.stderrDigest),artifactDigest:text(row.artifactDigest),detail:text(row.detail||row.reason)};
  });
  const measurements=rows(value.measurements,64).map((raw,index)=>{
    const row=object(raw);return {id:text(row.id||row.metric,`metric-${index+1}`,160),label:text(row.label||row.metric,'Measurement',160),value:number(row.value),unit:text(row.unit,'',80),samples:Number.isInteger(row.samples)&&row.samples>=0?row.samples:null,aggregation:text(row.aggregation,'',80),artifactDigest:text(row.artifactDigest)};
  });
  const artifacts=rows(value.artifacts,100).map((raw,index)=>{const row=object(raw);return{id:`${text(row.id,`artifact-${index+1}`,160)}:${index}`,name:text(row.name||row.path||(row.commandId?`${row.commandId} ${row.stream||'artifact'}`:row.kind),'Artifact',160),kind:text(row.kind,'',80),digest:text(row.digest)};});
  const actions=rows(value.actions,12).filter(row=>typeof object(row).id==='string'&&Object.hasOwn(actionLabels,row.id)).map(row=>({id:row.id,label:text(row.label,actionLabels[row.id],100),enabled:row.enabled===true,reason:text(row.reason),candidateId:text(row.candidateId)}));
  const inspected=object(value.inspectedCandidate),candidate=inspected.id?{id:text(inspected.id),label:text(inspected.label||inspected.id),eligibility:text(inspected.eligibility,'Not determined'),validation:text(inspected.validation,'Not evaluated'),parentId:text(inspected.parentId)}:null;
  const detail=object(value.evidenceDetail),evidenceDetail=value.evidenceDetail?{status:['pending','loading','ready','error'].includes(detail.status)?detail.status:'pending',error:text(detail.error)}:null;
  const validationEvidence=value.validationEvidence?.evidenceDigest?repositoryExecutionView({...value.validationEvidence,validationEvidence:null}):null;
  return {status:repositoryExecutionStatus(value.status||'not-started'),summary:text(value.summary),mode:text(value.mode,'repository',100),runner:{id:text(runner.id,'Not reported',160),configured:runner.configured===true},isolation:{kind:text(isolation.kind,'Not reported',160),verified:isolation.verified===true},stages,blockers,commands,measurements,artifacts,actions,inspectedCandidate:candidate,evidenceDetail,validationEvidence,commandCount:Number.isSafeInteger(value.commandCount)&&value.commandCount>=0?value.commandCount:commands.length,artifactCount:Number.isSafeInteger(value.artifactCount)&&value.artifactCount>=0?value.artifactCount:artifacts.length,limitations:rows(value.limitations,20).map(row=>text(row)).filter(Boolean),assignmentId:text(value.assignmentId),contractDigest:text(value.contractDigest),candidateDigest:text(value.candidateDigest),evidenceDigest:text(value.evidenceDigest),updatedAt:duration(value.updatedAt),truncated:{commands:Array.isArray(value.commands)&&value.commands.length>commands.length,artifacts:Array.isArray(value.artifacts)&&value.artifacts.length>artifacts.length}};
}

export function repositoryMeasuredValue(value){return typeof value==='number'&&Number.isFinite(value)?new Intl.NumberFormat('en-US',{maximumFractionDigits:4}).format(value):'Not measured';}
export function repositoryDuration(value){return typeof value==='number'&&Number.isFinite(value)&&value>=0?value<1000?`${Math.round(value)} ms`:`${new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(value/1000)} s`:'Not reported';}

/** A delayed HTTP read cannot replace a newer streamed execution projection. */
export function mergeRepositoryRun(current,incoming){
  if(!incoming||typeof incoming!=='object')return current;
  if(!current||current.id!==incoming.id)return incoming;
  for(const key of ['sequence','revision','updatedAt']){
    const previous=current[key],next=incoming[key];
    if(Number.isFinite(previous)&&Number.isFinite(next)&&previous!==next)return previous>next?current:{...current,...incoming};
  }
  return {...current,...incoming};
}

export function repositoryCandidateEligibility(candidate){
  if(candidate?.selectionPending)return 'Awaiting group';
  if(!['completed','failed','cancelled'].includes(candidate?.status||candidate?.phase))return 'Awaiting evaluation';
  return candidate?.eligible===true?'Eligible':candidate?.eligible===false?'Ineligible':'Not determined';
}

/** Inspection changes the visible evidence, never the server's chosen incumbent. */
export function repositoryExecutionForCandidate(run,candidateId,evidenceState=null){
  const execution=object(run?.execution),candidate=rows(run?.candidates,256).find(row=>row.id===candidateId);
  if(!candidate)return execution;
  const goals=rows(run?.definition?.objectives,64),metadata=goals.length?goals:rows(execution.measurements,64);
  const metrics=object(candidate.metrics),repetitions=run?.definition?.repository?.evaluation?.repetitions;
  const measurements=metadata.map(goal=>({metric:goal.metric,label:goal.label||goal.metric,unit:goal.unit||'',value:number(metrics[goal.metric]),samples:candidate.receipt&&Number.isInteger(repetitions)?repetitions:null,aggregation:goal.measurement?.aggregation||goal.aggregation||''}));
  const identity=repositoryEvidenceIdentity(run,candidateId),key=repositoryEvidenceKey(identity);
  let evidenceDetail=evidenceState?.key===key?{status:evidenceState.status,error:evidenceState.error}:{status:identity?.available?'loading':'pending'},detail=null;
  if(evidenceDetail.status==='ready')try{detail=matchRepositoryEvidence(identity,evidenceState.detail);}catch(error){evidenceDetail={status:'error',error:error.message};}
  const evaluation=detail?.evaluation,heldOut=detail?.validation;
  const commands=rows(evaluation?.result?.commandReceipts,1024),artifacts=rows(evaluation?.artifacts,1024);
  const validationEvidence=heldOut?{evidenceDigest:heldOut.result.digest,assignmentId:heldOut.receipt?.assignmentId,commands:heldOut.result.commandReceipts,artifacts:heldOut.artifacts,measurements:metadata.map(goal=>({metric:goal.metric,label:goal.label||goal.metric,unit:goal.unit||'',value:number(heldOut.result.metrics?.[goal.metric]),samples:heldOut.result.statisticalInterpretation?.repeatedRuns??repetitions,aggregation:goal.measurement?.aggregation||goal.aggregation||''}))}:null;
  const actions=rows(execution.actions,12).map(action=>{
    if(!['validate','approve','handoff'].includes(action.id))return {...action};
    let enabled=action.enabled===true,reason=action.reason;
    if(action.id==='validate'&&(candidate.id==='baseline'||candidate.eligible!==true||candidate.selectionPending||candidate.status!=='completed')){enabled=false;reason=candidate.selectionPending?'Wait for this candidate’s comparison group.':'Choose an eligible completed candidate for final validation.';}
    if(action.id==='approve'&&candidate.id!==run?.validation?.candidateId){enabled=false;reason='Select the exact candidate that passed final validation.';}
    if(action.id==='handoff'&&candidate.id!==run?.approval?.candidateId){enabled=false;reason='Select the exact approved candidate for this handoff.';}
    return {...action,candidateId:candidate.id,enabled,reason};
  });
  return {...execution,actions,commands,artifacts,commandCount:candidate.commandCount??commands.length,artifactCount:candidate.artifactCount??artifacts.length,evidenceDetail,validationEvidence,measurements,assignmentId:candidate.receipt?.assignmentId||null,candidateDigest:candidate.candidateDigest||null,evidenceDigest:candidate.evidenceDigest||null,isolation:{...execution.isolation,verified:candidate.measured===true&&!!candidate.receipt},inspectedCandidate:{id:candidate.id,label:candidate.label||candidate.id,parentId:candidate.parentId||null,eligibility:repositoryCandidateEligibility(candidate),validation:run?.validation?.candidateId===candidate.id?repositoryExecutionStatus(run.validation.status).label:'Not evaluated for this candidate'}};
}
