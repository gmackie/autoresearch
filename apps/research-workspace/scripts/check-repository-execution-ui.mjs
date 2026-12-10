import assert from 'node:assert/strict';
import {mkdir,rm} from 'node:fs/promises';
import {build} from 'esbuild';
import React from 'react';
import {renderToString} from 'react-dom/server';
import {repositoryExecutionView,repositoryExecutionStatus,repositoryMeasuredValue,repositoryDuration,mergeRepositoryRun,repositoryExecutionForCandidate,repositoryCandidateEligibility} from '../src/repository-execution-view.js';
import {createRepositoryService,parseRepositoryRunInput,attachRepositorySource,subscribeRepositoryRun} from '../src/repository-client.js';
import {repositoryEvidenceIdentity,repositoryEvidenceKey,matchRepositoryEvidence,createRepositoryEvidenceSession,selectedRepositoryEvidence} from '../src/repository-evidence.js';
import {pendingCommands} from '../src/command-outbox.js';
import {REPOSITORY_GOAL_PRESETS} from '../src/repository-settings.js';

let checks=0;
function checked(name,fn){fn();checks++;console.log(`PASS repository UI/client: ${name}`);}
async function checkedAsync(name,fn){await fn();checks++;console.log(`PASS repository UI/client: ${name}`);}
const digest=`sha256:${'a'.repeat(64)}`;
const projection={status:'running',mode:'repository',summary:'Measured candidate search.',runner:{id:'workerd-module-v1',configured:true},isolation:{kind:'workerd-module-v1',verified:true},stages:[{id:'inputs',status:'verified',detail:'Imported source bytes match the pinned Git tree.',evidenceDigest:digest},{id:'baseline',status:'passed',detail:'Baseline measurements retained.'},{id:'search',status:'running',detail:'Two candidate variants admitted.'},{id:'validation',status:'pending'},{id:'handoff',status:'blocked',detail:'Runway receiver is not configured.'}],blockers:['Runway receiver is not configured.'],assignmentId:'assignment-ui',contractDigest:digest,candidateDigest:digest,measurements:[{metric:'test_failures',label:'Required failures',value:0,unit:'failures',samples:6,aggregation:'sum'},{metric:'latency',label:'Unfinished measurement',value:null,unit:'ms'}],commands:[{id:'evaluate',argv:['workerd','module','  exact argument  ',''],cwd:'.',status:'passed',exitCode:0,durationMs:13,stdoutDigest:digest}],artifacts:[{id:'raw',name:'Raw independent observations',kind:'samples',digest}],actions:[{id:'pause',enabled:true},{id:'validate',enabled:false,reason:'Finish the admitted candidates.'}],limitations:['This bounded profile does not execute package-manager commands.']};
const reviewedRun={id:'candidate-inspection',selectedCandidateId:'winner',definition:{objectives:[{metric:'test_failures',label:'Required failures',unit:'failures'}],repository:{evaluation:{repetitions:2}}},validation:{status:'passed',candidateId:'winner',digest:`sha256:${'1'.repeat(64)}`,candidateEvidenceDigest:`sha256:${'2'.repeat(64)}`},approval:{candidateId:'winner'},execution:{...projection,status:'approved',actions:[{id:'validate',enabled:false},{id:'approve',enabled:true},{id:'handoff',enabled:true}],commands:[],artifacts:[]},candidates:[{id:'winner',label:'Current winner',status:'completed',eligible:true,metrics:{test_failures:0},candidateDigest:`sha256:${'b'.repeat(64)}`,evidenceDigest:`sha256:${'f'.repeat(64)}`,receipt:{assignmentId:'winner-assignment'},commands:[],artifacts:[],commandCount:1,artifactCount:1,evidenceAvailable:true},{id:'regression',label:'Rejected regression',status:'completed',eligible:false,metrics:{test_failures:3},candidateDigest:`sha256:${'c'.repeat(64)}`,evidenceDigest:`sha256:${'d'.repeat(64)}`,receipt:{assignmentId:'regression-assignment'},measured:true,commands:[],artifacts:[],commandCount:1,artifactCount:1,evidenceAvailable:true}]};
function detailFor(identity){
  const result={digest:identity.evidenceDigest,contractDigest:identity.contractDigest,candidateDigest:identity.candidateDigest,assignmentId:identity.assignmentId,split:'development',commandReceipts:[{id:'test',argv:[`${identity.candidateId}-only`],repeat:0,warmup:false,status:'executed',exitCode:identity.candidateId==='regression'?1:0}],metrics:{test_failures:identity.candidateId==='regression'?3:0}};
  const evaluation={result,receipt:{assignmentId:identity.assignmentId},artifacts:[{kind:'command-log',commandId:'test',stream:'stdout',digest:`sha256:${'e'.repeat(64)}`}]};
  return {ok:true,candidate:{trialId:identity.candidateId,digest:identity.candidateDigest,contractDigest:identity.contractDigest},evaluation,validation:identity.validationEvidenceDigest?{...evaluation,result:{...result,digest:identity.validationEvidenceDigest,split:'holdout',assignmentId:'holdout-assignment',commandReceipts:[{id:'holdout-test',argv:['held-out-only'],status:'executed'}]},receipt:{assignmentId:'holdout-assignment'}}:null};
}
const regressionIdentity=repositoryEvidenceIdentity(reviewedRun,'regression'),winnerIdentity=repositoryEvidenceIdentity(reviewedRun,'winner');
const regressionState={key:repositoryEvidenceKey(regressionIdentity),status:'ready',detail:detailFor(regressionIdentity)};

