const hash=/^sha256:[a-f0-9]{64}$/;
const pin=value=>typeof value==='string'?value:null;

/** Sequence and presentation changes do not change immutable trial evidence. */
export function repositoryEvidenceIdentity(run,candidateId){
  const candidate=Array.isArray(run?.candidates)?run.candidates.find(row=>row.id===candidateId):null;
  if(!run?.id||!candidate)return null;
  const validation=run.validation,heldOut=candidate.id==='baseline'?validation?.baselineEvidenceDigest:validation?.candidateId===candidate.id?validation.candidateEvidenceDigest:null;
  return {runId:run.id,candidateId:candidate.id,contractDigest:pin(run.contractDigest||run.execution?.contractDigest),candidateDigest:pin(candidate.candidateDigest),evidenceDigest:pin(candidate.evidenceDigest),assignmentId:pin(candidate.receipt?.assignmentId),validationDigest:heldOut?pin(validation.digest):null,validationEvidenceDigest:pin(heldOut),available:candidate.evidenceAvailable!==false&&!!candidate.evidenceDigest};
}

export function repositoryEvidenceKey(identity){
  return identity?JSON.stringify([identity.runId,identity.candidateId,identity.contractDigest,identity.candidateDigest,identity.evidenceDigest,identity.assignmentId,identity.validationDigest,identity.validationEvidenceDigest,identity.available]):null;
}

/** Match server records to the selected pins; this does not grant provider access. */
export function matchRepositoryEvidence(identity,payload){
  const mismatch=()=>{throw new Error('The returned evidence does not match this candidate’s pinned identities. Refresh the experiment before retrying.');};
  const candidate=payload?.candidate;
  if(payload?.ok===false||candidate?.trialId!==identity.candidateId||candidate?.digest!==identity.candidateDigest||candidate?.contractDigest!==identity.contractDigest)mismatch();
  const check=(record,digest,split,assignmentId)=>{
    const result=record?.result;
    if(!result||result.digest!==digest||result.candidateDigest!==identity.candidateDigest||result.contractDigest!==identity.contractDigest||result.split!==split||!Array.isArray(result.commandReceipts)||!Array.isArray(record.artifacts))mismatch();
    if(!result.assignmentId||record.receipt?.assignmentId!==result.assignmentId||assignmentId&&result.assignmentId!==assignmentId)mismatch();
  };
  check(payload.evaluation,identity.evidenceDigest,'development',identity.assignmentId);
  if(identity.validationEvidenceDigest)check(payload.validation,identity.validationEvidenceDigest,'holdout');
  // A newer endpoint may know holdout results before the selected run projection.
  // Only attach them after that projection pins their exact evidence identity.
  return {...payload,validation:identity.validationEvidenceDigest?payload.validation:null};
}

/** One selected request at a time, with bounded immutable reuse inside one context. */
export function createRepositoryEvidenceSession({load,onChange=()=>{},maxEntries=6}={}){
  if(typeof load!=='function')throw new Error('A repository evidence reader is required.');
  const capacity=Number.isInteger(maxEntries)&&maxEntries>0?Math.min(maxEntries,16):6;
  const context=Object.freeze({}),cache=new Map();let lease=0,current=null,controller=null;
  function cancel(){lease++;controller?.abort();controller=null;current=null;}
  function publish(key,status,detail=null,error=null){const state={context,key,status,detail,error};if(current)current.state=state;onChange(state);return state;}
  function select(raw,{retry=false}={}){
    const identity=raw?{...raw}:null,key=repositoryEvidenceKey(identity);
    if(current?.key===key&&!retry)return current.promise||Promise.resolve(current.state);
    cancel();current={key};
    if(!identity?.available)return Promise.resolve(publish(key,'pending'));
    if(![identity.contractDigest,identity.candidateDigest,identity.evidenceDigest].every(value=>hash.test(value||'')))return Promise.resolve(publish(key,'error',null,'The candidate summary is missing immutable evidence identities. Refresh the experiment.'));
    if(cache.has(key)&&!retry){const detail=cache.get(key);cache.delete(key);cache.set(key,detail);return Promise.resolve(publish(key,'ready',detail));}
    const request=new AbortController(),requestLease=lease;controller=request;
    publish(key,'loading');
    const active=()=>requestLease===lease&&!request.signal.aborted;
    const promise=Promise.resolve().then(()=>active()?load(identity.runId,identity.candidateId,{signal:request.signal}):null).then(payload=>{
      if(!active())return null;
      const detail=matchRepositoryEvidence(identity,payload);
      cache.delete(key);cache.set(key,detail);while(cache.size>capacity)cache.delete(cache.keys().next().value);
      return publish(key,'ready',detail);
    }).catch(error=>active()?publish(key,'error',null,error?.message||'Candidate evidence could not be loaded.'):null);
    current.promise=promise;return promise;
  }
  return {context,select,cancel,clear(){cancel();cache.clear();}};
}

/** A rendered selection cannot retain detail from another service or selection. */
export function selectedRepositoryEvidence(session,identity,state){
  const key=repositoryEvidenceKey(identity);
  return state?.context===session.context&&state.key===key?state:{context:session.context,key,status:identity?.available?'loading':'pending',detail:null,error:null};
}
