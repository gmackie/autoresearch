// Actual Durable Object persistence and search transitions. No external runner traffic.
import assert from 'node:assert/strict';
import {rm} from 'node:fs/promises';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';
import {buildBackendModules} from '../build-backend.mjs';
import {tempDirectory,compatibilityDate,waitUntil} from './helpers.mjs';
import {createBenchmarkCampaignInput,hashArtifact} from '../../src/scientific-contract.js';
import {normalizeSearchPolicy} from '../../src/search-policy.js';

const directory=await tempDirectory('autoresearch-search-'),backend=await buildBackendModules(),token=crypto.randomUUID()+crypto.randomUUID();
let mf,externalRequests=0,socket;
const options={...convertV4MiniflareOptions({name:'search-test',modules:backend.modules,modulesRoot:backend.modulesRoot,compatibilityDate,cf:false,bindings:{RESEARCH_SERVICE_TOKEN:token},durableObjects:{WORKSPACES:{className:'WorkspaceDO',useSQLite:true},CAMPAIGNS:{className:'CampaignDO',useSQLite:true},TRIALS:{className:'TrialDO',useSQLite:true},DELIVERIES:{className:'DeliveryDO',useSQLite:true}},resourcePersistencePath:directory,log:new Log(LogLevel.ERROR),outboundService:()=>{externalRequests++;return new Response('External requests disabled',{status:503});}}),enableDevRegistry:false};
async function api(path,body,actor='search-owner'){
 const r=await mf.dispatchFetch(`http://localhost/api${path}`,{method:body===undefined?'GET':'POST',headers:{authorization:`Bearer ${token}`,'x-research-actor':actor,...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return{status:r.status,body:await r.json()};
}
async function step(id,key){const r=await api(`/campaigns/${id}/commands`,{action:'step',idempotencyKey:key});assert.equal(r.status,200,JSON.stringify(r.body));return r;}
async function completed(id,count){let state;await waitUntil(async()=>{state=(await api(`/campaigns/${id}`)).body.state;return state.trials.length===count&&state.trials.every(t=>['completed','failed','cancelled'].includes(t.phase));},`Measured search ${id} did not settle`,25000);assert.ok(state.trials.every(t=>t.phase==='completed'),JSON.stringify(state.trials.map(t=>({phase:t.phase,reason:t.rationale}))));return state;}
try{
 mf=new Miniflare(options);
 const input=createBenchmarkCampaignInput({name:'Durable best-of-N',search:normalizeSearchPolicy({method:'best-of-n',batchSize:3,seed:2}),stop:{maxIterations:6,budgetUsd:2},swarm:{mode:'solo',agents:1,maxInFlight:1}});
 const made=await api('/campaigns/cohort',{campaign:input});assert.equal(made.status,201,JSON.stringify(made.body));
 const policyDigest=await hashArtifact(input.search);assert.equal(made.body.state.campaigns[0].scientificContract.searchPolicyDigest,policyDigest);
 const response=await mf.dispatchFetch('http://localhost/api/campaigns/cohort/stream',{headers:{authorization:`Bearer ${token}`,'x-research-actor':'search-owner',upgrade:'websocket'}});assert.equal(response.status,101);socket=response.webSocket;const frames=[];socket.addEventListener('message',event=>frames.push(JSON.parse(event.data)));socket.accept();
 await step('cohort','cohort-first');let state=await completed('cohort',1);
 assert.equal(state.trials[0].selectionPending,true);assert.equal(state.campaigns[0].bestTrialId,null);
 assert.equal((await api('/campaigns/cohort/commands',{action:'holdout',trialId:state.trials[0].id,idempotencyKey:'pending-holdout'})).status,409);
 assert.equal((await api('/workspace/commands',{action:'review.request',record:{campaignId:'cohort',trialId:state.trials[0].id},idempotencyKey:'pending-review'})).status,409);
 assert.equal(state.trials[0].receipt.searchPolicyDigest,policyDigest);assert.equal(state.trials[0].receipt.searchStepDigest,await hashArtifact(state.trials[0].search));
 await waitUntil(()=>frames.some(frame=>frame.patch?.trials?.some(t=>t.selectionPending===true)),'Pending cohort evidence did not arrive live');
 const first=structuredClone(state.trials[0]);socket.close();socket=null;await mf.dispose();mf=new Miniflare(options);
 state=(await api('/campaigns/cohort')).body.state;assert.deepEqual(state.trials[0].search,first.search);assert.equal(state.trials[0].digest,first.digest);assert.equal(state.trials[0].selectionPending,true);
 const replay=await step('cohort','cohort-first');assert.equal(replay.body.command.replayed,true);assert.equal(replay.body.state.trials.length,1);
 await step('cohort','cohort-second');state=await completed('cohort',2);assert.equal(state.trials[1].search.cohortId,first.search.cohortId);assert.equal(state.trials[1].parent,first.parent);assert.equal(state.campaigns[0].bestTrialId,null);
 await step('cohort','cohort-third');state=await completed('cohort',3);assert.ok(state.trials.every(t=>t.selectionPending===false));assert.ok(state.trials.every(t=>t.searchResolution.admitted===3));assert.equal(new Set(state.trials.map(t=>t.parent)).size,1);assert.equal(state.campaigns[0].spent,0);assert.equal(state.campaigns[0].reservedUsd,0);
 const drift={...state.campaigns[0],search:normalizeSearchPolicy({method:'beam'})};assert.equal((await api('/campaigns/cohort/commands',{action:'configure',contract:drift,idempotencyKey:'policy-drift'})).status,409);
 assert.equal((await api('/campaigns/cohort',undefined,'different-user')).status,404);
 const dataset={schema:'autoresearch.retrieval-dataset.v1',id:'restart-plateau',version:1,documents:[{id:'one',title:'Evidence',text:'alpha beta gamma',tenant:'public'}],splits:{development:[{id:'dev-one',query:'alpha',tenant:'test',relevant:['one'],critical:true}],selection:[{id:'select-one',query:'beta',tenant:'test',relevant:['one'],critical:true}],holdout:[{id:'holdout-one',query:'gamma',tenant:'test',relevant:['one'],critical:true}]}};
 const registered=await api('/workspace/commands',{action:'dataset.save',idempotencyKey:'plateau-dataset',record:{id:'plateau-dataset',name:'Constant recall test fixture',manifest:dataset,expectedRevision:0}});assert.equal(registered.status,200,JSON.stringify(registered.body));
 const restart=createBenchmarkCampaignInput({name:'Durable random restart',datasetId:'plateau-dataset',search:normalizeSearchPolicy({method:'random-restart',restartAfter:1,seed:3}),objectives:[{id:'recall',label:'Recall',metric:'task_quality',unit:'points',direction:'maximize',target:null,priority:'primary',rank:1}],selectionStrategy:'single',stop:{maxIterations:3,budgetUsd:2},swarm:{mode:'solo',agents:1,maxInFlight:1}});
 const createdRestart=await api('/campaigns/restart',{campaign:restart});assert.equal(createdRestart.status,201,JSON.stringify(createdRestart.body));
 await step('restart','restart-first');const old=await completed('restart',1);assert.equal(old.trials[0].search.restarted,false);assert.equal(old.campaigns[0].bestTrialId,null);
 await mf.dispose();mf=new Miniflare(options);await step('restart','restart-second');const next=await completed('restart',2);
 assert.equal(next.trials[1].search.restarted,true);assert.equal(next.trials[1].parent,'baseline');assert.equal(next.trials[1].search.operator.kind,'sample');assert.notEqual(next.trials[1].search.trajectoryId,next.trials[0].search.trajectoryId);assert.equal(next.campaigns[0].bestTrialId,null);
 assert.equal(next.trials[1].checkpoint.searchStepDigest,next.trials[1].receipt.searchStepDigest);assert.equal(externalRequests,0);
 console.log(JSON.stringify({ok:true,runtime:'workerd',checks:['Actual measured search policy binding','Frozen-parent group barrier','Pending group blocks holdout and review','Live pending-result projection','SQLite recovery of partial cohort','Idempotent admission replay after restart','Group finalization and financial accounting','Pinned policy edits rejected','Workspace isolation','Random-restart trajectory recovery','Assignment/receipt/checkpoint operator identity'],externalRequests,compatibilityDate}));
}finally{socket?.close();try{await mf?.dispose();}finally{await rm(directory,{recursive:true,force:true});}}