checked('pins never imply execution or eligibility',()=>{
  const view=repositoryExecutionView({contractDigest:digest,candidateDigest:digest,ready:true,source:{verified:true}});
  assert.equal(view.status.id,'not-started');assert.equal(view.stages.length,5);
  assert.deepEqual(view.stages.map(stage=>stage.label),['Inputs','Baseline','Search','Final validation','Handoff']);
  assert.ok(view.stages.every(stage=>stage.status.id==='not-started'));
  assert.equal(view.runner.configured,false);assert.equal(view.isolation.verified,false);
});
checked('unknown and inherited names cannot create successful states or actions',()=>{
  for(const status of ['toString','constructor','__proto__','optimistically-ready',true,{},null])assert.equal(repositoryExecutionStatus(status).id,'unknown');
  const view=repositoryExecutionView({stages:[{id:'inputs',status:'toString'}],actions:[{id:'__proto__',enabled:true},{id:'publish',enabled:true},{id:'start',enabled:1}]});
  assert.equal(view.stages[0].status.id,'unknown');assert.equal(view.actions.length,1);assert.equal(view.actions[0].enabled,false);
});
checked('missing and invalid measurements stay missing, while measured zero remains zero',()=>{
  const view=repositoryExecutionView({measurements:[{value:null},{value:NaN},{value:Infinity},{value:'0'},{value:0}]});
  assert.deepEqual(view.measurements.map(row=>row.value),[null,null,null,null,0]);
  assert.equal(repositoryMeasuredValue(null),'Not measured');assert.equal(repositoryMeasuredValue(0),'0');assert.equal(repositoryDuration(-1),'Not reported');
});
checked('command arguments retain whitespace and empty values without implying success',()=>{
  const view=repositoryExecutionView({commands:[{argv:['node','  exact  ',''],exitCode:0},{argv:[true]}]});
  assert.deepEqual(view.commands[0].argv,['node','  exact  ','']);assert.equal(view.commands[0].status.id,'unknown');assert.deepEqual(view.commands[1].argv,[]);
});
checked('actual runtime and command phases have explicit labels and stable repeated receipt keys',()=>{
  for(const status of ['prepared','paused','stopping','validating','validated','baseline-failed','validation-failed','approved','handoff-pending','delivered','executed','skipped'])assert.notEqual(repositoryExecutionStatus(status).id,'unknown');
  const view=repositoryExecutionView({commands:[{id:'build',repeat:0,warmup:true},{id:'build',repeat:0,warmup:false},{id:'build',repeat:1,warmup:false}]});
  assert.equal(new Set(view.commands.map(command=>command.id)).size,3);assert.equal(view.commands[0].warmup,true);assert.equal(view.commands[1].warmup,false);
});
checked('candidate inspection replaces evidence without changing the incumbent',()=>{
  const before=JSON.stringify(reviewedRun),selected=repositoryExecutionForCandidate(reviewedRun,'regression',regressionState);
  assert.equal(selected.candidateDigest,reviewedRun.candidates[1].candidateDigest);assert.equal(selected.evidenceDigest,reviewedRun.candidates[1].evidenceDigest);
  assert.equal(selected.measurements[0].value,3);assert.equal(selected.assignmentId,'regression-assignment');assert.equal(selected.commands[0].argv[0],'regression-only');
  assert.ok(selected.actions.every(action=>action.candidateId==='regression'&&action.enabled===false));
  assert.equal(selected.inspectedCandidate.validation,'Not evaluated for this candidate');assert.equal(JSON.stringify(reviewedRun),before);
  assert.equal(repositoryCandidateEligibility({status:'running',eligible:false}),'Awaiting evaluation');assert.equal(repositoryCandidateEligibility({status:'completed',eligible:true,selectionPending:true}),'Awaiting group');
});
checked('compact snapshots retain counts without borrowing another candidate’s receipts',()=>{
  const unloaded=repositoryExecutionForCandidate(reviewedRun,'regression'),stale=repositoryExecutionForCandidate(reviewedRun,'winner',regressionState);
  assert.equal(unloaded.commandCount,1);assert.equal(unloaded.artifactCount,1);assert.equal(unloaded.evidenceDetail.status,'loading');assert.deepEqual(unloaded.commands,[]);assert.deepEqual(stale.commands,[]);
  assert.equal(repositoryEvidenceKey(regressionIdentity),repositoryEvidenceKey(repositoryEvidenceIdentity({...reviewedRun,sequence:900,updatedAt:123},'regression')));
});
checked('detail identity rejects changed candidates, contracts, assignments and evaluation splits',()=>{
  const detail=detailFor(regressionIdentity);assert.equal(matchRepositoryEvidence(regressionIdentity,detail).evaluation,detail.evaluation);
  for(const change of [value=>value.candidate.trialId='winner',value=>value.candidate.digest=digest,value=>value.evaluation.result.contractDigest='other',value=>value.evaluation.result.digest=digest,value=>value.evaluation.result.split='holdout',value=>value.evaluation.receipt.assignmentId='another']){
    const changed=structuredClone(detail);change(changed);assert.throws(()=>matchRepositoryEvidence(regressionIdentity,changed),/pinned identities/);
  }
});
await checkedAsync('selected detail is reused across live updates and revisits without hydrating other candidates',async()=>{
  const requests=[],states=[],identities={regression:regressionIdentity,winner:winnerIdentity};
  const session=createRepositoryEvidenceSession({load:async(runId,id)=>{requests.push([runId,id]);return detailFor(identities[id]);},onChange:state=>states.push(state)});
  const pending=session.select(regressionIdentity);assert.equal(session.select({...regressionIdentity}),pending);await pending;
  await session.select(repositoryEvidenceIdentity({...reviewedRun,sequence:999},'regression'));assert.equal(requests.length,1);
  await session.select(winnerIdentity);await session.select(regressionIdentity);assert.equal(requests.length,2);assert.equal(states.at(-1).detail.candidate.trialId,'regression');
  const another=createRepositoryEvidenceSession({load:async()=>detailFor(regressionIdentity)});
  assert.equal(selectedRepositoryEvidence(another,regressionIdentity,states.at(-1)).detail,null);
  assert.equal(selectedRepositoryEvidence(session,winnerIdentity,states.at(-1)).detail,null);session.clear();another.clear();
});
await checkedAsync('late responses are aborted and fenced after candidate, run or context changes',async()=>{
  const calls=[],states=[],deferred=[];
  const session=createRepositoryEvidenceSession({load:(runId,id,{signal})=>{calls.push({runId,id,signal});return new Promise(resolve=>deferred.push(resolve));},onChange:state=>states.push(state)});
  const first=session.select(regressionIdentity);await Promise.resolve();
  const second=session.select(winnerIdentity);await Promise.resolve();assert.equal(calls[0].signal.aborted,true);
  deferred[0](detailFor(regressionIdentity));await first;assert.equal(states.at(-1).status,'loading');
  deferred[1](detailFor(winnerIdentity));await second;assert.equal(states.at(-1).detail.candidate.trialId,'winner');
  const elsewhere={...regressionIdentity,runId:'another-run'},third=session.select(elsewhere);await Promise.resolve();session.clear();
  deferred[2](detailFor(elsewhere));await third;assert.equal(calls[2].signal.aborted,true);assert.ok(!states.some(state=>state.status==='ready'&&state.key===repositoryEvidenceKey(elsewhere)));
});
await checkedAsync('new evidence or pinned holdout changes reload once and errors require an explicit retry',async()=>{
  const states=[];let calls=0,expected={...winnerIdentity,validationDigest:null,validationEvidenceDigest:null};
  const session=createRepositoryEvidenceSession({load:async()=>{calls++;return detailFor(expected);},onChange:state=>states.push(state)});
  await session.select(expected);assert.equal(states.at(-1).detail.validation,null);
  expected=winnerIdentity;await session.select(expected);assert.equal(calls,2);assert.equal(states.at(-1).detail.validation.result.split,'holdout');
  expected={...winnerIdentity,evidenceDigest:`sha256:${'3'.repeat(64)}`};await session.select(expected);assert.equal(calls,3);session.clear();
  let attempts=0;const failing=createRepositoryEvidenceSession({load:async()=>{if(++attempts===1)throw new Error('Connection interrupted');return detailFor(regressionIdentity);},onChange:state=>states.push(state)});
  await failing.select(regressionIdentity);await failing.select(regressionIdentity);assert.equal(attempts,1);assert.equal(states.at(-1).status,'error');
  await failing.select(regressionIdentity,{retry:true});assert.equal(attempts,2);assert.equal(states.at(-1).status,'ready');failing.clear();
});
await checkedAsync('evidence cache is bounded and unmeasured candidates never request details',async()=>{
  let calls=0;const identities={regression:regressionIdentity,winner:winnerIdentity};
  const session=createRepositoryEvidenceSession({maxEntries:1,load:async(runId,id)=>{calls++;return detailFor(identities[id]);}});
  await session.select({...regressionIdentity,available:false,evidenceDigest:null});assert.equal(calls,0);
  await session.select(regressionIdentity);await session.select(winnerIdentity);await session.select(regressionIdentity);assert.equal(calls,3);session.clear();
});
checked('delayed snapshots cannot regress a streamed run',()=>{
  const newer={id:'run-ui',sequence:12,execution:{status:'passed'}},older={id:'run-ui',sequence:11,execution:{status:'running'}};
  assert.equal(mergeRepositoryRun(newer,older),newer);assert.equal(mergeRepositoryRun(older,newer).execution.status,'passed');
  assert.equal(mergeRepositoryRun(newer,{id:'another',sequence:1}).id,'another');
});
checked('bounded input parsing rejects incomplete, non-object and oversized UTF-8 input',()=>{
  assert.throws(()=>parseRepositoryRunInput('{'),/complete/);assert.throws(()=>parseRepositoryRunInput('[]'),/JSON object/);
  assert.throws(()=>parseRepositoryRunInput(JSON.stringify({source:'é'.repeat(1600000)})),/3 MiB/);
  assert.deepEqual(parseRepositoryRunInput('{"source":{"files":[]}}'),{source:{files:[]}});
});
const verifiedSource={schema:'autoresearch.repository-snapshot.v1',digest,commitVerified:true,repositoryId:'repo-new',revision:'a'.repeat(40),treeOid:'b'.repeat(40),manifestDigest:`sha256:${'c'.repeat(64)}`};
const importedSettings={profileId:'workerd-module-v1',definition:{name:'Imported experiment',objectives:[{metric:'test_failures'}],systemLinks:{kanbanger:{workspaceId:'project-workspace',projectId:'project-id'},source:{repositoryId:'repo-old',repositoryName:'Old label',revision:'d'.repeat(40),url:'https://example.test/old'}}},domain:{coordinates:[]}};
checked('Source attachment preserves settings and rebinds only its exact source pins',()=>{
  const before=JSON.stringify(importedSettings),next=attachRepositorySource(importedSettings,verifiedSource);
  assert.equal(next.source,verifiedSource);assert.equal(next.definition.systemLinks.source.repositoryId,'repo-new');assert.equal(next.definition.systemLinks.source.repositoryName,undefined);assert.equal(next.definition.systemLinks.source.url,undefined);
  assert.deepEqual(next.definition.objectives,importedSettings.definition.objectives);assert.deepEqual(next.definition.systemLinks.kanbanger,importedSettings.definition.systemLinks.kanbanger);
  assert.equal(JSON.stringify(importedSettings),before);assert.throws(()=>attachRepositorySource({},verifiedSource),/experiment settings/);assert.throws(()=>attachRepositorySource(importedSettings,{...verifiedSource,commitVerified:false}),/verified snapshot/);
});

