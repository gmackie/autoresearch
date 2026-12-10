// Isolated source verification; does not contact the deployed research service.
import assert from 'node:assert/strict';
import {readFile,rm} from 'node:fs/promises';
import {projectPath,tempDirectory,compatibilityDate,waitUntil} from './helpers.mjs';
import {build} from 'esbuild';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';
import {createDefaultGoalContract} from '../../src/goal-catalog.js';
const token=crypto.randomUUID()+crypto.randomUUID();
const backend=await build({entryPoints:[projectPath('backend/worker.js')],bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
const site=await build({entryPoints:[projectPath('worker/index.js')],bundle:true,write:false,format:'esm',platform:'browser'});
const directory=await tempDirectory('autoresearch-site-bridge-');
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
 const contract=createDefaultGoalContract({name:'Site bridge verification',description:'Verify authenticated HTTP and WebSocket proxying inside workerd.'});contract.stop.maxIterations=1;
 assert.equal((await api('/campaigns/bridge',{campaign:contract})).status,201);
 assert.equal((await api('/campaigns/bridge/commands',{action:'step',idempotencyKey:'bad-origin'},{origin:'http://unrelated.test'})).status,403);
 const response=await api('/campaigns/bridge/stream',null,{upgrade:'websocket'});assert.equal(response.status,101);socket=response.webSocket;
 const frames=[];socket.addEventListener('message',event=>frames.push(JSON.parse(event.data)));socket.accept();
 const started=await api('/campaigns/bridge/commands',{action:'step',idempotencyKey:'one-step'});assert.equal(started.status,200);
 const stopped=await api('/campaigns/bridge/commands',{action:'stop',idempotencyKey:'one-stop'});assert.equal(stopped.status,200);
 await waitUntil(()=>frames.some(f=>f.type==='event'&&f.patch?.trials?.some(t=>t.phase==='cancelled')),'Cancelled trial event did not arrive.');
 assert.ok(frames.some(f=>f.type==='snapshot'));assert.ok(frames.some(f=>f.type==='event'&&f.patch?.trials?.some(t=>t.phase==='cancelled')));
 console.log(JSON.stringify({ok:true,runtime:'workerd',checks:['Site identity enforcement','server credential injection','HTTP route mapping','same-origin command enforcement','WebSocket upgrade forwarding','snapshot delivery through proxy','trial update delivery through proxy'],frames:frames.length,externalRequests:'disabled',compatibilityDate}));
}finally{socket?.close();try{await mf?.dispose();}finally{await rm(directory,{recursive:true,force:true});}}
