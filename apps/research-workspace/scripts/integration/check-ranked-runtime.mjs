// Isolated source verification; does not contact the deployed research service.
import assert from 'node:assert/strict';
import {readFile,rm} from 'node:fs/promises';
import {projectPath,tempDirectory,compatibilityDate,waitUntil} from './helpers.mjs';
import {build} from 'esbuild';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';
import {createDefaultGoalContract,GOAL_PRESETS,rankGoalObjectives} from '../../src/goal-catalog.js';
const token=crypto.randomUUID()+crypto.randomUUID();
const backend=await build({entryPoints:[projectPath('backend/worker.js')],bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
const site=await build({entryPoints:[projectPath('worker/index.js')],bundle:true,write:false,format:'esm',platform:'browser'});
const directory=await tempDirectory('autoresearch-ranked-runtime-');
const options={...convertV4MiniflareOptions({resourcePersistencePath:directory,log:new Log(LogLevel.ERROR),workers:[
 {name:'site',modules:true,script:site.outputFiles[0].text,compatibilityDate,cf:false,bindings:{RESEARCH_SERVICE_TOKEN:token,RESEARCH_BACKEND_ORIGIN:'https://runtime.invalid'},outboundService:'runtime'},
 {name:'runtime',modules:true,script:backend.outputFiles[0].text,compatibilityDate,cf:false,bindings:{RESEARCH_SERVICE_TOKEN:token},durableObjects:{WORKSPACES:{className:'WorkspaceDO',useSQLite:true},CAMPAIGNS:{className:'CampaignDO',useSQLite:true},TRIALS:{className:'TrialDO',useSQLite:true}},outboundService:()=>new Response('External requests disabled',{status:503})}
]}),enableDevRegistry:false};
let mf;
const headers={'oai-authenticated-user-id':'isolated-test-user',origin:'http://localhost'};
const api=(path,body,extra={})=>mf.dispatchFetch('http://localhost/api/research'+path,{method:body?'POST':'GET',headers:{...headers,...(body?{'content-type':'application/json'}:{}),...extra},body:body?JSON.stringify(body):undefined});
let socket;
try{
 mf=new Miniflare(options);
 assert.equal((await api('/runtime',null,{'oai-authenticated-user-id':''})).status,401);
 assert.equal((await api('/runtime')).status,200);
 const contract=createDefaultGoalContract({name:'Ranked runtime verification',description:'Verify four-priority contracts and persisted selection decisions.'});
 contract.objectives=rankGoalObjectives(['task-quality','cost','latency','input-tokens'].map(id=>({...GOAL_PRESETS.find(goal=>goal.id===id)})));
 contract.constraints=[];contract.selectionStrategy='lexicographic';contract.stop.maxIterations=4;
 contract.baselineMetrics={task_quality:80,cost_usd:.6,p95_latency_ms:5000,input_tokens:18000};
 const imported=[
  {id:'bridge-first',seq:1,metrics:{task_quality:81,cost_usd:.5,p95_latency_ms:4000,input_tokens:15000}},
  {id:'bridge-fourth',seq:2,metrics:{task_quality:81,cost_usd:.5,p95_latency_ms:4000,input_tokens:14000}},
  {id:'bridge-regression',seq:3,metrics:{task_quality:80.9,cost_usd:.01,p95_latency_ms:500,input_tokens:1000}}
 ].map(trial=>({...trial,campaign:'bridge',label:trial.id,phase:'completed',status:'completed',decision:'kept',eligible:true,cost:trial.metrics.cost_usd,score:trial.metrics.task_quality,startedAt:1,finishedAt:2}));
 const initialized=await api('/campaigns/bridge',{campaign:contract,trials:imported});assert.equal(initialized.status,201);
 const initial=await initialized.json();assert.equal(initial.runtime.engineVersion,'research-runtime-v3');
 assert.deepEqual(initial.state.campaigns[0].objectives.map(goal=>goal.priority),['primary','secondary','tertiary','quaternary']);
 assert.deepEqual(initial.state.campaigns[0].objectives.map(goal=>goal.rank),[1,2,3,4]);
 assert.equal(initial.state.campaigns[0].bestTrialId,'bridge-try-0002');
 assert.equal(initial.state.trials.find(trial=>trial.id==='bridge-try-0002').importedSourceId,'bridge-fourth');
 assert.equal(initial.state.trials.find(trial=>trial.id==='bridge-try-0003').metrics.task_quality,80.9);
 assert.deepEqual(initial.state.trials.map(trial=>trial.id),['bridge-try-0001','bridge-try-0002','bridge-try-0003']);
 assert.equal((await api('/campaigns/bridge/commands',{action:'step',idempotencyKey:'bad-origin'},{origin:'http://unrelated.test'})).status,403);
 const response=await api('/campaigns/bridge/stream',null,{upgrade:'websocket'});assert.equal(response.status,101);socket=response.webSocket;
 const frames=[];socket.addEventListener('message',event=>frames.push(JSON.parse(event.data)));socket.accept();
 const started=await api('/campaigns/bridge/commands',{action:'step',idempotencyKey:'one-step'});assert.equal(started.status,200);
 const deadline=Date.now()+25000;let settled;
 while(Date.now()<deadline){settled=await(await api('/campaigns/bridge')).json();if(settled.state.trials.every(trial=>trial.phase==='completed'))break;await new Promise(resolve=>setTimeout(resolve,500));}
 const completed=settled.state.trials.find(trial=>trial.seq===4);assert.equal(completed?.phase,'completed');
 assert.equal(completed.selectionDecision.comparisons.length,4);assert.equal(completed.selectionDecision.strategy,'lexicographic');
 assert.ok(completed.selectionDecision.reason);assert.equal(settled.state.campaigns[0].reservedUsd,0);
 await waitUntil(()=>frames.some(f=>f.type==='event'&&f.patch?.trials?.some(t=>t.phase==='completed'&&t.selectionDecision?.comparisons?.length===4)),'Four-goal result event did not arrive.');
 assert.ok(frames.some(f=>f.type==='snapshot'));assert.ok(frames.some(f=>f.type==='event'&&f.patch?.trials?.some(t=>t.phase==='completed'&&t.selectionDecision?.comparisons?.length===4)));
 console.log(JSON.stringify({ok:true,runtime:'workerd',checks:['Site identity enforcement','server credential injection','HTTP route mapping','same-origin command enforcement','WebSocket upgrade forwarding','snapshot delivery through proxy','quaternary incumbent selection','higher-priority regression rejection','rank preservation through API and SQLite','four-goal selection decision through live stream'],frames:frames.length,externalRequests:'disabled',compatibilityDate}));
}finally{socket?.close();try{await mf?.dispose();}finally{await rm(directory,{recursive:true,force:true});}}
