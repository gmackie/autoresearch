import {canonicalJson,createArtifact,hashArtifact} from '../src/scientific-contract.js';
import {createRepositoryProfile,createRepositoryWorkload,createRepositoryEvidence,verifyRepositoryWorkload,hashRepositoryBytes} from '../src/repository-contract.js';
import {createRepositoryReceipt,verifyRepositoryAssignment} from './protocol.js';
import {isolateModules,ISOLATE_WRAPPER} from './isolate.js';
import {OWNED_WORKLOAD} from './owned-fixtures.js';
import {REPOSITORY_IMPLEMENTATION_DIGEST} from './implementation-pin.js';

export const WORKERD_MODULE_PROFILE_ID='workerd-module-v1';
export const WORKERD_MODULE_COMMANDS=Object.freeze([
  {id:'build',argv:['autoresearch-js','build'],cwd:'.'},
  {id:'test',argv:['autoresearch-js','test'],cwd:'.'},
  {id:'evaluate',argv:['autoresearch-js','evaluate'],cwd:'.'},
]);
export const workerdModuleCommands=(root='.')=>WORKERD_MODULE_COMMANDS.map(command=>({...command,argv:[...command.argv],cwd:root}));
export const WORKERD_MODULE_METRICS=Object.freeze([
  {metric:'test_failures',unit:'failures',aggregation:'sum',sampleUnit:'test'},
  {metric:'initial_js_gzip_bytes',unit:'bytes',aggregation:'sum',sampleUnit:'asset'},
  {metric:'build_duration_ms',unit:'ms',aggregation:'median',sampleUnit:'build'},
  {metric:'test_duration_ms',unit:'ms',aggregation:'median',sampleUnit:'suite'},
  {metric:'flake_rate',unit:'percent',aggregation:'ratio',sampleUnit:'test'},
]);
export const WORKERD_MODULE_CHECKS=Object.freeze(['build_passed','required_tests_passed','test_inventory_preserved','mutation_scope_preserved','response_equivalence']);
export const WORKERD_MODULE_HARNESS_SPEC=Object.freeze({
  id:'autoresearch.workerd-module-harness',version:1,wrapper:ISOLATE_WRAPPER,
  source:'one UTF-8 JavaScript ESM entry module; dependencies are not installed',
  build:'compile and initialize module in a fresh isolated Worker, then probe its trusted entrypoint',
  assertions:'host compares canonical JSON return values against private installed cases; expected values never enter the candidate isolate',
  repetition:'fresh isolate per warmup and measured repetition; fixed case order from immutable workload',
  compression:'gzip the exact entry module bytes with the environment-pinned CompressionStream implementation; no transfer, field, browser, CPU or p95 claim',
  flakiness:'fraction of required case IDs whose passed/failed outcomes differ across fresh measured repetitions',
  commands:WORKERD_MODULE_COMMANDS,metrics:WORKERD_MODULE_METRICS,checks:WORKERD_MODULE_CHECKS,
});

export async function installedWorkerdProfile({entrypoint='src/normalize-tag.js',environment={runtime:'cloudflare-worker-loader',compatibilityDate:'2026-12-06',cpuMs:10,subRequests:0,externalNetwork:false,compression:'CompressionStream/gzip'}}={}) {
  return createRepositoryProfile({id:WORKERD_MODULE_PROFILE_ID,version:1,runtime:environment.runtime,entrypoint,
    harnessDigest:await hashArtifact({specification:WORKERD_MODULE_HARNESS_SPEC,implementationDigest:REPOSITORY_IMPLEMENTATION_DIGEST}),environmentDigest:await hashArtifact(environment),
    metrics:WORKERD_MODULE_METRICS,checks:WORKERD_MODULE_CHECKS,limits:{timeoutMs:15000,maxOutputBytes:65536}});
}
export const ownedRepositoryWorkload=()=>createRepositoryWorkload(OWNED_WORKLOAD);

export async function gzipModule(source) {
  const bytes=new TextEncoder().encode(source);
  const stream=new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const compressed=new Uint8Array(await new Response(stream).arrayBuffer());
  return {size:compressed.byteLength,digest:await hashRepositoryBytes(compressed),sourceDigest:await hashRepositoryBytes(bytes),sourceBytes:bytes.byteLength};
}

