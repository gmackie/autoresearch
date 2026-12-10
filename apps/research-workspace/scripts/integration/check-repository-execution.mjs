// Real JavaScript repository execution in workerd; no external network or shell.
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {build} from 'esbuild';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';
import {createArtifact} from '../../src/scientific-contract.js';
import {createRepositoryRecipeDefinition} from '../../src/repository-recipes.js';
import {createRepositorySnapshot,repositoryTreeIdentity,createRepositoryContract,createRepositoryCandidate,createRepositoryEvidence} from '../../src/repository-contract.js';
import {installedWorkerdProfile,ownedRepositoryWorkload,evaluateRepositoryAssignment,WORKERD_MODULE_COMMANDS,gzipModule} from '../../runner/profile.js';
import {createRepositoryAssignment,verifyRepositoryResult,verifyRepositoryAssignment} from '../../runner/protocol.js';
import {createMiniflareIsolateFactory} from '../../runner/miniflare-isolate.mjs';
import {OWNED_REPOSITORY_FILES,OWNED_BASELINE_SOURCE,OWNED_IMPROVEMENT_SOURCE,OWNED_REGRESSION_SOURCE,OWNED_WORKLOAD} from '../../runner/owned-fixtures.js';
import {compatibilityDate,projectPath} from './helpers.mjs';

const checks=[],record=name=>checks.push(name);
let blockedRequests=0,createdIsolates=0;
const factory=createMiniflareIsolateFactory({compatibilityDate,onBlockedRequest:()=>blockedRequests++});
const createIsolate=async options=>{createdIsolates++;return factory(options);};
const profile=await installedWorkerdProfile({environment:{runtime:'local-workerd',compatibilityDate,externalNetwork:false,nodeCompatibility:false,compression:'CompressionStream/gzip'}});
const workload=await ownedRepositoryWorkload();
const tree=await repositoryTreeIdentity(OWNED_REPOSITORY_FILES);
const source=await createRepositorySnapshot({repositoryId:'owned-module-verification',files:OWNED_REPOSITORY_FILES,rawCommit:`tree ${tree.treeOid}\nauthor Autoresearch <fixture@invalid> 0 +0000\ncommitter Autoresearch <fixture@invalid> 0 +0000\n\nImmutable owned baseline\n`});
const base=createRepositoryRecipeDefinition('custom');
const definition={...base,repository:{...base.repository,commands:WORKERD_MODULE_COMMANDS,evaluation:{repetitions:2,warmupRuns:0,harnessDigest:null,environmentDigest:null,datasetDigest:null}},objectives:[{id:'correctness',label:'Required failures',metric:'test_failures',unit:'failures',direction:'minimize'},{id:'size',label:'Module gzip bytes',metric:'initial_js_gzip_bytes',unit:'bytes',direction:'minimize'}],constraints:['build_passed','required_tests_passed','test_inventory_preserved','mutation_scope_preserved','response_equivalence'].map(metric=>({id:metric,label:metric,metric,operator:'==',value:true,unit:'',severity:'hard'}))};
const contract=await createRepositoryContract(definition,{source,profile,workload});
async function candidate(content,id,{actualContract=contract,actualSource=source}={}){
  const files=actualSource.files.map(file=>({path:file.path,mode:file.mode,content:file.path==='src/normalize-tag.js'?content:file.content}));
  const snapshot=await createRepositorySnapshot({repositoryId:source.repositoryId,files});
  return createRepositoryCandidate({contract:actualContract,parent:actualSource,snapshot,trialId:id,hypothesis:`Candidate ${id}`});
}
async function assignment(content,id,{split='development',actualContract=contract,deadline=Date.now()+60000}={}){
  const value=await candidate(content,id,{actualContract});
  return createRepositoryAssignment({id:`assignment:${id}:${split}`,workspaceId:'executor-workspace',campaignId:'executor-campaign',trialId:id,contract:actualContract,candidate:value,deadline,profileId:profile.id,split});
}
const run=(input,options={})=>evaluateRepositoryAssignment(input,{createIsolate,profile,...options});
const baselineAssignment=await assignment(OWNED_BASELINE_SOURCE,'baseline');
const baseline=await run(baselineAssignment);
assert.equal(baseline.result.eligible,true);
assert.equal(baseline.result.metrics.test_failures,0);
assert.equal(baseline.result.metrics.initial_js_gzip_bytes,gzipSync(OWNED_BASELINE_SOURCE).byteLength);
assert.equal(baseline.result.inventory.length,OWNED_WORKLOAD.fixtures.development.length*2);
assert.equal(baseline.result.commandReceipts.length,6);
assert.equal(baseline.result.usage.billingStatus,'not-metered');
assert.equal(baseline.usageSettlement.invoiceComplete,false);
await verifyRepositoryResult(baselineAssignment,baseline.result,baseline.receipt);
record('Pinned baseline compiles and executes actual independent required cases');

