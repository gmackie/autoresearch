// Upgrade the exact deployed runtime into the current module graph without
// rewriting any recorded scientific environment, contract, or evidence digest.
// The immutable fixture is the 177353-byte runtime captured before system links;
// its SHA-256 is checked below, so rebuilding it cannot silently change this test.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';
import {buildBackendModules} from '../build-backend.mjs';
import {projectPath,tempDirectory,compatibilityDate,waitUntil} from './helpers.mjs';
import {createBenchmarkCampaignInput,createArtifact,SCIENTIFIC_SCHEMA} from '../../src/scientific-contract.js';

const PREVIOUS_RUNTIME_SHA256='3afed61ce9eb6754d5fb67ec09f7ab0c1ccf3741e74d87796704bc2827443ec4';
const PREVIOUS_HARNESS_DIGEST='sha256:1f451c65032481b2538e80fc6ab9fffff57fee28c685b3b01ff6aca07d0bdba0';
const previous=await readFile(projectPath('scripts/fixtures/runtime-before-system-links.mjs'));
assert.equal(previous.byteLength,177353);
assert.equal(createHash('sha256').update(previous).digest('hex'),PREVIOUS_RUNTIME_SHA256,'The deployed compatibility fixture must remain byte-for-byte unchanged.');

const directory=await tempDirectory('autoresearch-runtime-upgrade-');
const token=crypto.randomUUID()+crypto.randomUUID();
let externalRequests=0,mf;
const options=moduleOptions=>({...convertV4MiniflareOptions({
  name:'runtime-upgrade-test',...moduleOptions,compatibilityDate,cf:false,
  bindings:{RESEARCH_SERVICE_TOKEN:token},
  durableObjects:{WORKSPACES:{className:'WorkspaceDO',useSQLite:true},CAMPAIGNS:{className:'CampaignDO',useSQLite:true},TRIALS:{className:'TrialDO',useSQLite:true},DELIVERIES:{className:'DeliveryDO',useSQLite:true}},
  resourcePersistencePath:join(directory,'state'),log:new Log(LogLevel.ERROR),
  outboundService:()=>{externalRequests++;return new Response('External requests disabled.',{status:503});},
}),enableDevRegistry:false});
async function api(path,body){
  const response=await mf.dispatchFetch(`http://localhost/api${path}`,{
    method:body===undefined?'GET':'POST',
    headers:{authorization:`Bearer ${token}`,'x-research-actor':'runtime-upgrade-owner',...(body===undefined?{}:{'content-type':'application/json'})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
  });
  return {status:response.status,body:await response.json()};
}
async function snapshot(id){
  const response=await api(`/campaigns/${id}`);assert.equal(response.status,200,response.body.error);
  return response.body.state;
}
async function runTrial(id,key){
  const admitted=await api(`/campaigns/${id}/commands`,{action:'step',idempotencyKey:key});
  assert.equal(admitted.status,200,admitted.body.error);
  let state;
  await waitUntil(async()=>{
    state=await snapshot(id);
    const trial=state.trials[0];
    if(trial?.phase==='failed')throw new Error(`${id} failed: ${trial.rationale||'No reason recorded'}`);
    return trial?.phase==='completed';
  },`${id} did not complete a measured trial`,25000);
  assert.equal(state.trials[0].mode,'measured');assert.equal(state.trials[0].synthetic,false);
  assert.equal(state.trials[0].receipt.source,'owned-pinned-evaluator');
  return state;
}
async function replay(contract,candidate,split){
  const response=await mf.dispatchFetch('http://localhost/__upgrade_test/evaluate',{
    method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},
    body:JSON.stringify({contract,candidate,split}),
  });
  return {status:response.status,body:await response.json()};
}