function active(assignment,signal) {
  if(signal?.aborted){const error=new Error('Repository assignment cancelled.');error.name='AbortError';throw error;}
  if(Date.now()>=assignment.deadline)throw new Error('Repository assignment deadline expired.');
}
function sameResult(actual,expected) {try{return canonicalJson(actual)===canonicalJson(expected);}catch{return false;}}

/** Execute independently measured repository code in an injected real isolate. */
export async function evaluateRepositoryAssignment(assignment,{createIsolate,profile,fixtures=OWNED_WORKLOAD.fixtures,signal,onProgress=async()=>{}}={}) {
  await verifyRepositoryAssignment(assignment);
  if(typeof createIsolate!=='function')throw new Error('No compatible repository isolate adapter is installed.');
  if(!profile||profile.id!==WORKERD_MODULE_PROFILE_ID||profile.digest!==assignment.contract.profile.digest)throw new Error('Assignment does not match the installed repository profile.');
  if(canonicalJson(assignment.contract.repository.commands)!==canonicalJson(workerdModuleCommands(assignment.contract.repository.root)))throw new Error('The installed module profile does not execute these commands. Choose its explicit adapter commands.');
  await verifyRepositoryWorkload(assignment.contract.workload,fixtures);
  const entryPath=assignment.contract.repository.root==='.'?profile.entrypoint:`${assignment.contract.repository.root}/${profile.entrypoint}`;
  const sourceFile=assignment.candidate.snapshot.files.find(file=>file.path===entryPath);
  if(!sourceFile||sourceFile.mode!=='100644'||!profile.entrypoint.endsWith('.js')&&!profile.entrypoint.endsWith('.mjs'))throw new Error('The installed profile needs one regular JavaScript ESM entry file.');
  const source=sourceFile.content,modules=isolateModules(source),cases=fixtures[assignment.split];
  const startedAt=Date.now(),commandReceipts=[],observations=[],inventory=[],artifacts=[];
  const checks=Object.fromEntries(WORKERD_MODULE_CHECKS.map(key=>[key,true]));
  const evaluation=assignment.contract.repository.evaluation,repetitions=evaluation.repetitions,warmupRuns=evaluation.warmupRuns;
  const allOutcomes=new Map(cases.map(row=>[row.id,[]]));
  const compression=await gzipModule(source);
  artifacts.push({kind:'javascript-module',path:entryPath,digest:compression.sourceDigest,bytes:compression.sourceBytes},{kind:'gzip-module',path:entryPath,digest:compression.digest,bytes:compression.size,compressor:'CompressionStream/gzip'});
  async function receipt(id,repeat,warmup,start,exitCode,stdout='',stderr='',status='executed',reason=null) {
    const finishedAt=Date.now(),command=assignment.contract.repository.commands.find(command=>command.id===id);
    if(new TextEncoder().encode(stdout).byteLength+new TextEncoder().encode(stderr).byteLength>profile.limits.maxOutputBytes)throw new Error('Repository command logs exceeded the pinned allowance.');
    const stdoutDigest=await hashRepositoryBytes(stdout),stderrDigest=await hashRepositoryBytes(stderr);
    commandReceipts.push({...command,repeat,warmup,status,reason,exitCode,stdoutDigest,stderrDigest,startedAt:start,finishedAt,durationMs:finishedAt-start});
    for(const [stream,content,digest] of [['stdout',stdout,stdoutDigest],['stderr',stderr,stderrDigest]]) if(content)artifacts.push({kind:'command-log',commandId:id,repeat,warmup,stream,digest,content,bytes:new TextEncoder().encode(content).byteLength});
  }
  const observation=(metric,repeat,samples)=>{
    const definition=profile.metrics.find(row=>row.metric===metric);
    observations.push({metric,unit:definition.unit,sampleUnit:definition.sampleUnit,repeat,warmup:false,samples});
  };
  for(let index=0;index<warmupRuns+repetitions;index++) {
    active(assignment,signal);
    const warmup=index<warmupRuns,repeat=warmup?index:index-warmupRuns;
    let isolate,built=false,buildError=null;
    const buildStart=Date.now();
    await onProgress({phase:'building',repeat,warmup});
    try {
      isolate=await createIsolate({id:`${assignment.digest.slice(7)}:${assignment.split}:${warmup?'warmup':'repeat'}:${repeat}`,modules,mainModule:'entrypoint.js',timeoutMs:profile.limits.timeoutMs,maxOutputBytes:profile.limits.maxOutputBytes,deadline:assignment.deadline,signal});
      const response=await isolate.probe();if(response?.built!==true)throw new Error('The trusted build probe did not complete.');built=true;
    } catch(error) {active(assignment,signal);buildError=String(error.message||error).slice(0,2048);checks.build_passed=false;}
    const buildDuration=Date.now()-buildStart;
    await receipt('build',repeat,warmup,buildStart,built?0:1,built?'JavaScript module compiled and initialized.\n':'',buildError||'');
    const testStart=Date.now(),caseLog=[];
    await onProgress({phase:'testing',repeat,warmup});
    try {
      if(built)for(const item of cases){
        active(assignment,signal);let passed=false,error=null;
        try{const response=await isolate.invoke(fixtures.exportName,item.args);passed=response.returned===true&&sameResult(response.value,item.expected);}
        catch(cause){active(assignment,signal);error=String(cause.message||cause).slice(0,1024);}
        const status=passed?'passed':'failed';caseLog.push({id:item.id,status,...(error?{error}:{})});
        if(!warmup){inventory.push({id:item.id,repeat,status});allOutcomes.get(item.id).push(status);}
      }
      else if(!warmup)for(const item of cases){inventory.push({id:item.id,repeat,status:'missing'});allOutcomes.get(item.id).push('missing');}
    }
    finally{await isolate?.dispose();}
    const testDuration=Date.now()-testStart,passed=built&&caseLog.length===cases.length&&caseLog.every(row=>row.status==='passed');
    if(!passed){checks.required_tests_passed=false;checks.response_equivalence=false;}
    await receipt('test',repeat,warmup,testStart,built?(passed?0:1):null,built?caseLog.map(row=>`${row.id}: ${row.status}${row.error?` (${row.error})`:''}`).join('\n')+'\n':'','',built?'executed':'skipped',built?null:'Build failed; no required tests were executed.');
    const measureStart=Date.now();
    await onProgress({phase:'measuring',repeat,warmup});
    if(!warmup){
      observation('initial_js_gzip_bytes',repeat,[{id:'entry-module',value:compression.size,status:'ok'}]);
      observation('build_duration_ms',repeat,[{id:'build',value:buildDuration,status:'ok'}]);
      if(built){
        observation('test_failures',repeat,caseLog.map(row=>({id:row.id,value:row.status==='passed'?0:1,status:row.status==='passed'?'ok':'failed'})));
        observation('test_duration_ms',repeat,[{id:'suite',value:testDuration,status:'ok'}]);
      }
    }
    await receipt('evaluate',repeat,warmup,measureStart,built?0:null,built?`Measured ${compression.size} gzip bytes; assertions evaluated outside the candidate isolate.\n`:'','',built?'executed':'skipped',built?null:'Build failed; the scientific result is ineligible and test measurements are unavailable.');
  }
  const flaky=[...allOutcomes.values()].filter(values=>new Set(values).size>1).length;
  for(let repeat=0;repeat<repetitions;repeat++)observations.push({metric:'flake_rate',unit:'percent',sampleUnit:'test',repeat,warmup:false,numerator:flaky,denominator:cases.length});
  active(assignment,signal);
  const finishedAt=Date.now(),usage={externalProviderCalls:0,externalChargeUsd:0,elapsedMs:finishedAt-startedAt,platformComputeBilling:'unpriced'};
  const result=await createRepositoryEvidence({contract:assignment.contract,candidate:assignment.candidate,assignmentId:assignment.id,split:assignment.split,commandReceipts,observations,checks,inventory,usage:{chargedUsd:0,final:true,wallMs:finishedAt-startedAt,receiptId:assignment.id,billingStatus:'not-metered'}});
  active(assignment,signal);
  const runnerReceipt=await createRepositoryReceipt(assignment,result,{startedAt,finishedAt,usage});
  const checkpoint=await createArtifact('autoresearch.repository-checkpoint.v1',{assignmentId:assignment.id,assignmentDigest:assignment.digest,contractDigest:assignment.contractDigest,candidateDigest:assignment.candidateDigest,resultDigest:result.digest,epoch:assignment.epoch,attempt:assignment.attempt,split:assignment.split,phase:'completed'});
  active(assignment,signal);
  return {result,receipt:runnerReceipt,checkpoint,artifacts,usage,usageSettlement:{status:'reconciled',final:true,chargedUsd:0,reservedUsd:0,scope:'external-runner-charges',platformCompute:'unpriced',invoiceComplete:false}};
}