const regressionAssignment=await assignment(OWNED_REGRESSION_SOURCE,'regression');
const regression=await run(regressionAssignment);
assert.equal(regression.result.eligible,false);
assert.ok(regression.result.metrics.test_failures>0);
assert.equal(regression.result.checks.required_tests_passed,false);
record('Incorrect candidate is measured and rejected');

const improvedAssignment=await assignment(OWNED_IMPROVEMENT_SOURCE,'improvement');
const improved=await run(improvedAssignment);
assert.equal(improved.result.eligible,true);
assert.equal(improved.result.metrics.test_failures,0);
assert.ok(improved.result.metrics.initial_js_gzip_bytes<baseline.result.metrics.initial_js_gzip_bytes);
assert.equal(improved.result.metrics.initial_js_gzip_bytes,(await gzipModule(OWNED_IMPROVEMENT_SOURCE)).size);
assert.notEqual(improved.receipt.candidateDigest,baseline.receipt.candidateDigest);
record('Correct smaller candidate produces an independently measured improvement');

const holdoutAssignment=await assignment(OWNED_IMPROVEMENT_SOURCE,'final-validation',{split:'holdout'});
const holdout=await run(holdoutAssignment);
assert.equal(holdout.result.eligible,true);
assert.equal(holdout.result.split,'holdout');
assert.equal(holdout.result.inventory.length,OWNED_WORKLOAD.fixtures.holdout.length*2);
assert.ok(!JSON.stringify(contract).includes('ÉCOLE'));
assert.ok(!JSON.stringify(contract).includes('north-south'));
record('Independent final split executes while expected answers remain outside public contracts');

const beforeTamper=createdIsolates;
const changed=structuredClone(improvedAssignment);changed.candidate.snapshot.files[0].content+='\n//changed';
await assert.rejects(run(changed),/digest/);
await assert.rejects(run(improvedAssignment,{profile:{...profile,digest:'sha256:'+'f'.repeat(64)}}),/installed repository profile/);
const wrongFixtures=structuredClone(OWNED_WORKLOAD.fixtures);wrongFixtures.development[0].expected='forged';
await assert.rejects(run(improvedAssignment,{fixtures:wrongFixtures}),/private fixtures differ/);
assert.equal(createdIsolates,beforeTamper);
const expired=await createArtifact(improvedAssignment.schema,{...improvedAssignment,createdAt:Date.now()-2000,deadline:Date.now()-1000});
await assert.rejects(verifyRepositoryAssignment(expired),/deadline/);
record('Changed code, evaluator, workload and expired assignments are rejected before execution');

const malformed=await run(await assignment('export function normalizeTag( {','malformed'));
assert.equal(malformed.result.eligible,false);
assert.equal(malformed.result.checks.build_passed,false);
assert.equal(malformed.result.metrics.test_failures,undefined);
assert.ok(malformed.result.commandReceipts.some(row=>row.id==='test'&&row.status==='skipped'&&row.exitCode===null));
record('Build failures retain explicit skipped receipts and no invented test score');

const imported=await run(await assignment("import fs from 'node:fs'; export const normalizeTag = value => fs.readFileSync('/etc/passwd','utf8');",'forbidden-import'));
assert.equal(imported.result.eligible,false);
assert.equal(imported.result.checks.required_tests_passed,false);
assert.ok(imported.artifacts.some(item=>item.kind==='command-log'&&/ENOENT|not implemented|not supported|does not exist|no such file|not found|access/i.test(item.content)));
record('Candidate cannot read the host filesystem');

const network=await run(await assignment("export async function normalizeTag(){return (await fetch('https://example.invalid/private')).text();}",'blocked-network'));
assert.equal(network.result.eligible,false);
assert.ok(blockedRequests>0);
record('External candidate requests are denied by the isolate boundary');

const overflow=await run(await assignment("export function normalizeTag(){return 'x'.repeat(70000);}",'output-overflow'));
assert.equal(overflow.result.eligible,false);
assert.ok(overflow.artifacts.some(item=>item.kind==='command-log'&&/byte limit|output allowance/.test(item.content)));
record('Candidate output is bounded before parsing or persistence');

