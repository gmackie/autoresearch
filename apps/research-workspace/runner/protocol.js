import {canonicalJson,createArtifact,hashArtifact,verifyArtifact} from '../src/scientific-contract.js';
import {verifyRepositoryContract,verifyRepositoryCandidate,verifyRepositoryEvidence} from '../src/repository-contract.js';

export const REPOSITORY_RUNNER_PROTOCOL='autoresearch.repository-runner.v1';
export const REPOSITORY_ASSIGNMENT_SCHEMA='autoresearch.repository-assignment.v1';
export const REPOSITORY_RECEIPT_SCHEMA='autoresearch.repository-runner-receipt.v1';
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/;
const requireValue=(condition,message)=>{if(!condition)throw new Error(message);};
const finite=value=>typeof value==='number'&&Number.isFinite(value);

export async function createRepositoryAssignment({id,workspaceId,campaignId,trialId,epoch=1,attempt=1,contract,candidate,parent=null,profileId=contract?.profile?.id,split='development',deadline,createdAt=Date.now(),allowanceUsd=0,searchStep=candidate?.searchStep??null}) {
  if(parent)await verifyRepositoryCandidate(candidate,contract,{parent});
  const assignment=await createArtifact(REPOSITORY_ASSIGNMENT_SCHEMA,{
    protocol:REPOSITORY_RUNNER_PROTOCOL,id,workspaceId,campaignId,trialId,epoch,attempt,
    contract,candidate,contractDigest:contract.digest,candidateDigest:candidate.digest,
    profileId,split,deadline,createdAt,allowanceUsd,searchStep,
    policy:{userCode:true,externalNetwork:false,credentials:false,holdoutAccessible:split==='holdout',budgetScope:'external-runner-charges'},
  });
  await verifyRepositoryAssignment(assignment,{now:createdAt});
  return assignment;
}

export async function verifyRepositoryAssignment(assignment,{now=Date.now(),allowExpired=false}={}) {
  await verifyArtifact(assignment,REPOSITORY_ASSIGNMENT_SCHEMA);
  const allowed=['schema','digest','protocol','id','workspaceId','campaignId','trialId','epoch','attempt','contract','candidate','contractDigest','candidateDigest','profileId','split','deadline','createdAt','allowanceUsd','searchStep','policy'];
  requireValue(Object.keys(assignment).every(key=>allowed.includes(key)),'Unsupported repository assignment field.');
  requireValue(assignment.protocol===REPOSITORY_RUNNER_PROTOCOL,'Unsupported repository runner protocol.');
  for(const key of ['id','workspaceId','campaignId','trialId','profileId']) requireValue(ID.test(assignment[key]||''),`Invalid repository assignment ${key}.`);
  requireValue(Number.isSafeInteger(assignment.epoch)&&assignment.epoch>0&&Number.isSafeInteger(assignment.attempt)&&assignment.attempt>0&&assignment.attempt<=4,'Invalid repository assignment epoch or attempt.');
  requireValue(['development','holdout'].includes(assignment.split),'Invalid repository assignment split.');
  requireValue(finite(assignment.createdAt)&&finite(assignment.deadline)&&assignment.deadline>assignment.createdAt&&(allowExpired||assignment.deadline>now),'Repository assignment deadline expired or is invalid.');
  requireValue(finite(assignment.allowanceUsd)&&assignment.allowanceUsd>=0,'Repository allowance must be finite and nonnegative.');
  requireValue(canonicalJson(assignment.policy)===canonicalJson({userCode:true,externalNetwork:false,credentials:false,holdoutAccessible:assignment.split==='holdout',budgetScope:'external-runner-charges'}),'Repository execution policy was altered.');
  await verifyRepositoryContract(assignment.contract);
  await verifyRepositoryCandidate(assignment.candidate,assignment.contract);
  requireValue(assignment.contractDigest===assignment.contract.digest&&assignment.candidateDigest===assignment.candidate.digest,'Repository assignment artifact pins differ.');
  requireValue(assignment.profileId===assignment.contract.profile.id,'Assignment profile differs from its contract.');
  requireValue(assignment.candidate.trialId===null||assignment.candidate.trialId===assignment.trialId,'Candidate belongs to a different trial.');
  requireValue(canonicalJson(assignment.searchStep)===canonicalJson(assignment.candidate.searchStep??null),'Assignment search step differs from candidate ancestry.');
  return true;
}

