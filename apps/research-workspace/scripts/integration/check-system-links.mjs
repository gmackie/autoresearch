// Actual workerd/SQLite verification. Provider IDs below are isolated test
// fixtures, never live catalog records or evidence of an external deployment.
import assert from 'node:assert/strict';
import {rm} from 'node:fs/promises';
import {build} from 'esbuild';
import {buildBackendModules} from '../build-backend.mjs';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';
import {projectPath,tempDirectory,compatibilityDate,waitUntil} from './helpers.mjs';
import {createBenchmarkCampaignInput,hashArtifact} from '../../src/scientific-contract.js';
import {normalizeSystemLinks,systemLinksDigestInput} from '../../src/system-links.js';

const links=normalizeSystemLinks({
  kanbanger:{workspaceId:'workspace:fixture',projectId:'project:fixture',name:'Integration verification'},
  source:{repositoryId:'repo:fixture',repositoryName:'Isolated source fixture',revision:'a'.repeat(40),treeOid:'b'.repeat(40),manifestDigest:'sha256:'+'c'.repeat(64)},
  runway:{workspaceId:'delivery:fixture',planId:'plan:preview',planRevision:'sha256:'+'d'.repeat(64),environment:'preview'},
});
const directory=await tempDirectory('autoresearch-system-links-');
const token=crypto.randomUUID()+crypto.randomUUID();
const [backend,site]=await Promise.all([
  buildBackendModules(),
  build({entryPoints:[projectPath('worker/index.js')],bundle:true,write:false,format:'esm',platform:'browser'}),
]);
let externalRequests=0,mf,socket;
const options={...convertV4MiniflareOptions({resourcePersistencePath:directory,log:new Log(LogLevel.ERROR),workers:[
  {name:'site',modules:true,script:site.outputFiles[0].text,compatibilityDate,cf:false,bindings:{RESEARCH_SERVICE_TOKEN:token,RESEARCH_BACKEND_ORIGIN:'https://runtime.invalid'},outboundService:'runtime'},
  {name:'runtime',modules:backend.modules,modulesRoot:backend.modulesRoot,compatibilityDate,cf:false,bindings:{RESEARCH_SERVICE_TOKEN:token},durableObjects:{WORKSPACES:{className:'WorkspaceDO',useSQLite:true},CAMPAIGNS:{className:'CampaignDO',useSQLite:true},TRIALS:{className:'TrialDO',useSQLite:true},DELIVERIES:{className:'DeliveryDO',useSQLite:true}},outboundService:()=>{externalRequests++;return new Response('External requests disabled',{status:503});}},
]}),enableDevRegistry:false};
async function api(path,body,actor='link-owner',workspace){
  const response=await mf.dispatchFetch(`http://localhost/api/research${path}`,{method:body===undefined?'GET':'POST',headers:{'oai-authenticated-user-id':actor,origin:'http://localhost',...(workspace?{'x-research-workspace':workspace}:{}),...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:response.status,body:await response.json()};
}
try{
  mf=new Miniflare(options);
  const workspace=(await api('/workspace')).body.workspace.id;
  const definition=createBenchmarkCampaignInput({name:'Linked contract verification',systemLinks:links,stop:{maxIterations:1,budgetUsd:2}});
  const created=await api('/campaigns/linked',{campaign:definition});assert.equal(created.status,201,JSON.stringify(created.body));
  const campaign=created.body.state.campaigns[0],contractDigest=campaign.scientificContract.digest;
  assert.equal(campaign.contractId,contractDigest);assert.equal(campaign.contractVersion,1);
  const digest=await hashArtifact(systemLinksDigestInput(links));
  assert.deepEqual(campaign.systemLinks,links);assert.equal(campaign.project,'Integration verification');
  assert.equal(campaign.scientificContract.systemLinksDigest,digest);
  const linked=await api('/campaigns/linked/links');assert.equal(linked.status,200);assert.equal(linked.body.systemLinksDigest,digest);assert.equal(linked.body.contractBound,true);assert.equal(linked.body.referenceVerification,'unverified');assert.equal(linked.body.deploymentObservation,null);
  assert.ok(Object.values(linked.body.capabilities).every(provider=>provider.catalogAvailable===false));
  assert.equal((await api('/campaigns/linked/links',undefined,'different-user')).status,404);
  assert.equal((await api('/campaigns/linked/links',undefined,'different-user',workspace)).status,403);
  const invalid=createBenchmarkCampaignInput({name:'Invalid pin',systemLinks:{source:{repositoryId:'fixture',revision:'main'}}});
  assert.equal((await api('/campaigns/invalid-pin',{campaign:invalid})).status,422);
  const injected={...definition,systemLinks:{...links,source:{...links.source,verified:true}}};
  assert.equal((await api('/campaigns/injected',{campaign:injected})).status,422);
  const renamed={...campaign,systemLinks:{...links,kanbanger:{...links.kanbanger,name:'Renamed project'}}};
  const changed=await api('/campaigns/linked/commands',{action:'configure',contract:renamed,idempotencyKey:'rename-label'});
  assert.equal(changed.status,200,JSON.stringify(changed.body));assert.equal(changed.body.state.campaigns[0].scientificContract.digest,contractDigest);
  assert.equal(changed.body.state.campaigns[0].project,'Renamed project');
  for(const [provider,field,value] of [['kanbanger','projectId','project:elsewhere'],['source','revision','e'.repeat(40)],['runway','planRevision','sha256:'+'f'.repeat(64)],['runway','environment','production']]){
    const drift={...renamed,systemLinks:{...renamed.systemLinks,[provider]:{...renamed.systemLinks[provider],[field]:value}}};
    assert.equal((await api('/campaigns/linked/commands',{action:'configure',contract:drift,idempotencyKey:`drift-${provider}-${field}`})).status,409,`${provider}.${field} must remain pinned`);
  }
  const childLinks=normalizeSystemLinks({...links,source:{...links.source,revision:'9'.repeat(40)}});
  const forkDefinition={...definition,name:'Linked child verification',systemLinks:childLinks,parentCampaignId:'linked',parentContractId:'sha256:'+'0'.repeat(64),contractVersion:999,contractId:'client-claimed-contract'};
  const forked=await api('/campaigns/linked-child',{campaign:forkDefinition});assert.equal(forked.status,201,JSON.stringify(forked.body));
  const child=forked.body.state.campaigns[0];
  assert.equal(child.parentCampaignId,'linked');assert.equal(child.parentContractId,contractDigest);assert.equal(child.contractVersion,2);
  assert.equal(child.scientificContract.version,2);assert.equal(child.scientificContract.parentDigest,contractDigest);
  assert.equal(child.contractId,child.scientificContract.digest);assert.notEqual(child.contractId,contractDigest);
  assert.equal(child.systemLinks.source.revision,childLinks.source.revision);
  assert.equal(child.scientificContract.systemLinks.source.revision,childLinks.source.revision);
  assert.equal((await api('/campaigns/linked')).body.state.campaigns[0].scientificContract.digest,contractDigest);
  const replayFork=await api('/campaigns/linked-child',{campaign:{...forkDefinition,parentContractId:'another-client-claim',contractVersion:777}});
  assert.equal(replayFork.status,200);assert.equal(replayFork.body.state.campaigns[0].parentContractId,contractDigest);assert.equal(replayFork.body.state.campaigns[0].contractVersion,2);
  assert.equal((await api('/campaigns/self-parent',{campaign:{...definition,parentCampaignId:'self-parent'}})).status,422);
  assert.equal((await api('/campaigns/invalid-parent',{campaign:{...definition,parentCampaignId:'../linked'}})).status,422);
  assert.equal((await api('/campaigns/missing-parent-child',{campaign:{...definition,parentCampaignId:'missing-parent'}})).status,404);
  const foreignParent=await api('/campaigns/foreign-parent',{campaign:definition},'different-user');assert.equal(foreignParent.status,201);
  assert.equal((await api('/campaigns/foreign-parent-child',{campaign:{...definition,parentCampaignId:'foreign-parent'},workspaceId:foreignParent.body.state.workspaceId})).status,404);
  const response=await mf.dispatchFetch('http://localhost/api/research/workspace/stream',{headers:{'oai-authenticated-user-id':'link-owner',origin:'http://localhost',upgrade:'websocket'}});assert.equal(response.status,101);socket=response.webSocket;
  const frames=[];socket.addEventListener('message',event=>frames.push(JSON.parse(event.data)));socket.accept();
  assert.equal((await api('/campaigns/linked/commands',{action:'step',idempotencyKey:'linked-step'})).status,200);
  assert.equal((await api('/campaigns/linked-child/commands',{action:'step',idempotencyKey:'linked-child-step'})).status,200);
  let completed;await waitUntil(async()=>{completed=(await api('/campaigns/linked')).body.state;return completed.trials[0]?.phase==='completed';},'Linked measured evaluation did not complete',25000);
  assert.equal(completed.trials[0].receipt.contractDigest,contractDigest);
  assert.equal(completed.campaigns[0].systemLinks.source.revision,links.source.revision);
  let childCompleted;await waitUntil(async()=>{childCompleted=(await api('/campaigns/linked-child')).body.state;return childCompleted.trials[0]?.phase==='completed';},'Forked measured evaluation did not complete',25000);
  assert.equal(childCompleted.trials[0].mode,'measured');assert.equal(childCompleted.trials[0].synthetic,false);
  assert.equal(childCompleted.trials[0].receipt.contractDigest,child.scientificContract.digest);
  assert.equal(childCompleted.trials[0].receipt.systemLinksDigest,child.scientificContract.systemLinksDigest);
  assert.equal(childCompleted.campaigns[0].parentContractId,contractDigest);
  await waitUntil(()=>frames.some(frame=>JSON.stringify(frame).includes('Renamed project')),'Linked context did not arrive on workspace stream');
  const rpc=await mf.dispatchFetch('http://localhost/mcp',{method:'POST',headers:{'oai-authenticated-user-id':'link-owner','content-type':'application/json','mcp-protocol-version':'2026-07-28'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'research_get_system_links',arguments:{campaignId:'linked'}}})});
  const result=await rpc.json();assert.equal(result.result.structuredContent.systemLinksDigest,digest);assert.equal(result.result.structuredContent.contractDigest,contractDigest);
  socket.close();socket=null;await mf.dispose();mf=new Miniflare(options);
  const recovered=await api('/campaigns/linked/links');assert.equal(recovered.body.systemLinksDigest,digest);assert.equal(recovered.body.systemLinks.kanbanger.name,'Renamed project');
  assert.equal(recovered.body.contractDigest,contractDigest);assert.equal(externalRequests,0);
  const recoveredChild=(await api('/campaigns/linked-child')).body.state.campaigns[0];assert.equal(recoveredChild.parentCampaignId,'linked');assert.equal(recoveredChild.parentContractId,contractDigest);assert.equal(recoveredChild.contractVersion,2);assert.equal(recoveredChild.scientificContract.parentDigest,contractDigest);
  console.log(JSON.stringify({ok:true,runtime:'workerd',checks:['Project/repository/deployment persistence','Source revision and digest validation','Provider status honesty','Workspace isolation','Label corrections preserve scientific identity','Project/source/plan/environment drift blocked','Authoritative same-workspace fork ancestry','Spoofed versions and foreign parents rejected','Measured parent and child receipt binding','Live workspace projection','MCP linked-context read','SQLite process restart recovery'],externalRequests,compatibilityDate}));
}finally{socket?.close();try{await mf?.dispose();}finally{await rm(directory,{recursive:true,force:true});}}
