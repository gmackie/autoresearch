// Real DO orchestration + Worker Loader execution, recovery and authorization.
// Provider references are fixtures. No actual external Source/Runway call occurs.
import assert from 'node:assert/strict';
import {rm,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';
import {buildBackendModules,tempDirectory,compatibilityDate,waitUntil,projectPath} from './helpers.mjs';
import {OWNED_IMPROVEMENT_SOURCE,OWNED_BASELINE_SOURCE,OWNED_WORKLOAD} from '../../runner/owned-fixtures.js';
import {repositoryTreeIdentity,createRepositorySnapshot} from '../../src/repository-contract.js';

const directory=await tempDirectory('autoresearch-repository-runtime-'),token=crypto.randomUUID()+crypto.randomUUID();
// A test-only scheduling seam delays the first handoff acknowledgement. Actual
// repository/evaluator/delivery classes, SQLite and receipts remain unchanged.
const entrypoint=join(directory,'entrypoint.mjs');
await writeFile(entrypoint,`import worker,{RepositoryCampaignDO as ActualCampaign,DeliveryDO as ActualDelivery} from ${JSON.stringify(projectPath('backend/worker.js'))};
export {WorkspaceDO,CampaignDO,TrialDO,RepositoryTrialDO} from ${JSON.stringify(projectPath('backend/worker.js'))};
export class RepositoryCampaignDO extends ActualCampaign {
 async handoff(){if(this.read('state')?.handoffPending&&!this.read('test-first-handoff-delayed')){this.write('test-first-handoff-delayed',true);await new Promise(resolve=>setTimeout(resolve,500));}return super.handoff();}
}
export class DeliveryDO extends ActualDelivery {
 async fetch(request){const response=await super.fetch(request);if(new URL(request.url).pathname==='/reconcile'&&response.ok){const body=await response.json();return Response.json({...body,handoff:{...body.handoff,intentDigest:'sha256:'+'0'.repeat(64)}},{status:response.status});}return response;}
}
export default worker;`);
const backend=await buildBackendModules({entryPoint:entrypoint});
let mf,externalRequests=0;const sockets=[],checks=[];
let qualifiedSource=null;
const record=name=>checks.push(name);
const options={...convertV4MiniflareOptions({name:'repository-runtime-test',modules:backend.modules,modulesRoot:backend.modulesRoot,compatibilityDate,cf:false,bindings:{RESEARCH_SERVICE_TOKEN:token,REPOSITORY_COMPATIBILITY_DATE:compatibilityDate},workerLoaders:{REPOSITORY_LOADER:{}},durableObjects:{WORKSPACES:{className:'WorkspaceDO',useSQLite:true},CAMPAIGNS:{className:'CampaignDO',useSQLite:true},TRIALS:{className:'TrialDO',useSQLite:true},DELIVERIES:{className:'DeliveryDO',useSQLite:true},REPOSITORY_CAMPAIGNS:{className:'RepositoryCampaignDO',useSQLite:true},REPOSITORY_TRIALS:{className:'RepositoryTrialDO',useSQLite:true}},resourcePersistencePath:directory,log:new Log(LogLevel.ERROR),outboundService:()=>{externalRequests++;return new Response('External requests disabled',{status:503});}}),enableDevRegistry:false};
async function api(path,body,actor='repo-owner',workspace){
 const response=await mf.dispatchFetch(`http://localhost/api${path}`,{method:body===undefined?'GET':'POST',headers:{authorization:`Bearer ${token}`,...(actor?{'x-research-actor':actor}:{}),...(workspace?{'x-research-workspace':workspace}:{}),...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return {status:response.status,body:await response.json()};
}
const action=(id,name,{key=`${id}-${name}`,candidateId,actor,workspace,extra={}}={})=>api(`/repository/runs/${id}/actions`,{action:name,idempotencyKey:key,...(candidateId?{candidateId}:{}),...extra},actor,workspace);
async function runState(id){const response=await api(`/repository/runs/${id}`);assert.equal(response.status,200,JSON.stringify(response.body));return response.body.run;}
async function waitRun(id,predicate,message,timeout=30000){let run;await waitUntil(async()=>{run=await runState(id);return predicate(run);},message,timeout);return run;}
async function stream(id,actor='repo-owner',workspace,cursor=0){
 const response=await mf.dispatchFetch(`http://localhost/api/repository/runs/${id}/stream?cursor=${cursor}`,{headers:{authorization:`Bearer ${token}`,'x-research-actor':actor,...(workspace?{'x-research-workspace':workspace}:{}),upgrade:'websocket'}});
 assert.equal(response.status,101);const socket=response.webSocket,messages=[];let closed=false;
 socket.addEventListener('message',event=>messages.push(JSON.parse(event.data)));socket.addEventListener('close',()=>{closed=true;});socket.accept();sockets.push(socket);
 return{socket,messages,get closed(){return closed||socket.readyState>=2||messages.some(row=>row.type==='access.revoked');}};
}
const member=(subject,role)=>api('/workspace/commands',{action:'member.set',idempotencyKey:`member-${subject}-${role}`,record:{subject,role}});
const links={kanbanger:{workspaceId:'fixture-project-space',projectId:'fixture-project'},runway:{workspaceId:'fixture-runway-space',planId:'fixture-plan',planRevision:'sha256:'+'a'.repeat(64)}};
async function prepare(example,key,name=example.name){const result=await api('/repository/runs',{name,input:example.input,idempotencyKey:key});assert.equal(result.status,201,JSON.stringify(result.body));return result.body.run;}
try{
 mf=new Miniflare(options);
 assert.equal((await api('/repository/runs',undefined,null)).status,401);
 const workspace=(await api('/workspace')).body.workspace.id;
 const capabilities=(await api('/repository/capabilities')).body.capabilities;
 assert.equal(capabilities.configured,true);assert.equal(capabilities.profiles[0].id,'workerd-module-v1');
 const example=(await api('/repository/example')).body;
 if(process.env.REPOSITORY_QUALIFICATION_SOURCE){
  const supplied=JSON.parse(await readFile(process.env.REPOSITORY_QUALIFICATION_SOURCE,'utf8'));
  qualifiedSource=supplied.source??supplied.snapshot??supplied;
  assert.equal(qualifiedSource.schema,'autoresearch.repository-snapshot.v1','Qualification input must be a verified complete repository snapshot');
  example.input.source=qualifiedSource;
 }
 example.input.definition.systemLinks=links;
 // A deliberately slower incorrect peer makes the unresolved cohort observable.
 example.input.domain.coordinates[0].alternatives[0].content="export async function normalizeTag(value){await new Promise(resolve=>setTimeout(resolve,150));return String(value).trim().replace(/\\s+/g,'-');}\n";
 const prepared=await prepare(example,'prepare-main');const id=prepared.id;
 assert.equal(prepared.status,'prepared');assert.equal(prepared.statistics.admitted,0);
 assert.equal(prepared.candidates[0].measured,false);
 const repeated=await api('/repository/runs',{name:example.name,input:example.input,idempotencyKey:'prepare-main'});
 assert.equal(repeated.status,200);assert.equal(repeated.body.replayed,true);assert.equal(repeated.body.run.id,id);
 assert.equal((await api('/repository/runs',{name:'Changed payload',input:example.input,idempotencyKey:'prepare-main'})).status,409);
 assert.equal((await api(`/repository/runs/${id}`,undefined,'foreign-user')).status,404);
 assert.equal((await api(`/repository/runs/${id}`,undefined,'foreign-user',workspace)).status,403);
 assert.equal(JSON.stringify(prepared).includes('ÉCOLE'),false);
 record('Preparation validates immutable inputs without execution; replay and workspace boundaries hold');

 const invalid=structuredClone(example.input);invalid.source.files[0].content+='tampered';
 assert.equal((await api('/repository/runs',{name:'Invalid source',input:invalid,idempotencyKey:'tampered-source'})).status,400);
 const missing=structuredClone(example.input);missing.profileId='browser-not-installed';
 assert.equal((await api('/repository/runs',{name:'Unavailable evaluator',input:missing,idempotencyKey:'missing-profile'})).status,422);
 assert.equal((await action(id,'start')).status,409);
 assert.equal((await action(id,'approve',{candidateId:'baseline'})).status,409);
 record('Source tampering, absent profiles and premature execution/review are rejected');

 assert.equal((await action(id,'baseline')).status,200);
 const replayBaseline=await action(id,'baseline');assert.equal(replayBaseline.status,200);assert.equal(replayBaseline.body.replayed,true);
 const baselineRun=await waitRun(id,run=>run.candidates[0].status==='completed','Repository baseline did not execute');
 assert.equal(baselineRun.candidates[0].eligible,true,JSON.stringify(baselineRun.candidates[0]));
 assert.equal(baselineRun.candidates[0].metrics.test_failures,0);
 assert.equal(baselineRun.candidates[0].commandCount,9);
 assert.equal((await api(`/repository/runs/${id}/trials/baseline`)).body.evaluation.result.commandReceipts.length,9);
 const baselineDigest=baselineRun.candidates[0].receipt.digest;
 record('Baseline executes through actual TrialDO, Worker Loader and independent command receipts');

 const live=await stream(id);await waitUntil(()=>live.messages.some(row=>row.type==='repository.snapshot'),'Repository stream snapshot missing');
 const started=await action(id,'start');assert.equal(started.status,200,JSON.stringify(started.body));
 const partial=await waitRun(id,run=>run.candidates.some(row=>row.id!=='baseline'&&row.status==='completed'&&row.selectionPending),'Partial comparison group was not observable');
 const unfinished=partial.candidates.find(row=>row.id!=='baseline'&&row.status==='completed');
 assert.equal(unfinished.selectionPending,true);
 assert.equal((await action(id,'validate',{key:'premature-validation',candidateId:unfinished.id})).status,409);
 const finished=await waitRun(id,run=>run.status==='completed'&&run.statistics.active===0&&run.candidates.slice(1).every(row=>!row.selectionPending),'Repository comparison group did not finish');
 assert.equal(finished.statistics.admitted,2);
 const eligible=finished.candidates.find(row=>row.id===finished.selectedCandidateId),rejected=finished.candidates.find(row=>row.id!=='baseline'&&row.id!==finished.selectedCandidateId);
 assert.ok(eligible&&eligible.eligible);assert.equal(eligible.metrics.test_failures,0);
 assert.ok(eligible.metrics.initial_js_gzip_bytes<finished.candidates[0].metrics.initial_js_gzip_bytes);
 assert.equal(rejected.eligible,false);assert.ok(rejected.metrics.test_failures>0);
 assert.ok(live.messages.some(row=>row.event?.type==='trial.progress'));
 const events=(await api(`/repository/runs/${id}/events?cursor=0`)).body;
 assert.ok(events.events.some(row=>row.type==='search.group-resolved'));
 assert.equal(new Set(events.events.map(row=>row.cursor)).size,events.events.length);
 const replay=(await api(`/repository/runs/${id}/events?cursor=${events.events.at(-2).cursor}`)).body;
 assert.equal(replay.events.length,1);
 record('Parallel comparison retains pending barriers, streams real progress and rejects an actual regression');

 const detail=(await api(`/repository/runs/${id}/trials/${eligible.id}`)).body;
 assert.equal(detail.candidate.digest,eligible.candidateDigest);
 assert.equal(detail.evaluation.result.digest,eligible.evidenceDigest);
 assert.ok(detail.evaluation.artifacts.some(row=>row.kind==='command-log'&&row.content));
 assert.equal((await action(id,'validate',{key:'validate-selected',candidateId:eligible.id})).status,200);
 const validated=await waitRun(id,run=>['passed','failed'].includes(run.validation?.status),'Independent final validation did not settle');
 assert.equal(validated.validation.status,'passed',JSON.stringify(validated.validation));
 assert.equal((await action(id,'start',{key:'search-after-holdout'})).status,409);
 assert.equal((await action(id,'approve',{key:'wrong-approved-candidate',candidateId:rejected.id})).status,409);
 assert.equal((await member('repo-editor','editor')).status,200);
 assert.equal((await action(id,'approve',{key:'editor-cannot-approve',candidateId:eligible.id,actor:'repo-editor',workspace,extra:{role:'owner'}})).status,403);
 assert.equal((await action(id,'approve',{key:'approve-selected',candidateId:eligible.id})).status,200);
 const approved=await runState(id);assert.equal(approved.approval.validationDigest,approved.validation.digest);
 record('Final validation re-evaluates baseline/candidate, locks search and requires exact owner/admin review');

 const firstHandoff=await action(id,'handoff',{key:'handoff-selected',candidateId:eligible.id});assert.equal(firstHandoff.status,200);assert.equal(firstHandoff.body.run.handoff,null);
 const secondHandoff=await action(id,'handoff',{key:'handoff-other-actor',candidateId:eligible.id,actor:'repo-editor',workspace});assert.equal(secondHandoff.status,200);assert.equal(secondHandoff.body.run.handoff,null,'The delayed acknowledgement must keep this replay inside the uncertain-outcome window');
 const handed=await waitRun(id,run=>run.handoff?.status==='blocked','Unconfigured Runway handoff did not retain blocked state');
 assert.equal(handed.handoff.candidateDigest,eligible.candidateDigest);
 assert.equal(handed.handoff.contractDigest,approved.contractDigest);
 assert.equal(handed.handoff.systemLinks.runway.planRevision,links.runway.planRevision);
 assert.equal(handed.handoff.productionDeployAuthorized,false);
 assert.equal(handed.handoff.validationDigest,approved.validation.digest);
 assert.equal(handed.handoff.dispatchAttempted,false);
 assert.equal(handed.handoff.actor,'repo-owner','A second actor must retain the first durable intent during an uncertain acknowledgement');
 record('Exact approved source, candidate and final-validation evidence reach a durable blocked Runway intent');
 record('A second authorized actor reuses the original durable intent before acknowledgement');

 assert.equal((await member('repo-viewer','viewer')).status,200);
 assert.equal((await api(`/repository/runs/${id}`,undefined,'repo-viewer',workspace)).status,200);
 assert.equal((await action(id,'baseline',{key:'viewer-write',actor:'repo-viewer',workspace})).status,403);
 const viewer=await stream(id,'repo-viewer',workspace);await waitUntil(()=>viewer.messages.length>0,'Viewer stream missing');
 assert.equal((await api('/workspace/commands',{action:'member.remove',idempotencyKey:'remove-repo-viewer',record:{subject:'repo-viewer'}})).status,200);
 viewer.socket.send('ping');await waitUntil(()=>viewer.closed,'Revoked repository stream stayed open');
 record('Viewer permissions and live membership revocation apply to repository streams');

 for(const socket of sockets)try{socket.close();}catch{}
 await mf.dispose();mf=new Miniflare(options);
 const restored=await runState(id);
 assert.equal(restored.candidates[0].receipt.digest,baselineDigest);
 assert.equal(restored.candidates.find(row=>row.id===eligible.id).receipt.digest,eligible.receipt.digest);
 assert.equal(restored.validation.digest,approved.validation.digest);
 assert.equal(restored.handoff.intentDigest,handed.handoff.intentDigest);
 const retry=await action(id,'approve',{key:'approve-selected',candidateId:eligible.id});assert.equal(retry.status,200);assert.equal(retry.body.replayed,true);
 const list=(await api('/repository/runs')).body.runs;assert.ok(list.some(row=>row.id===id));
 record('SQLite process restart preserves exact evidence, approvals, handoffs and idempotent command acknowledgements');

 assert.equal((await action(id,'handoff',{key:'reject-mismatched-ack',candidateId:eligible.id})).status,200);
 const mismatched=await waitRun(id,run=>run.status==='attention','Mismatched delivery acknowledgement was not rejected');
 assert.equal(mismatched.handoff.intentDigest,handed.handoff.intentDigest);
 const actualDelivery=(await api(`/handoffs/${handed.handoff.id}`)).body.handoff;
 assert.equal(actualDelivery.intentDigest,handed.handoff.intentDigest);
 assert.equal(actualDelivery.status,'blocked');
 assert.ok((await api(`/repository/runs/${id}/events?cursor=0`)).body.events.some(row=>row.type==='handoff.rejected'));
 record('A corrupted acknowledgement is rejected without replacing the durable delivery identity');

 // A development-passing candidate fails the independent Unicode workload.
 const finalFailure=(await api('/repository/example')).body;
 finalFailure.input.domain.coordinates[0].alternatives=[{id:'ascii-only',label:'Incorrect ASCII-only whitespace optimization',content:"export function normalizeTag(value){return String(value).trim().toLowerCase().replace(/[ \\t\\n\\r]+/g,'-');}\n"}];
 finalFailure.input.definition.stop.maxIterations=1;finalFailure.input.definition.repository.evaluation.repetitions=1;
 const finalRun=await prepare(finalFailure,'prepare-final-regression');
 assert.equal((await action(finalRun.id,'baseline')).status,200);
 await waitRun(finalRun.id,run=>run.candidates[0].status==='completed','Final-regression baseline missing');
 assert.equal((await action(finalRun.id,'start')).status,200);
 const finalSearch=await waitRun(finalRun.id,run=>run.status==='completed'&&run.statistics.active===0,'Final-regression search missing');
 assert.notEqual(finalSearch.selectedCandidateId,'baseline');
 assert.equal((await action(finalRun.id,'validate',{candidateId:finalSearch.selectedCandidateId})).status,200);
 const failedValidation=await waitRun(finalRun.id,run=>run.validation?.status==='failed','Held-out regression was not rejected');
 assert.equal((await action(finalRun.id,'approve',{candidateId:failedValidation.selectedCandidateId})).status,409);
 assert.equal((await action(finalRun.id,'handoff',{candidateId:failedValidation.selectedCandidateId})).status,409);
 record('A development improvement with a real held-out regression cannot receive approval or handoff');

 const cancelValidation=(await api('/repository/example')).body;
 const slowBaseline=OWNED_BASELINE_SOURCE.replace('export function normalizeTag(value) {',"export async function normalizeTag(value) { if(String(value).startsWith('slow')) await new Promise(resolve=>setTimeout(resolve,2000));");
 const slowFiles=cancelValidation.input.source.files.map(file=>({path:file.path,mode:file.mode,content:file.path==='src/normalize-tag.js'?slowBaseline:file.content}));
 const slowTree=await repositoryTreeIdentity(slowFiles);
 cancelValidation.input.source=await createRepositorySnapshot({repositoryId:'owned-validation-cancellation',files:slowFiles,rawCommit:`tree ${slowTree.treeOid}\nauthor Autoresearch <fixture@invalid> 0 +0000\ncommitter Autoresearch <fixture@invalid> 0 +0000\n\nValidation cancellation baseline\n`});
 cancelValidation.input.workload={id:'validation-cancellation-workload',version:1,fixtures:{exportName:'normalizeTag',development:OWNED_WORKLOAD.fixtures.development,holdout:[{id:'slow-final-check',args:['slow Final'],expected:'slow-final'}]}};
 cancelValidation.input.domain.coordinates[0].alternatives=[{id:'valid-smaller',label:'Correct implementation',content:OWNED_IMPROVEMENT_SOURCE}];
 cancelValidation.input.definition.stop.maxIterations=1;
 cancelValidation.input.definition.repository.evaluation.repetitions=1;
 cancelValidation.input.definition.swarm={mode:'solo',agents:1,maxInFlight:1,strategy:'hill-climb'};
 const validationRun=await prepare(cancelValidation,'prepare-validation-cancellation');
 await action(validationRun.id,'baseline');await waitRun(validationRun.id,run=>run.candidates[0].status==='completed','Validation-cancellation baseline missing');
 await action(validationRun.id,'start');
 const beforeValidation=await waitRun(validationRun.id,run=>run.status==='completed'&&run.statistics.active===0,'Validation-cancellation candidate missing');
 const beforeCandidate=beforeValidation.candidates.find(row=>row.id===beforeValidation.selectedCandidateId);
 assert.notEqual(beforeCandidate.id,'baseline');assert.equal(beforeCandidate.eligible,true);
 const validationStream=await stream(validationRun.id);
 assert.equal((await action(validationRun.id,'validate',{candidateId:beforeCandidate.id})).status,200);
 await waitUntil(()=>validationStream.messages.some(row=>row.event?.trialId==='baseline'&&row.event?.split==='holdout'&&row.event?.phase==='testing'),'Held-out baseline did not begin testing');
 assert.equal((await action(validationRun.id,'stop')).status,200);
 const stoppedValidation=await waitRun(validationRun.id,run=>run.statistics.active===0&&run.validation?.status==='failed','Queued validation jobs did not cancel');
 const afterCandidate=stoppedValidation.candidates.find(row=>row.id===beforeCandidate.id);
 assert.equal(afterCandidate.status,'completed');assert.equal(afterCandidate.eligible,true);assert.equal(afterCandidate.receipt.digest,beforeCandidate.receipt.digest);
 assert.deepEqual(afterCandidate.metrics,beforeCandidate.metrics);
 assert.equal((await action(validationRun.id,'approve',{candidateId:beforeCandidate.id})).status,409);
 validationStream.socket.close();
 record('Cancelling a queued final-validation job preserves completed development evidence');

 const cancelled=(await api('/repository/example')).body;
 cancelled.input.definition.repository.evaluation.repetitions=1;
 cancelled.input.domain.coordinates[0].alternatives=[{id:'slow',label:'Long-running candidate',content:"export async function normalizeTag(value){await new Promise(resolve=>setTimeout(resolve,2000));return String(value).trim().toLowerCase().replace(/\\s+/g,'-');}\n"},{id:'fast',label:'Correct implementation',content:OWNED_IMPROVEMENT_SOURCE}];
 const cancelRun=await prepare(cancelled,'prepare-cancel-recovery');
 await action(cancelRun.id,'baseline');await waitRun(cancelRun.id,run=>run.candidates[0].status==='completed','Cancellation baseline missing');
 await action(cancelRun.id,'start');
 const admitted=await waitRun(cancelRun.id,run=>run.statistics.admitted===2&&run.statistics.active>0,'Cancellation candidates were not admitted');
 const candidatePins=admitted.candidates.map(row=>({id:row.id,digest:row.candidateDigest}));
 await mf.dispose();mf=new Miniflare(options);
 assert.equal((await action(cancelRun.id,'stop')).status,200);
 const stopped=await waitRun(cancelRun.id,run=>run.statistics.active===0&&run.candidates.slice(1).every(row=>!row.selectionPending),'Interrupted cohort did not stop',30000);
 assert.deepEqual(stopped.candidates.map(row=>({id:row.id,digest:row.candidateDigest})),candidatePins);
 assert.ok(stopped.candidates.some(row=>row.status==='cancelled'));
 assert.ok(stopped.candidates.filter(row=>row.status==='cancelled').every(row=>row.eligible===false));
 assert.equal(stopped.statistics.admitted,2);
 record('Restart during an admitted cohort retains candidate identity and cancellation fences unfinished results');

 const pagination=await prepare((await api('/repository/example')).body,'prepare-pagination');
 for(let index=0;index<270;index++)assert.equal((await action(pagination.id,'pause',{key:`pagination-${index}`})).status,200);
 const firstPage=(await api(`/repository/runs/${pagination.id}/events?cursor=0`)).body;
 assert.equal(firstPage.events.length,256);
 assert.equal(firstPage.cursor,firstPage.events.at(-1).cursor);
 assert.ok(firstPage.latest>firstPage.cursor);
 assert.equal(firstPage.hasMore,true);
 const nextPage=(await api(`/repository/runs/${pagination.id}/events?cursor=${firstPage.cursor}`)).body;
 assert.ok(nextPage.events.length>0);
 assert.equal(nextPage.events[0].cursor,firstPage.cursor+1);
 assert.equal(nextPage.cursor,nextPage.latest);
 assert.equal(nextPage.hasMore,false);
 assert.equal((await runState(pagination.id)).candidates[0].measured,false);
 record('Event pagination beyond 256 records advances by the returned page without skipping retained history');

 assert.equal(externalRequests,0);
 const report={ok:true,observedAt:new Date().toISOString(),runtime:'workerd+WorkerLoader+SQLite',compatibilityDate,checks,externalRequests,baselineGzipBytes:baselineRun.candidates[0].metrics.initial_js_gzip_bytes,improvedGzipBytes:eligible.metrics.initial_js_gzip_bytes,regressionFailures:rejected.metrics.test_failures,streamFrames:live.messages.length,...(qualifiedSource?{source:{repositoryId:qualifiedSource.repositoryId,revision:qualifiedSource.revision,treeOid:qualifiedSource.treeOid,manifestDigest:qualifiedSource.manifestDigest,snapshotDigest:qualifiedSource.digest},contractDigest:approved.contractDigest,validationDigest:approved.validation.digest,handoffIntentDigest:handed.handoff.intentDigest}: {})};
 if(qualifiedSource&&process.env.REPOSITORY_QUALIFICATION_REPORT){
  const markdown=`# Repository execution qualification\n\nObserved ${report.observedAt} (UTC).\n\nThis qualification imports the complete verified snapshot acquired from the owner-private Source repository below and executes its real JavaScript baseline and candidate changes through the repository Durable Objects and actual Worker Loader in local workerd. Provider acquisition was performed separately by the authorized Source connector. The runtime verifies the supplied Git and content identities; importing bytes does not attest current provider access.\n\n## Exact inputs\n\n| Identity | Value |\n| --- | --- |\n| Source repository | \`${report.source.repositoryId}\` |\n| Commit | \`${report.source.revision}\` |\n| Tree | \`${report.source.treeOid}\` |\n| Provider manifest | \`${report.source.manifestDigest}\` |\n| Verified snapshot | \`${report.source.snapshotDigest}\` |\n| Scientific contract | \`${report.contractDigest}\` |\n| Final validation | \`${report.validationDigest}\` |\n| Runway handoff intent | \`${report.handoffIntentDigest}\` |\n\n## Actual results\n\nThe baseline measured **${report.baselineGzipBytes} gzip bytes** and passed every required development check. The selected candidate measured **${report.improvedGzipBytes} gzip bytes**, preserved behavior, and passed separate final-validation cases. The deliberately incorrect alternative produced **${report.regressionFailures} required test failures** and was ineligible. These values describe the exact single-module payload and workload, not browser performance or another application's workload.\n\nThe runtime produced ${report.streamFrames} observed stream frames and made **${report.externalRequests} external requests**. Local compatibility date was \`${compatibilityDate}\`. External runner/model charge was zero; platform compute is unpriced and is not a complete billing measurement.\n\n## Verified behavior\n\n${checks.map(check=>`- ${check}`).join('\n')}\n\n## Limits of this qualification\n\nThis is local workerd, Worker Loader and SQLite verification using actual Source-acquired bytes. It does not establish a production deployment, production scale, browser or database evaluator availability, or a completed live Runway preview. KanBanger/Runway identities in the local delivery test are explicit fixture references. The actual DeliveryDO retains a blocked intent when its receiver is unconfigured; no provider deployment or merge occurred. The handoff race check delays a real coordinator's acknowledgement by 500 milliseconds without replacing its evaluator, scientific evidence, or delivery persistence. A separate negative test deliberately corrupts only the returned acknowledgement digest and verifies that the coordinator rejects it while the stored DeliveryDO identity remains intact.\n\nThe normal check remains portable and uses the repository-owned snapshot. To qualify another acquired snapshot with the compatible workload, run:\n\n\`\`\`sh\nREPOSITORY_QUALIFICATION_SOURCE=/path/to/verified-source.json \\\nREPOSITORY_QUALIFICATION_REPORT=/path/to/qualification.md \\\nnode scripts/integration/check-repository-runtime.mjs\n\`\`\`\n`;
  await writeFile(process.env.REPOSITORY_QUALIFICATION_REPORT,markdown);
 }
 console.log(JSON.stringify(report));
}finally{
 for(const socket of sockets)try{socket.close();}catch{}
 try{await mf?.dispose();}finally{await rm(directory,{recursive:true,force:true});}
}
