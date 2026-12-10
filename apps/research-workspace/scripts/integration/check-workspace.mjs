// Real workerd verification of authorization, durable workspace state and replay.
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { buildBackendModules } from '../build-backend.mjs';
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from 'miniflare';
import { projectPath, tempDirectory, compatibilityDate, waitUntil } from './helpers.mjs';
import { createBenchmarkCampaignInput } from '../../src/scientific-contract.js';
import { createDefaultGoalContract } from '../../src/goal-catalog.js';

const directory = await tempDirectory('autoresearch-workspace-');
const bundle = await buildBackendModules();
const token=crypto.randomUUID()+crypto.randomUUID();
const options={...convertV4MiniflareOptions({name:'workspace-test',modules:bundle.modules,modulesRoot:bundle.modulesRoot,compatibilityDate,cf:false,bindings:{RESEARCH_SERVICE_TOKEN:token},durableObjects:{DELIVERIES:{className:'DeliveryDO',useSQLite:true},WORKSPACES:{className:'WorkspaceDO',useSQLite:true},CAMPAIGNS:{className:'CampaignDO',useSQLite:true},TRIALS:{className:'TrialDO',useSQLite:true}},resourcePersistencePath:directory,log:new Log(LogLevel.ERROR),outboundService:()=>new Response('External requests disabled.',{status:503})}),enableDevRegistry:false};
let mf; const sockets=[];
async function api(actor,path,body,workspace){const response=await mf.dispatchFetch(`http://localhost/api${path}`,{method:body===undefined?'GET':'POST',headers:{authorization:`Bearer ${token}`,...(actor?{'x-research-actor':actor}:{}),...(workspace?{'x-research-workspace':workspace}:{}),...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:response.status,body:await response.json()};}
async function command(actor,action,record,key=crypto.randomUUID(),workspace){return api(actor,'/workspace/commands',{action,record,idempotencyKey:key},workspace);}
async function stream(actor,path,workspace){const r=await mf.dispatchFetch(`http://localhost/api${path}`,{headers:{authorization:`Bearer ${token}`,'x-research-actor':actor,...(workspace?{'x-research-workspace':workspace}:{}),upgrade:'websocket'}});assert.equal(r.status,101);const socket=r.webSocket,messages=[];let closed=false;socket.addEventListener('message',event=>messages.push(JSON.parse(event.data)));socket.addEventListener('close',()=>{closed=true;});socket.accept();sockets.push(socket);return{socket,messages,get closed(){return closed||socket.readyState>=2||messages.some(m=>m.type==='access.revoked');}};}
try{
 mf=new Miniflare(options);
 assert.equal((await api(null,'/workspace')).status,401,'missing actor fails closed');
 const a=await api('user-alice','/workspace'), b=await api('user-bob','/workspace');
 assert.equal(a.status,200);assert.equal(a.body.workspace.role,'owner');assert.notEqual(a.body.workspace.id,b.body.workspace.id);
 const aid=a.body.workspace.id;
 assert.equal((await api('user-bob','/workspace',undefined,aid)).status,403,'uninvited actor cannot select workspace');
 const contract=createDefaultGoalContract({name:'Scoped experiment',description:'Verify the durable workspace and authorization boundaries.'});contract.stop={...contract.stop,maxIterations:1,budgetUsd:2};
 const created=await api('user-alice','/campaigns/scoped',{campaign:contract});assert.equal(created.status,201,JSON.stringify(created.body));
 assert.equal((await api('user-bob','/campaigns/scoped')).status,404,'same public ID does not leak other workspace');
 await waitUntil(async()=>((await api('user-alice','/workspace')).body.state.campaigns||[]).some(c=>c.id==='scoped'),'Campaign projection did not persist');
 const live=await stream('user-alice','/workspace/stream');await waitUntil(()=>live.messages[0]?.type==='workspace.snapshot','Workspace snapshot missing');
 const draft={id:'draft-one',name:'Pinned draft',definition:{objectives:contract.objectives,systemLinks:{source:{repositoryId:' repo-draft '}}},expectedRevision:0};
 const saved=await command('user-alice','draft.save',draft,'save-draft');assert.equal(saved.status,200);assert.equal(saved.body.command.record.revision,1);
 assert.equal(saved.body.command.record.definition.systemLinks.source.repositoryId,'repo-draft','Partial draft references are normalized without inventing a revision');
 assert.equal(saved.body.command.record.definition.systemLinks.source.revision,undefined);
 for(const container of ['top','optimization','optimizationContract']) {
   const unsafe={systemLinks:{source:{repositoryId:'repo-draft',token:'test-forbidden-field'}}};
   const definition=container==='top'?unsafe:{[container]:unsafe};
   assert.equal((await command('user-alice','draft.save',{id:`invalid-${container}`,name:'Rejected credentials',definition},`invalid-${container}`)).status,422,'Credentials cannot hide in a draft context alias');
 }
 const duplicate=await command('user-alice','draft.save',draft,'save-draft');assert.equal(duplicate.body.command.replayed,true);assert.equal(duplicate.body.command.record.revision,1);
 assert.equal((await command('user-alice','draft.save',{...draft,name:'Changed'},'save-draft')).status,409,'idempotency payload conflict');
 assert.equal((await command('user-alice','draft.save',{...draft,name:'Changed'},'other-key')).status,409,'optimistic revision conflict');
 await waitUntil(()=>live.messages.some(m=>m.event?.type==='draft.save'),'Workspace live event missing');
 const cursor=live.messages.find(m=>m.event?.type==='draft.save').cursor;
 const replay=await stream('user-alice',`/workspace/stream?cursor=${cursor-1}`);await waitUntil(()=>replay.messages.some(m=>m.type==='workspace.ready'),'Workspace replay did not finish');assert.equal(replay.messages.filter(m=>m.event?.type==='draft.save').length,1);
 assert.equal((await command('user-alice','member.set',{subject:'user-bob',role:'viewer'})).status,200);
 assert.equal((await api('user-bob','/workspace',undefined,aid)).status,200);
 assert.equal((await api('user-bob','/campaigns/scoped',undefined,aid)).status,200);
 assert.equal((await command('user-bob','draft.save',{...draft,id:'bob-draft'},undefined,aid)).status,403,'viewer cannot write');
 const bobStream=await stream('user-bob','/workspace/stream',aid);await waitUntil(()=>bobStream.messages.length>0,'Viewer stream missing');
 const bobCampaign=await stream('user-bob','/campaigns/scoped/stream',aid);await waitUntil(()=>bobCampaign.messages.length>0,'Viewer campaign stream missing');
 assert.equal((await command('user-alice','member.remove',{subject:'user-bob'})).status,200);
 await waitUntil(()=>bobStream.closed,'Revoked workspace stream stayed open');
 bobCampaign.socket.send(JSON.stringify({type:'ping'}));await waitUntil(()=>bobCampaign.closed,'Revoked campaign stream accepted messages');
 assert.equal((await api('user-bob','/campaigns/scoped',undefined,aid)).status,403);
 assert.equal((await command('user-alice','member.remove',{subject:'user-alice'})).status,409,'owner cannot be removed');
 const imported={id:'review-fixture-try-0001',campaign:'review-fixture',seq:1,phase:'completed',score:80,metrics:{task_quality:80,permissions_preserved:true,harness_immutable:true},cost:0,critical:0,regressions:0,holdout:'pending',revision:'fixture-revision'};
 assert.equal((await api('user-alice','/campaigns/review-fixture',{campaign:contract,trials:[imported]})).status,201);
 const foreign=await api('user-alice','/campaigns/foreign-import',{campaign:contract,trials:[{...imported,campaign:'foreign-import'}]});assert.equal(foreign.status,201);
 assert.equal(foreign.body.state.trials[0].id,'foreign-import-try-0001');assert.equal(foreign.body.state.trials[0].importedSourceId,imported.id,'colliding imported ID preserved only as provenance');
 const forged=await api('user-alice','/campaigns/forged',{campaign:contract,trials:[{...imported,campaign:'forged',mode:'measured',receipt:{source:'owned-pinned-evaluator'},scientificEvidence:{digest:'sha256:'+('0'.repeat(64))},candidate:{digest:'sha256:'+('1'.repeat(64))}}]});assert.equal(forged.status,201);assert.equal(forged.body.state.trials[0].mode,'synthetic');assert.equal(forged.body.state.trials[0].receipt,undefined);assert.equal(forged.body.state.trials[0].scientificEvidence,undefined);
 assert.equal((await command('user-alice','review.request',{campaignId:'review-fixture',trialId:imported.id})).status,200);
 assert.equal((await command('user-alice','review.record',{campaignId:'review-fixture',trialId:imported.id,decision:'approved',note:'Cannot bypass the held-out gate.'})).status,409);
 assert.equal((await command('user-alice','review.record',{campaignId:'review-fixture',trialId:imported.id,decision:'rejected',note:'Keep the baseline until independent evaluation.'})).status,200);
 const systemLinks={kanbanger:{workspaceId:'project-workspace',projectId:'project-one',name:'Project label'},source:{repositoryId:'repo-workspace',revision:'1'.repeat(40),treeOid:'2'.repeat(40),manifestDigest:'sha256:'+('3'.repeat(64)),repositoryName:'Repository label'},runway:{workspaceId:'runway-workspace',planId:'preview-plan',planRevision:'sha256:'+('4'.repeat(64))}};
 const measured=createBenchmarkCampaignInput({name:'Measured workspace verification',systemLinks,stop:{maxIterations:3,budgetUsd:2},swarm:{mode:'parallel',agents:2,maxInFlight:2}});
 const createdMeasured=await api('user-alice','/campaigns/measured',{campaign:measured});assert.equal(createdMeasured.status,201,JSON.stringify(createdMeasured.body));
 assert.ok(createdMeasured.body.state.campaigns[0].scientificContract.digest.startsWith('sha256:'));
 assert.equal(createdMeasured.body.state.campaigns[0].scientificContract.systemLinks.source.revision,systemLinks.source.revision);
 assert.equal(createdMeasured.body.state.campaigns[0].scientificContract.systemLinks.source.repositoryName,undefined);
 const changedScientific=structuredClone(createdMeasured.body.state.campaigns[0]);changedScientific.objectives[0].direction='minimize';changedScientific.optimization.objectives[0].direction='minimize';
 assert.equal((await api('user-alice','/campaigns/measured/commands',{action:'configure',contract:changedScientific,idempotencyKey:'drift-contract'})).status,409,'scientific pins cannot drift before first evidence');
 const changedSource=structuredClone(createdMeasured.body.state.campaigns[0]);changedSource.systemLinks.source.revision='5'.repeat(40);changedSource.optimization.systemLinks.source.revision='5'.repeat(40);
 assert.equal((await api('user-alice','/campaigns/measured/commands',{action:'configure',contract:changedSource,idempotencyKey:'drift-source'})).status,409,'Source revisions cannot change behind an existing scientific contract');
 const changedPolicy=structuredClone(createdMeasured.body.state.campaigns[0]);changedPolicy.stop.budgetUsd=3;changedPolicy.optimization.stop.budgetUsd=3;
 const configured=await api('user-alice','/campaigns/measured/commands',{action:'configure',contract:changedPolicy,idempotencyKey:'policy-revision'});assert.equal(configured.status,200,JSON.stringify(configured.body));
 assert.equal(configured.body.state.campaigns[0].scientificContract.digest,createdMeasured.body.state.campaigns[0].scientificContract.digest);
 assert.equal((await api('user-alice','/campaigns/measured/commands',{action:'start',idempotencyKey:'start-measured'})).status,200);
 let measuredState;await waitUntil(async()=>{measuredState=(await api('user-alice','/campaigns/measured')).body.state;return measuredState.trials.length===3&&measuredState.trials.every(t=>['completed','failed'].includes(t.phase));},'Real benchmark did not settle',30000);
 assert.ok(measuredState.trials.every(t=>t.phase==='completed'),JSON.stringify(measuredState.trials.map(t=>({phase:t.phase,reason:t.rationale}))));
 assert.ok(measuredState.trials.every(t=>t.mode==='measured'&&t.observations.length>0&&t.receipt.source==='owned-pinned-evaluator'&&t.usageSettlement.platformCompute==='unpriced')); 
 assert.equal(measuredState.campaigns[0].spent,0);assert.equal(measuredState.campaigns[0].reservedUsd,0);
 const selected=measuredState.trials.find(t=>t.seq===1&&t.eligible);
 assert.ok(selected,'A valid measured candidate is available');
 const detail=await api('user-alice',`/campaigns/measured/trials/${selected.id}`);assert.equal(detail.body.trial.candidate.digest,selected.candidate.digest);
 const heldout=await api('user-alice','/campaigns/measured/commands',{action:'holdout',trialId:selected.id,idempotencyKey:'release-holdout'});assert.equal(heldout.status,200,JSON.stringify(heldout.body));
 assert.equal(heldout.body.state.campaigns[0].holdoutTrialId,selected.id);assert.ok(heldout.body.state.trials.find(t=>t.id===selected.id).holdoutEvidence.observations.every(r=>r.split==='holdout'));
 assert.equal((await api('user-alice','/campaigns/measured/commands',{action:'step',idempotencyKey:'after-holdout'})).status,409,'Released holdout cannot feed further adaptive search');
 const handoffRecord={campaignId:'measured',trialId:selected.id,target:'verify'};
 assert.equal((await command('user-alice','handoff.request',handoffRecord,'unapproved-handoff')).status,409,'Unapproved candidates cannot dispatch');
 const heldoutTrial=heldout.body.state.trials.find(t=>t.id===selected.id);
 assert.equal(heldoutTrial.holdout,'passed','The pinned first-candidate fixture passes holdout');
 {
   const approved=await command('user-alice','review.record',{campaignId:'measured',trialId:selected.id,decision:'approved',note:'Pinned candidate and sealed evidence reviewed.'});assert.equal(approved.status,200,JSON.stringify(approved.body));
   assert.equal(approved.body.command.record.systemLinksDigest,createdMeasured.body.state.campaigns[0].scientificContract.systemLinksDigest);
   const injected=await command('user-alice','handoff.request',{...handoffRecord,systemLinks:{source:{repositoryId:'different-repo',revision:'f'.repeat(40)}}},'injected-context');assert.equal(injected.status,422,'Request context cannot replace the approved campaign pins');
   const handoff=await command('user-alice','handoff.request',handoffRecord,'exact-handoff');assert.equal(handoff.status,200,JSON.stringify(handoff.body));
   const handoffId=handoff.body.command.record.id;
   await waitUntil(async()=>{const s=(await api('user-alice','/workspace')).body.state;return s.handoffs.some(h=>h.id===handoffId&&h.status==='blocked');},'Unavailable handoff did not project its blocked state');
   const details=await api('user-alice',`/handoffs/${handoffId}`);assert.equal(details.body.handoff.status,'blocked');assert.equal(details.body.handoff.candidateDigest,selected.candidate.digest);assert.equal(details.body.handoff.productionDeployAuthorized,false);
   assert.equal(details.body.handoff.systemLinksDigest,createdMeasured.body.state.campaigns[0].scientificContract.systemLinksDigest);
   for(const target of ['source','runway']) {
     const linkedHandoff=await command('user-alice','handoff.request',{...handoffRecord,target},`linked-${target}`);assert.equal(linkedHandoff.status,200,JSON.stringify(linkedHandoff.body));
     const linkedId=linkedHandoff.body.command.record.id;
     await waitUntil(async()=>{const entry=(await api('user-alice',`/handoffs/${linkedId}`));return entry.status===200&&entry.body.handoff.status==='blocked';},'A disconnected target must remain blocked');
     const pinned=await api('user-alice',`/handoffs/${linkedId}`);assert.equal(pinned.body.handoff.target,target);assert.equal(pinned.body.handoff.systemLinks.source.revision,systemLinks.source.revision);assert.equal(pinned.body.handoff.systemLinks.runway.planRevision,systemLinks.runway.planRevision);
   }
   assert.equal((await api('user-bob',`/handoffs/${handoffId}`)).status,404,'Handoff is scoped to its workspace');
 }
 const replayHoldout=await api('user-alice','/campaigns/measured/commands',{action:'holdout',trialId:selected.id,idempotencyKey:'release-holdout'});assert.equal(replayHoldout.body.command.replayed,true);
 const privateDataset={schema:'autoresearch.retrieval-dataset.v1',id:'owned-custom-data',version:1,documents:[{id:'proof',title:'Proof',text:'alpha beta omega evidence',tenant:'public'}],splits:{development:[{id:'custom-dev',query:'alpha proof',tenant:'team',relevant:['proof'],critical:true}],selection:[{id:'custom-selection',query:'beta proof',tenant:'team',relevant:['proof'],critical:true}],holdout:[{id:'custom-heldout',query:'omega sealed secret',tenant:'team',relevant:['proof'],critical:true}]}};
 const registered=await command('user-alice','dataset.save',{id:'dataset-custom',name:'Private custom evaluation',manifest:privateDataset,expectedRevision:0},'register-dataset');assert.equal(registered.status,200,JSON.stringify(registered.body));
 assert.equal(registered.body.command.record.executable,true);assert.ok(registered.body.command.record.manifest.digest.startsWith('sha256:'));assert.equal(JSON.stringify(registered.body).includes('omega sealed secret'),false,'Workspace snapshots and command acknowledgements do not disclose held-out inputs');
 const customInput=createBenchmarkCampaignInput({name:'Custom dataset execution',datasetId:'dataset-custom',stop:{maxIterations:1,budgetUsd:1}});
 const custom=await api('user-alice','/campaigns/custom-data',{campaign:customInput});assert.equal(custom.status,201,JSON.stringify(custom.body));assert.equal(custom.body.state.campaigns[0].scientificContract.dataset.digest,registered.body.command.record.manifest.digest);assert.equal(custom.body.state.campaigns[0].cases,1);
 assert.equal((await api('user-bob','/campaigns/cannot-read-dataset',{campaign:customInput})).status,404,'Dataset reference is scoped to authorized workspace');
 await api('user-alice','/campaigns/custom-data/commands',{action:'step',idempotencyKey:'custom-step'});
 let customState;await waitUntil(async()=>{customState=(await api('user-alice','/campaigns/custom-data')).body.state;return customState.trials[0]?.phase==='completed';},'Custom dataset evaluation did not complete',15000);
 assert.equal(customState.trials[0].caseScores[0].id,'custom-dev');assert.equal(JSON.stringify(customState).includes('omega sealed secret'),false,'Public campaign evidence does not expose held-out query inputs');
 const before=await api('user-alice','/workspace');assert.equal(before.body.state.reviews[imported.id].decision,'rejected');
 const audit=await api('user-alice','/workspace/audit');assert.ok(audit.body.events.some(e=>e.type==='review.record'));
 for(const socket of sockets)try{socket.close();}catch{}
 await mf.dispose();mf=new Miniflare(options);
 const restored=await api('user-alice','/workspace');assert.equal(restored.body.state.drafts[0].name,'Pinned draft');assert.equal(restored.body.state.drafts[0].definition.systemLinks.source.repositoryId,'repo-draft');assert.equal(restored.body.state.reviews[imported.id].note,'Keep the baseline until independent evaluation.');assert.ok(restored.body.cursor>=before.body.cursor);
 assert.equal((await command('user-alice','draft.save',draft,'save-draft')).body.command.replayed,true,'acknowledgement survives process restart');
 console.log(JSON.stringify({ok:true,checks:['actor required','personal isolation','workspace authorization','campaign namespace isolation','durable projection','WebSocket snapshots and replay','idempotency and conflict','optimistic revisions','viewer read-only','membership revocation on both stream types','owner preservation','review gates','durable decisions and audit','process restart','actual benchmark execution','pinned evidence and runner receipts','sealed holdout','holdout search lock','scientific configure immutability','approved exact-digest handoff','unconfigured target blocked','handoff tenant isolation','server-validated executable datasets','sealed dataset manifests','custom dataset execution'],workspaceEvents:live.messages.length,externalRequests:'disabled',compatibilityDate}));
}finally{for(const socket of sockets)try{socket.close();}catch{}try{await mf?.dispose();}finally{await rm(directory,{recursive:true,force:true});}}
