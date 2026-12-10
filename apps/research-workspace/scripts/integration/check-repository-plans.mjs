// Actual workerd routing, authorization, draft persistence and process recovery.
// Commands and Source/Runway identities are isolated fixtures; nothing executes.
import assert from 'node:assert/strict';
import {rm} from 'node:fs/promises';
import {build} from 'esbuild';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';
import {buildBackendModules,projectPath,tempDirectory,compatibilityDate} from './helpers.mjs';
import {createRepositoryRecipeDefinition,REPOSITORY_RECIPES} from '../../src/repository-recipes.js';

const directory=await tempDirectory('autoresearch-repository-plans-'),token=crypto.randomUUID()+crypto.randomUUID();
const [backend,site]=await Promise.all([buildBackendModules(),build({entryPoints:[projectPath('worker/index.js')],bundle:true,write:false,format:'esm',platform:'browser'})]);
let externalRequests=0,mf;
const options={...convertV4MiniflareOptions({resourcePersistencePath:directory,log:new Log(LogLevel.ERROR),workers:[
 {name:'site',modules:true,script:site.outputFiles[0].text,compatibilityDate,cf:false,bindings:{RESEARCH_SERVICE_TOKEN:token,RESEARCH_BACKEND_ORIGIN:'https://runtime.invalid'},outboundService:'runtime'},
 {name:'runtime',modules:backend.modules,modulesRoot:backend.modulesRoot,compatibilityDate,cf:false,bindings:{RESEARCH_SERVICE_TOKEN:token},durableObjects:{WORKSPACES:{className:'WorkspaceDO',useSQLite:true},CAMPAIGNS:{className:'CampaignDO',useSQLite:true},TRIALS:{className:'TrialDO',useSQLite:true},DELIVERIES:{className:'DeliveryDO',useSQLite:true}},outboundService:()=>{externalRequests++;return new Response('External requests disabled',{status:503});}},
]}),enableDevRegistry:false};
async function api(path,body,actor='plan-owner',workspace){
 const response=await mf.dispatchFetch(`http://localhost/api/research${path}`,{method:body===undefined?'GET':'POST',headers:{'oai-authenticated-user-id':actor,origin:'http://localhost',...(workspace?{'x-research-workspace':workspace}:{}),...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return {status:response.status,body:await response.json()};
}
const links={kanbanger:{workspaceId:'fixture-workspace',projectId:'fixture-project'},source:{repositoryId:'fixture-repo',revision:'a'.repeat(40),treeOid:'b'.repeat(40),manifestDigest:'sha256:'+'c'.repeat(64)},runway:{workspaceId:'fixture-workspace',deploymentId:'fixture-preview'}};
try{
 mf=new Miniflare(options);
 const workspace=(await api('/workspace')).body.workspace.id;
 const catalog=await api('/paradigms');assert.equal(catalog.status,200);assert.equal(catalog.body.recipes.length,12);assert.equal(catalog.body.search.methods.length,6);assert.equal(catalog.body.repositoryPlans.supportsExecution,false);
 const capabilities=(await api('/runtime')).body.capabilities;assert.equal(capabilities.repositoryPlans.configured,false);assert.equal(capabilities.search.methods.length,6);assert.ok(!capabilities.runners.some(r=>r.kind==='repository-plan'));
 assert.equal((await api('/paradigms',undefined,'different-user',workspace)).status,403);
 const savedDefinitions=new Map();
 for(const recipe of REPOSITORY_RECIPES){
  const definition=createRepositoryRecipeDefinition(recipe.id,{current:{name:`Plan ${recipe.id}`,systemLinks:links,stop:{maxIterations:null,budgetUsd:13}}});
  savedDefinitions.set(recipe.id,definition);
  const body={action:'draft.save',idempotencyKey:`save-${recipe.id}`,record:{id:`draft-${recipe.id}`,name:definition.name,definition}};
  const saved=await api('/workspace/commands',body);assert.equal(saved.status,200,JSON.stringify(saved.body));
  const replay=await api('/workspace/commands',body);assert.equal(replay.status,200);
  const rejected=await api(`/campaigns/${recipe.id}`,{campaign:definition});assert.equal(rejected.status,422);assert.match(rejected.body.error,/compatible code evaluator/);
 }
 const snapshots=(await api('/workspace')).body.state;assert.equal(snapshots.drafts.length,12);assert.equal(snapshots.campaigns.length,0);
 for(const draft of snapshots.drafts){assert.equal(draft.revision,1);assert.deepEqual(draft.definition,savedDefinitions.get(draft.definition.repository.recipeId));}
 const base=savedDefinitions.get('backend-api');
 for(const [index,campaign] of [{...base,runner:{kind:'benchmark'}},{...base,runner:{kind:'service',reservationUsd:1}},{...base,runner:undefined},{name:'Nested',runner:{kind:'benchmark'},optimization:{repository:base.repository}}].entries()){
  const rejected=await api(`/campaigns/bad-mode-${index}`,{campaign});assert.equal(rejected.status,422);assert.match(rejected.body.error,/compatible code evaluator/);
 }
 // Every accepted draft alias uses the same closed schema.
 for(const [index,definition] of [{...base,repository:{...base.repository,token:'forbidden'}},{optimization:{...base,search:{...base.search,configured:true}}},{optimizationContract:{...base,repository:{...base.repository,commands:[{id:'build',argv:['npm'],environment:{TOKEN:'forbidden'}}]}}}].entries()){
  assert.equal((await api('/workspace/commands',{action:'draft.save',idempotencyKey:`invalid-${index}`,record:{id:`invalid-${index}`,name:'Rejected',definition}})).status,422);
 }
 const incomplete={...base,repository:{...base.repository,evaluation:{repetitions:'',warmupRuns:0,harnessDigest:'sha256:partial'}},search:{...base.search,method:'random-restart',restartAfter:3}};
 assert.equal((await api('/workspace/commands',{action:'draft.save',idempotencyKey:'partial-save',record:{id:'draft-backend-api',name:'Incomplete pins',definition:incomplete,expectedRevision:1}})).status,200);
 const literal={...base,repository:{...base.repository,commands:[{id:'build',argv:['tool',' literal ','','$(never-run)'],cwd:'.'}]}};
 assert.equal((await api('/workspace/commands',{action:'draft.save',idempotencyKey:'literal-save',record:{id:'literal-command',name:'Literal command plan',definition:literal}})).status,200);
 const foreign=(await api('/workspace',undefined,'different-user')).body.state;assert.equal(foreign.drafts.length,0);
 const rpc=await mf.dispatchFetch('http://localhost/mcp',{method:'POST',headers:{'oai-authenticated-user-id':'plan-owner','content-type':'application/json','mcp-protocol-version':'2026-07-28'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'research_get_paradigms',arguments:{}}})});
 const result=await rpc.json();assert.equal(result.result.structuredContent.recipes.length,12);assert.equal(result.result.structuredContent.repositoryPlans.status,'runner-required');
 await mf.dispose();mf=new Miniflare(options);
 const recovered=(await api('/workspace')).body.state;assert.equal(recovered.drafts.length,13);assert.equal(recovered.campaigns.length,0);
 const updated=recovered.drafts.find(draft=>draft.id==='draft-backend-api');assert.equal(updated.revision,2);assert.equal(updated.definition.repository.evaluation.repetitions,'');assert.equal(updated.definition.repository.evaluation.harnessDigest,'sha256:partial');assert.equal(updated.definition.search.restartAfter,3);
 assert.deepEqual(recovered.drafts.find(draft=>draft.id==='literal-command').definition.repository.commands[0].argv,literal.repository.commands[0].argv);
 assert.equal(externalRequests,0);
 console.log(JSON.stringify({ok:true,runtime:'workerd',checks:['Authorized recipe and method catalog','Actual runner readiness','All recipe drafts persist idempotently','Repository execution cannot fall back to retrieval or simulation','Nested draft schemas reject extra fields','Incomplete pins and literal argv persist exactly','Workspace isolation','MCP paradigm discovery','SQLite process restart'],externalRequests,compatibilityDate}));
}finally{try{await mf?.dispose();}finally{await rm(directory,{recursive:true,force:true});}}