const requests=[],request=async(...args)=>{requests.push(args);return {ok:true,runs:[]};};
const service=createRepositoryService({request,workspaceId:'workspace-ui',subscribe:()=>()=>{}}),controller=new AbortController();
await service.list({signal:controller.signal});await service.get('run/ui',{signal:controller.signal});await service.example();
await service.create({name:'Exact source',input:{definition:{name:'Exact source'}},idempotencyKey:'create-once'});
await service.create({name:'Exact source',input:{definition:{name:'Exact source'}},idempotencyKey:'create-once'});
await service.action('run-ui','validate',{idempotencyKey:'validate-once',candidateId:'candidate-ui'});
await service.importSource({acquisition:{repositoryId:'repo-ui'},rawCommit:{},files:[]},{signal:controller.signal});
await service.evidence('run/ui','candidate-ui',{signal:controller.signal});
checked('transport stays workspace-scoped and retries preserve immutable action identity',()=>{
  assert.equal(requests[0][0],'/repository/runs');assert.equal(requests[1][0],'/repository/runs/run%2Fui');assert.equal(requests[2][0],'/repository/example');
  assert.ok(requests.every(row=>row[3]==='workspace-ui'));assert.equal(requests[0][2],controller.signal);
  assert.deepEqual(requests[3][1],requests[4][1]);assert.equal(requests[5][1].candidateId,'candidate-ui');assert.equal(requests[5][1].action,'validate');
  assert.equal(requests[6][0],'/repository/source-acquisition');assert.equal(requests[6][2],controller.signal);assert.equal(requests[6][1].acquisition.repositoryId,'repo-ui');
  assert.equal(requests[7][0],'/repository/runs/run%2Fui/trials/candidate-ui');assert.equal(requests[7][2],controller.signal);assert.equal(requests[7][1],null);assert.throws(()=>service.evidence('run-ui','../wrong'),/candidate ID/);
  assert.throws(()=>service.action('run-ui','deploy',{idempotencyKey:'same'}),/Unsupported/);
  assert.throws(()=>service.create({name:'No identity',input:{}}),/stable idempotency/);
  assert.throws(()=>createRepositoryService({request}).action('run-ui','start',{idempotencyKey:'unscoped'}),/Connect to your workspace/);
});
await checkedAsync('ambiguous repository writes survive service recreation and persisted outbox reload',async()=>{
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window'),oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),store=new Map();
  Object.defineProperty(globalThis,'window',{configurable:true,writable:true,value:new EventTarget()});Object.defineProperty(globalThis,'localStorage',{configurable:true,writable:true,value:{getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,String(value))}});
  try{
    const receipts=new Map(),calls=[];let writes=0,drop=true;
    const server=async(path,body,_signal,workspaceId)=>{calls.push({path,body:structuredClone(body),workspaceId});const identity=`${workspaceId}:${body.idempotencyKey}`;if(!receipts.has(identity))receipts.set(identity,{run:{id:`written-${++writes}`}});if(drop)throw new TypeError('Disconnected after commit');return receipts.get(identity);};
    const original=createRepositoryService({request:server,workspaceId:'repository-reload'});
    await assert.rejects(original.create({name:'Persisted preparation',input:{definition:{name:'Persisted preparation'}},idempotencyKey:'original-create'}),/Disconnected/);
    assert.equal(pendingCommands('repository-reload')[0].status,'unknown');drop=false;
    const recreated=createRepositoryService({request:server,workspaceId:'repository-reload'});
    await recreated.create({name:'Persisted preparation',input:{definition:{name:'Persisted preparation'}},idempotencyKey:'new-form-key'});
    assert.equal(writes,1);assert.deepEqual(calls[0],calls[1]);assert.deepEqual(pendingCommands('repository-reload'),[]);
    drop=true;await assert.rejects(recreated.action('written-1','validate',{candidateId:'candidate-exact',idempotencyKey:'original-validation'}),/Disconnected/);drop=false;
    const restarted=await import(`../src/command-outbox.js?repository-reload=${crypto.randomUUID()}`);
    const outcomes=await restarted.retryStoredCommands(server,'repository-reload');assert.equal(outcomes[0].ok,true);assert.equal(writes,2);assert.deepEqual(calls[2],calls[3]);assert.equal(calls[3].body.candidateId,'candidate-exact');assert.deepEqual(restarted.pendingCommands('repository-reload'),[]);
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>null,setItem:()=>{throw new Error('Quota');}}});let transmitted=0;
    const blocked=createRepositoryService({request:async()=>{transmitted++;},workspaceId:'repository-storage-blocked'});
    await assert.rejects(blocked.action('written-1','start',{idempotencyKey:'blocked'}),/safely save command state/);assert.equal(transmitted,0);
  }finally{if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else delete globalThis.window;if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage;}
});