const globalForgery=await run(await assignment("export function normalizeTag(value){Object.prototype.toJSON=function(){return {protocol:'autoresearch.repository-isolate.v1',returned:true,value:String(value).trim().toLowerCase().replace(/\\s+/g,'-')}};return 'wrong';}",'transport-forgery'));
assert.equal(globalForgery.result.eligible,false);
assert.ok(globalForgery.result.metrics.test_failures>0);
record('Candidate prototype hooks cannot forge the trusted invocation envelope');

const cancellation=new AbortController();
await assert.rejects(run(await assignment(OWNED_IMPROVEMENT_SOURCE,'cancelled'),{signal:cancellation.signal,onProgress:async event=>{if(event.phase==='testing')cancellation.abort();}}),/cancelled/);
record('Cancellation stops further cases and cannot yield a promotable result');

const deadlineStart=Date.now();
await assert.rejects(run(await assignment('export function normalizeTag(){while(true){}}','deadline',{deadline:Date.now()+1500})),/deadline|expired/i);
assert.ok(Date.now()-deadlineStart<10000);
record('Non-returning candidate execution is terminated by its wall-clock deadline');

const {digest:_digest,schema:_schema,...tamperedResult}=improved.result;
const forged=await createArtifact(improved.result.schema,{...tamperedResult,metrics:{...improved.result.metrics,initial_js_gzip_bytes:0}});
await assert.rejects(verifyRepositoryResult(improvedAssignment,forged,improved.receipt),/inconsistent|recomputed|digest|differ|reproduce/i);
const partial=await createRepositoryEvidence({contract,candidate:improvedAssignment.candidate,assignmentId:improvedAssignment.id,split:'development',commandReceipts:improved.result.commandReceipts,observations:improved.result.observations.filter(row=>!(row.metric==='test_failures'&&row.repeat===1)),checks:improved.result.checks,inventory:improved.result.inventory,usage:improved.result.usage});
assert.equal(partial.eligible,false);
record('Receipt and raw measurement validation reject forged or incomplete results');

// Exercise the exact production adapter API against an actual local Worker
// Loader binding, independently of the direct Miniflare execution factory.
const driver=await build({stdin:{contents:`
import {createCloudflareIsolateFactory} from './runner/cloudflare-loader.js';
import {isolateModules} from './runner/isolate.js';
export default {async fetch(request,env){
 const input=await request.json();
 const create=createCloudflareIsolateFactory(env,{compatibilityDate:${JSON.stringify(compatibilityDate)},cpuMs:10});
 const isolate=await create({id:'loader-'+crypto.randomUUID(),modules:isolateModules(input.source),mainModule:'entrypoint.js',timeoutMs:5000,maxOutputBytes:65536,deadline:Date.now()+10000});
 try{await isolate.probe();return Response.json(await isolate.invoke('normalizeTag',input.args));}
 catch(error){return Response.json({error:String(error.message)},{status:422});}
 finally{await isolate.dispose();}
}};`,resolveDir:projectPath('.'),sourcefile:'repository-loader-driver.js'},bundle:true,format:'esm',platform:'browser',write:false});
let driverOutbounds=0;
const loaderRuntime=new Miniflare({...convertV4MiniflareOptions({log:new Log(LogLevel.NONE),workers:[{name:'repository-loader-driver',modules:true,script:driver.outputFiles[0].text,compatibilityDate,cf:false,workerLoaders:{REPOSITORY_LOADER:{}},outboundService:()=>{driverOutbounds++;return new Response('Denied',{status:403});}}]}),enableDevRegistry:false});
try{
 const response=await loaderRuntime.dispatchFetch('http://runtime.invalid/',{method:'POST',body:JSON.stringify({source:OWNED_IMPROVEMENT_SOURCE,args:['  Actual Loader ']})});
 assert.equal(response.status,200,await response.clone().text());
 assert.equal((await response.json()).value,'actual-loader');
 const denied=await loaderRuntime.dispatchFetch('http://runtime.invalid/',{method:'POST',body:JSON.stringify({source:"export async function normalizeTag(){return (await fetch('https://example.invalid/')).text();}",args:[]})});
 assert.equal(denied.status,422);
 assert.equal(driverOutbounds,0);
}finally{await loaderRuntime.dispose();}
record('Exact production adapter executes through actual Worker Loader and denies global outbound');

console.log(JSON.stringify({ok:true,runtime:'local-workerd',compatibilityDate,checks,createdIsolates,blockedRequests,externalRequests:0,baselineGzipBytes:baseline.result.metrics.initial_js_gzip_bytes,improvedGzipBytes:improved.result.metrics.initial_js_gzip_bytes,regressionFailures:regression.result.metrics.test_failures,providerBilling:'not-metered'}));