try{
  mf=new Miniflare(options({modules:true,script:previous.toString('utf8')}));
  assert.equal((await api('/workspace')).status,200);
  const definition=createBenchmarkCampaignInput({name:'Historical measured contract',stop:{maxIterations:1,budgetUsd:2}});
  const historical=await api('/campaigns/historical',{campaign:definition});
  assert.equal(historical.status,201,historical.body.error);
  const originalContract=historical.body.state.campaigns[0].scientificContract;
  const originalContractId=historical.body.state.campaigns[0].contractId;
  assert.equal(originalContract.environment.harnessDigest,PREVIOUS_HARNESS_DIGEST);
  assert.equal(Object.hasOwn(originalContract,'systemLinks'),false);
  const finished=await runTrial('historical','old-measured-trial');
  const originalTrial=finished.trials[0];
  assert.equal(originalTrial.eligible,true);
  const held=await api('/campaigns/historical/commands',{action:'holdout',trialId:originalTrial.id,idempotencyKey:'old-heldout-evidence'});
  assert.equal(held.status,200,held.body.error);
  const originalHeldTrial=held.body.state.trials.find(trial=>trial.id===originalTrial.id);
  assert.equal(originalHeldTrial.holdout,'passed');
  assert.ok(originalHeldTrial.holdoutEvidence.observations.every(row=>row.environmentDigest===PREVIOUS_HARNESS_DIGEST));
  const historicalPins={
    contract:originalContract.digest,baseline:originalContract.baseline.digest,
    candidate:originalTrial.candidate.digest,development:originalTrial.scientificEvidence.digest,
    observation:originalTrial.scientificEvidence.observationDigest,receipt:originalTrial.receipt.digest,
    heldout:originalHeldTrial.holdoutEvidence.digest,
  };

  // This contract exists in the old runtime but has never evaluated a candidate.
  // Its first real execution after upgrade must use the recorded old environment.
  const awaiting=await api('/campaigns/awaiting-first-run',{campaign:{...definition,name:'Old contract awaiting evaluation'}});
  assert.equal(awaiting.status,201,awaiting.body.error);assert.equal(awaiting.body.state.trials.length,0);
  const awaitingContract=awaiting.body.state.campaigns[0].scientificContract;
  assert.equal(awaitingContract.environment.harnessDigest,PREVIOUS_HARNESS_DIGEST);
  await mf.dispose();mf=null;

  // A test-only module exposes pure evaluation so the exact historical candidate
  // can be replayed without altering its stored trial or any production routes.
  const entryPoint=join(directory,'upgrade-entry.mjs');
  await writeFile(entryPoint,`
import runtime from ${JSON.stringify(projectPath('backend/worker.js'))};
export {CampaignDO,TrialDO,WorkspaceDO,DeliveryDO} from ${JSON.stringify(projectPath('backend/worker.js'))};
import {evaluateBenchmarkCandidate} from ${JSON.stringify(projectPath('backend/scientific.js'))};
export default {async fetch(request,env,ctx){
  if(new URL(request.url).pathname==='/__upgrade_test/evaluate'){
    if(request.headers.get('authorization')!=='Bearer '+env.RESEARCH_SERVICE_TOKEN)return Response.json({error:'Unauthorized'},{status:401});
    try{const {contract,candidate,split}=await request.json();return Response.json(await evaluateBenchmarkCandidate({contract,candidate,split,authorizeHoldout:split==='holdout'}));}
    catch(error){return Response.json({error:error.message},{status:422});}
  }
  return runtime.fetch(request,env,ctx);
}};
`);
  const variants=[];
  for(const minify of [true,false]){
    const built=await buildBackendModules({entryPoint,minify});
    variants.push(createHash('sha256').update(built.script).digest('hex'));
    mf=new Miniflare(options({modules:built.modules,modulesRoot:built.modulesRoot}));
    const restored=await snapshot('historical');
    assert.deepEqual(restored.campaigns[0].scientificContract,originalContract,'An upgrade must not rewrite the old environment or scientific contract.');
    assert.equal(restored.campaigns[0].contractId,originalContractId,'Existing campaign labels must not be migrated during read.');
    const stored=restored.trials.find(trial=>trial.id===originalTrial.id);
    assert.equal(stored.candidate.digest,historicalPins.candidate);
    assert.equal(stored.scientificEvidence.digest,historicalPins.development);
    assert.equal(stored.scientificEvidence.observationDigest,historicalPins.observation);
    assert.deepEqual(stored.receipt,originalTrial.receipt);
    assert.deepEqual(stored.holdoutEvidence,originalHeldTrial.holdoutEvidence);
    for(const [split,expected] of [['development',historicalPins.development],['holdout',historicalPins.heldout]]){
      const repeated=await replay(originalContract,originalTrial.candidate,split);
      assert.equal(repeated.status,200,repeated.body.error);
      assert.equal(repeated.body.digest,expected,`${split} evidence must be byte-identical under minify=${minify}.`);
      assert.equal(repeated.body.contractDigest,historicalPins.contract);
      assert.equal(repeated.body.environmentDigest,PREVIOUS_HARNESS_DIGEST);
    }
    const capabilities=await api('/benchmarks');assert.equal(capabilities.status,200);
    assert.deepEqual(capabilities.body.benchmarks[0].environment,originalContract.environment,'Build layout must not change evaluator identity.');
    const replayedHoldout=await api('/campaigns/historical/commands',{action:'holdout',trialId:originalTrial.id,idempotencyKey:'old-heldout-evidence'});
    assert.equal(replayedHoldout.status,200);assert.equal(replayedHoldout.body.command.replayed,true);
    assert.equal((await api('/campaigns/historical/commands',{action:'step',idempotencyKey:`sealed-${minify}`})).status,409,'Upgrade must preserve the sealed holdout search lock.');

    if(minify){
      const firstAfterUpgrade=await runTrial('awaiting-first-run','first-run-after-upgrade');
      assert.deepEqual(firstAfterUpgrade.campaigns[0].scientificContract,awaitingContract);
      assert.equal(firstAfterUpgrade.trials[0].receipt.contractDigest,awaitingContract.digest);
      assert.equal(firstAfterUpgrade.trials[0].environmentDigest,PREVIOUS_HARNESS_DIGEST);
      const systemLinks={source:{repositoryId:'upgrade-fixture',revision:'a'.repeat(40),treeOid:'b'.repeat(40),manifestDigest:'sha256:'+'c'.repeat(64)}};
      const linked=await api('/campaigns/new-linked',{campaign:createBenchmarkCampaignInput({name:'New linked contract after upgrade',systemLinks,stop:{maxIterations:1,budgetUsd:2}})});
      assert.equal(linked.status,201,linked.body.error);
      const linkedContract=linked.body.state.campaigns[0].scientificContract;
      assert.equal(linkedContract.environment.harnessDigest,PREVIOUS_HARNESS_DIGEST);
      assert.equal(linkedContract.systemLinks.source.repositoryId,systemLinks.source.repositoryId);
      const linkedState=await runTrial('new-linked','linked-run-after-upgrade');
      assert.equal(linkedState.trials[0].receipt.systemLinksDigest,linkedContract.systemLinksDigest);
      assert.equal(linkedState.trials[0].scientificEvidence.contractDigest,linkedContract.digest);
      const forged=await createArtifact(SCIENTIFIC_SCHEMA,{...originalContract,environment:{...originalContract.environment,harnessDigest:'sha256:'+'0'.repeat(64)}});
      assert.equal((await replay(forged,originalTrial.candidate,'development')).status,422,'Unknown evaluator identities must remain rejected.');
    }
    await mf.dispose();mf=null;
  }
  assert.notEqual(variants[0],variants[1],'The test must actually change the Worker bundle layout.');
  assert.equal(externalRequests,0);
  console.log(JSON.stringify({ok:true,runtime:'workerd',fixtureSha256:PREVIOUS_RUNTIME_SHA256,harnessDigest:PREVIOUS_HARNESS_DIGEST,historicalPins,checks:['Exact deployed fixture provenance','Old completed and unevaluated contracts','Historical development and held-out digest replay','No scientific environment rewriting','Persisted receipts and sealed holdout lock','Old contract first execution after upgrade','New linked contract execution','Minified and unminified bundle identity stability','Unknown evaluator rejection'],externalRequests,compatibilityDate}));
}finally{try{await mf?.dispose();}finally{await rm(directory,{recursive:true,force:true});}}