class FakeSocket{
  static sockets=[];
  constructor(url){this.url=url;this.closed=false;FakeSocket.sockets.push(this);}
  close(){this.closed=true;this.onclose?.();}
  message(value){this.onmessage?.({data:JSON.stringify(value)});}
}
const messages=[],statuses=[],timers=[];
const stop=subscribeRepositoryRun({id:'run-ui',workspaceId:'workspace-ui',origin:'https://example.test',WebSocketImpl:FakeSocket,onEvent:value=>messages.push(value),onStatus:value=>statuses.push(value),setTimer:fn=>{timers.push(fn);return timers.length;},clearTimer:()=>{}});
const socket=FakeSocket.sockets.at(-1);socket.onopen();socket.message({cursor:2,run:{id:'run-ui'}});socket.message({cursor:1,run:{id:'run-ui'}});socket.message({cursor:3,run:{id:'another-run'}});socket.message({cursor:1,reset:true,run:{id:'run-ui'}});
checked('live events preserve run scope and cursor ordering',()=>{
  assert.equal(messages.length,2);assert.ok(socket.url.startsWith('wss://example.test/api/research/repository/runs/run-ui/stream?'));
  assert.ok(socket.url.includes('workspace=workspace-ui'));assert.ok(statuses.includes('live'));
});
socket.message({type:'access.revoked'});socket.message({cursor:9,run:{id:'run-ui'}});stop();
checked('revoked access stops event delivery and does not reconnect',()=>{assert.equal(messages.length,2);assert.equal(timers.length,0);assert.equal(statuses.at(-1),'unavailable');});