export async function createRepositoryReceipt(assignment,result,{startedAt=assignment.createdAt,finishedAt=Date.now(),usage}={}) {
  await verifyRepositoryAssignment(assignment,{allowExpired:true});
  await verifyRepositoryEvidence(result,{contract:assignment.contract,candidate:assignment.candidate});
  requireValue(result.assignmentId===assignment.id&&result.split===assignment.split,'Evidence belongs to a different assignment or split.');
  requireValue(finite(startedAt)&&finite(finishedAt)&&startedAt>=assignment.createdAt&&finishedAt>=startedAt&&finishedAt<=assignment.deadline,'Repository receipt is outside the admitted execution lease.');
  const recordedUsage=usage??{externalProviderCalls:0,externalChargeUsd:0,elapsedMs:finishedAt-startedAt,platformComputeBilling:'unpriced'};
  requireValue(recordedUsage.externalChargeUsd===0&&recordedUsage.externalProviderCalls===0,'The installed module executor does not authorize paid external operations.');
  return createArtifact(REPOSITORY_RECEIPT_SCHEMA,{
    protocol:REPOSITORY_RUNNER_PROTOCOL,assignmentId:assignment.id,assignmentDigest:assignment.digest,
    workspaceId:assignment.workspaceId,campaignId:assignment.campaignId,trialId:assignment.trialId,
    epoch:assignment.epoch,attempt:assignment.attempt,contractDigest:assignment.contractDigest,candidateDigest:assignment.candidateDigest,
    profileDigest:assignment.contract.profile.digest,workloadDigest:assignment.contract.workload.digest,
    split:assignment.split,resultDigest:result.digest,observationsDigest:await hashArtifact(result.observations),
    startedAt,finishedAt,status:'completed',usage:recordedUsage,
  });
}

export async function verifyRepositoryResult(assignment,result,receipt) {
  await verifyRepositoryAssignment(assignment,{allowExpired:true});
  await verifyArtifact(receipt,REPOSITORY_RECEIPT_SCHEMA);
  await verifyRepositoryEvidence(result,{contract:assignment.contract,candidate:assignment.candidate});
  for(const [key,value] of Object.entries({protocol:REPOSITORY_RUNNER_PROTOCOL,assignmentId:assignment.id,assignmentDigest:assignment.digest,workspaceId:assignment.workspaceId,campaignId:assignment.campaignId,trialId:assignment.trialId,epoch:assignment.epoch,attempt:assignment.attempt,contractDigest:assignment.contractDigest,candidateDigest:assignment.candidateDigest,profileDigest:assignment.contract.profile.digest,workloadDigest:assignment.contract.workload.digest,split:assignment.split,resultDigest:result.digest,status:'completed'})) requireValue(receipt[key]===value,`Repository receipt ${key} changed.`);
  requireValue(result.assignmentId===assignment.id&&result.split===assignment.split,'Repository result assignment changed.');
  requireValue(receipt.observationsDigest===await hashArtifact(result.observations),'Repository observations differ from receipt.');
  requireValue(finite(receipt.startedAt)&&finite(receipt.finishedAt)&&receipt.startedAt>=assignment.createdAt&&receipt.finishedAt>=receipt.startedAt&&receipt.finishedAt<=assignment.deadline,'Repository result completed outside its lease.');
  requireValue(receipt.usage?.externalProviderCalls===0&&receipt.usage?.externalChargeUsd===0,'The installed profile cannot authorize external calls or charges.');
  return true;
}

export function repositoryResponse(assignment,status,fields={}) {
  return {protocol:REPOSITORY_RUNNER_PROTOCOL,assignmentId:assignment.id,assignmentDigest:assignment.digest,workspaceId:assignment.workspaceId,campaignId:assignment.campaignId,trialId:assignment.trialId,epoch:assignment.epoch,attempt:assignment.attempt,handle:assignment.id,status,...fields};
}