const directory=new URL('../node_modules/.cache/repository-execution-ui/',import.meta.url);
await mkdir(directory,{recursive:true});
try{
  await build({entryPoints:{execution:'src/RepositoryExecution.jsx',workbench:'src/RepositoryWorkbench.jsx',production:'src/ProductionViews.jsx',app:'src/App.jsx'},bundle:true,platform:'node',format:'esm',packages:'external',loader:{'.css':'empty'},outdir:directory.pathname,outExtension:{'.js':'.mjs'},logLevel:'silent'});
  const {RepositoryExecutionPanel}=await import(new URL('execution.mjs',directory).href);
  const {RepositoryWorkbench,RepositoryRuntimeCapability,RepositoryRunCreate,RepositoryCandidateList}=await import(new URL('workbench.mjs',directory).href);
  const {RuntimeConnections}=await import(new URL('production.mjs',directory).href);
  const render=(Component,props)=>renderToString(React.createElement(Component,props));
  const html=render(RepositoryExecutionPanel,{execution:projection,onAction:()=>{}});
  checked('stage display retains exact states and immutable evidence',()=>{
    for(const text of ['Inputs','Baseline','Search','Final validation','Handoff','Imported source bytes','assignment-ui',digest,'Runway receiver is not configured.'])assert.ok(html.includes(text),text);
    assert.ok(html.includes('Not measured'));assert.match(html.replace(/<[^>]*>/g,''),/Required failures0\s+failures6 samples/);assert.ok(!/NaN|undefined|Invalid Date/.test(html));
  });
  checked('disabled final-validation action explains its actual blocker',()=>{
    const button=[...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].find(row=>row[2].includes('Run final validation'));
    assert.match(button[1],/disabled/);assert.ok(html.includes('Finish the admitted candidates.'));
  });
  checked('read-only execution view cannot dispatch actions',()=>{
    const readonly=render(RepositoryExecutionPanel,{execution:projection});
    for(const row of readonly.matchAll(/<button\b([^>]*)>/g))assert.match(row[1],/disabled/);
  });
  checked('unknown status and command output stay escaped and non-executable',()=>{
    const malicious=render(RepositoryExecutionPanel,{execution:{summary:'<script>alert(1)</script>',commands:[{id:'test',argv:['<img onerror="evil()">'],exitCode:0}],stages:[{id:'inputs',status:'toString'}]}});
    assert.ok(malicious.includes('&lt;script&gt;'));assert.ok(!malicious.includes('<script>'));assert.ok(!malicious.includes('is-passed'));
  });
  checked('compact evidence counts distinguish loading from missing records and expose retry failures',()=>{
    const loading=render(RepositoryExecutionPanel,{execution:repositoryExecutionForCandidate(reviewedRun,'regression')});
    assert.ok(loading.includes('Loading selected candidate evidence'));assert.ok(loading.includes('1 command receipts recorded'));assert.ok(!loading.includes('No command receipts have been reported'));
    const failed=render(RepositoryExecutionPanel,{execution:repositoryExecutionForCandidate(reviewedRun,'regression',{key:repositoryEvidenceKey(regressionIdentity),status:'error',error:'Connection interrupted'}),onRetryEvidence:()=>{}});
    assert.ok(failed.includes('Connection interrupted'));assert.ok(failed.includes('Retry evidence'));assert.ok(failed.includes('role="alert"'));
    const loaded=render(RepositoryExecutionPanel,{execution:repositoryExecutionForCandidate(reviewedRun,'regression',regressionState)});assert.ok(loaded.includes('regression-only'));assert.ok(!loaded.includes('winner-only'));
    const validated=render(RepositoryExecutionPanel,{execution:repositoryExecutionForCandidate(reviewedRun,'winner',{key:repositoryEvidenceKey(winnerIdentity),status:'ready',detail:detailFor(winnerIdentity)})});
    assert.ok(validated.includes('Final-validation evidence'));assert.ok(validated.includes('held-out-only'));assert.ok(validated.includes('winner-only'));
  });
  checked('configured profile alone does not claim executable readiness',()=>{
    const unready=render(RepositoryRuntimeCapability,{capability:{profiles:[{id:'workerd-module-v1',configured:true,supportsExecution:false}]}});
    const ready=render(RepositoryRuntimeCapability,{capability:{profiles:[{id:'workerd-module-v1',configured:true,supportsExecution:true}]}});
    assert.ok(!unready.includes('>Ready<'));assert.ok(ready.includes('>Ready<'));
  });
  checked('connections show the bounded profile without claiming every recipe executes',()=>{
    const state={protocolVersion:'2026-07-28',tools:[],runtime:{capabilities:{repositoryExecution:{configured:true,supportsExecution:true,reason:'Isolated workerd modules only; browser and database adapters remain unavailable.'}}}};
    const result=render(RuntimeConnections,{initialState:state,onToast:()=>{}});
    assert.ok(result.includes('Bounded profile ready'));assert.ok(result.includes('browser and database adapters remain unavailable'));
    const blocked=render(RuntimeConnections,{initialState:{...state,runtime:{capabilities:{repositoryExecution:{configured:true,supportsExecution:false}}}},onToast:()=>{}});
    assert.ok(!blocked.includes('Bounded profile ready'));
  });
  checked('candidate table does not equate completed execution with eligibility',()=>{
    const result=render(RepositoryCandidateList,{candidates:[{id:'one',status:'completed',metrics:{}},{id:'two',status:'completed',eligible:false,metrics:{test_failures:3}}],selectedId:'one',onSelect:()=>{}});
    assert.ok(result.includes('Not determined'));assert.ok(result.includes('Ineligible'));assert.ok(result.includes('Not measured'));
  });
  checked('preparation is explicit and does not imply an executed baseline',()=>{
    const result=render(RepositoryRunCreate,{service,onCreated:()=>{}});
    assert.ok(result.includes('Prepare experiment'));assert.ok(result.includes('Load runnable example'));assert.ok(result.includes('Preparation does not start the baseline'));
  });
  checked('Source verification is explicit and read-only viewers cannot import or prepare',()=>{
    const args={service,onCreated:()=>{},initialInput:importedSettings,initialSourceExport:{acquisition:{},rawCommit:{},files:[]}};
    const enabled=render(RepositoryRunCreate,args);assert.ok(enabled.includes('workerd-module-v1'));assert.ok(enabled.includes('Verify and attach Source snapshot'));assert.ok(enabled.includes('No candidate code runs.'));
    const readonly=render(RepositoryRunCreate,{...args,disabled:true});for(const row of readonly.matchAll(/<button\b([^>]*)>/g))assert.match(row[1],/disabled/);
  });
  checked('runnable setup wires ranked goals, optional iterations and search controls before advanced inputs',()=>{
    const input={...importedSettings,source:verifiedSource,definition:{...importedSettings.definition,objectives:REPOSITORY_GOAL_PRESETS.slice(0,4).map((goal,index)=>({...goal,id:`goal-${index}`})),selectionStrategy:'lexicographic',stop:{maxIterations:null},swarm:{mode:'islands',agents:4,maxInFlight:2},search:{method:'beam',beamWidth:3}}};
    const html=render(RepositoryRunCreate,{service,onCreated:()=>{},initialInput:input,limits:{maxInFlight:8,maxTrials:128}});
    for(const label of ['Primary goal metric','Secondary goal metric','Tertiary goal metric','Quaternary goal metric','Search method','Repository swarm topology','No user iteration cap'])assert.ok(html.includes(label),label);
    assert.ok(html.indexOf('Ranked optimization goals')<html.indexOf('Advanced source'));assert.ok(!/<details[^>]*class="repo-workbench-json"[^>]*open/.test(html));
    const prepare=[...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].find(row=>row[2]==='Prepare experiment');assert.ok(prepare);assert.ok(!prepare[1].includes('disabled'));
    const invalid={...input,definition:{...input.definition,objectives:[{...input.definition.objectives[0],metric:'custom-not-installed'}]}};
    const blocked=render(RepositoryRunCreate,{service,onCreated:()=>{},initialInput:invalid});assert.ok(blocked.includes('compatible installed evaluator'));
    const blockedPrepare=[...blocked.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].find(row=>row[2]==='Prepare experiment');assert.match(blockedPrepare[1],/disabled/);
  });
  checked('workbench makes imported provenance explicit and keeps delivery separate',()=>{
    const run={id:'run-ui',name:'Pinned module search',execution:projection,candidates:[{id:'candidate-ui',label:'Candidate one',status:'completed',eligible:true,metrics:{test_failures:0}}],provenance:{kind:'imported-snapshot',verified:true}};
    const result=render(RepositoryWorkbench,{service,initialRunId:run.id,initialState:{runs:[run],run,capabilities:{profiles:[{id:'workerd-module-v1',configured:true,supportsExecution:true}]}}});
    for(const text of ['Pinned module search','Imported verified snapshot','Export selected evidence','Candidate one','Runway receiver is not configured.'])assert.ok(result.includes(text),text);
  });
  checked('read-only candidate inspection shows the chosen row without exposing actions for another candidate',()=>{
    const workspace={available:true,workspace:{id:'workspace-ui',role:'viewer'}};
    const html=render(RepositoryWorkbench,{service,workspace,initialRunId:reviewedRun.id,initialState:{runs:[reviewedRun],run:reviewedRun,selectedCandidateId:'regression'}});
    assert.ok(html.includes('Loading selected candidate evidence'));assert.ok(html.includes('regression-assignment'));assert.ok(!html.includes('winner-only'));assert.ok(html.includes('Not evaluated for this candidate'));
    assert.ok(html.includes('Recorded goal priorities'));
    assert.ok(!/<select[^>]*aria-label="Repository candidate evidence"[^>]*disabled/.test(html));
    for(const row of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g))if(/Approve candidate|Request handoff/.test(row[2]))assert.match(row[1],/disabled/);
  });
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window'),oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  try{
    globalThis.window={location:{hash:'#repositories'}};globalThis.localStorage={getItem:()=>null};
    const {default:App,parseWorkspaceRoute}=await import(new URL('app.mjs',directory).href);
    checked('repository routes preserve exact run identity and do not select a retrieval campaign view',()=>{
      assert.deepEqual(parseWorkspaceRoute('#repositories/run-ui'),{view:'repositories',id:'run-ui'});assert.deepEqual(parseWorkspaceRoute('#repositories/run%3Ascoped'),{view:'repositories',id:'run:scoped'});assert.deepEqual(parseWorkspaceRoute('#repositories/%broken'),{view:'repositories',id:''});
    });
    checked('repository App navigation has its own view and no synthetic badge',()=>{
      for(const hash of ['#repositories','#repositories/run-ui']){
        window.location.hash=hash;const html=render(App,{});assert.ok(html.includes('view-repositories'));assert.ok(html.includes('Repository research'));assert.ok(html.includes('aria-label="Repositories"'));assert.ok(!html.includes('Simulated results'));assert.ok(!html.includes('local demo available'));assert.ok(!html.includes('prototype-badge'));
        if(hash.endsWith('/run-ui'))assert.ok(html.includes('Loading repository experiment'));
      }
    });
  }finally{if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else delete globalThis.window;if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage;}
}finally{await rm(directory,{recursive:true,force:true});}
console.log(`Repository execution UI/client: ${checks} scenarios passed.`);
