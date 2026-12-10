/** Repository experiment plans. These are specifications, never executable scorers. */
import {normalizeSystemLinks,validateSystemLinks} from './system-links.js';

export const REPOSITORY_PLAN_SCHEMA='autoresearch.repository-plan.v1';
export const REPOSITORY_EXPORT_SCHEMA='autoresearch.repository-experiment.v1';
const clone=value=>structuredClone(value);
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const plain=value=>!!value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const HASH=/^sha256:[a-f0-9]{64}$/;
const requireValue=(condition,message)=>{if(!condition)throw new Error(message);};
function keys(value,allowed,label){requireValue(plain(value),`${label} must be an object.`);for(const key of Object.keys(value))requireValue(allowed.includes(key),`Unsupported ${label.toLowerCase()} field: ${key}.`);}
function string(value,label,max=256){requireValue(typeof value==='string'&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value),`${label} must be text without control characters (up to ${max} characters).`);return value.trim();}
function relativePath(value,label,{glob=false}={}){const path=string(value,label);requireValue(path!==''&&!path.startsWith('/')&&!path.includes('\\')&&!path.includes(':')&&!path.split('/').includes('..')&&!path.split('/').includes('')&&(glob||!/[?*\[\]{}]/.test(path)),`${label} must be a relative repository ${glob?'path or glob':'path'} without traversal.`);return path;}
function paths(value,label){requireValue(Array.isArray(value)&&value.length<=32,`${label} must contain at most 32 paths.`);return [...new Set(value.map((entry,index)=>relativePath(entry,`${label} ${index+1}`,{glob:true})))];}

export const REPOSITORY_KINDS=freeze([
 {id:'frontend',label:'Frontend',description:'Pages, components, bundles, and browser behavior.'},
 {id:'backend',label:'Backend',description:'APIs, databases, throughput, and resource use.'},
 {id:'fullstack',label:'Full stack',description:'Critical journeys across the browser, API, and data layer.'},
 {id:'custom',label:'Any repo',description:'Verification and custom measurable goals.'},
]);
export const REPOSITORY_STACKS=freeze([
 {id:'node',label:'JavaScript / TypeScript'}, {id:'python',label:'Python'},
 {id:'go',label:'Go'}, {id:'rust',label:'Rust'}, {id:'custom',label:'Custom commands'},
]);
export const DEFAULT_PROTECTED_PATHS=freeze(['**/tests/**','**/test/**','**/e2e/**','**/research/**','**/__tests__/**','**/__snapshots__/**','**/*.test.*','**/*.spec.*']);

const metric=(id,label,unit,direction,description,aggregation,sampleUnit)=>({id:`repo-${id}`,label,metric:id,unit,direction,target:null,description,aggregation,sampleUnit,category:'Repository',binding:'repository-runner-required'});
export const REPOSITORY_GOALS=freeze([
 metric('lab_lcp_ms','Improve lab loading time','ms','minimize','Largest Contentful Paint in a pinned browser/device/network lab profile. This is not field p75 Core Web Vitals.','median','page-load'),
 metric('lab_tbt_ms','Reduce lab blocking time','ms','minimize','Total Blocking Time in a pinned lab run; it is not Interaction to Next Paint.','median','page-load'),
 metric('lab_cls','Reduce lab layout shift','score','minimize','Cumulative Layout Shift in the selected lab journeys and viewport.','median','page-load'),
 metric('initial_js_gzip_bytes','Reduce initial JavaScript','bytes','minimize','Gzip size of the fixed initial route asset set, with compressor and build configuration pinned.','sum','asset'),
 metric('transferred_bytes','Transfer fewer bytes','bytes','minimize','Actual transferred resource bytes for the same route/journey and cache policy.','median','journey'),
 metric('build_duration_ms','Reduce build time','ms','minimize','Repeated clean builds in the same runner image and cache policy.','median','build'),
 metric('automated_a11y_serious','Fix serious accessibility findings','findings','minimize','Serious and critical automated accessibility findings across the fixed routes. Automated checks do not establish full conformance.','sum','check'),
 metric('keyboard_journey_failures','Fix keyboard journeys','failures','minimize','Failures in pinned keyboard navigation, focus, and interaction assertions.','sum','journey'),
 metric('unapproved_visual_diffs','Reduce unapproved visual differences','differences','minimize','Screenshot comparisons against human-approved baselines with the OS, browser, fonts, and viewport fixed.','sum','snapshot'),
 metric('component_failures','Fix component regressions','failures','minimize','Failed required component assertions without changing test inventory.','sum','test'),
 metric('api_p95_ms','Reduce API p95 latency','ms','minimize','95th percentile of complete request timings for a pinned workload, including an explicit error/timeout policy.','p95','request'),
 metric('api_p99_ms','Reduce API p99 latency','ms','minimize','99th percentile for the same load schedule; preserve failed and timed-out requests in the evidence.','p99','request'),
 metric('throughput_rps','Increase sustained throughput','requests/s','maximize','Completed requests per measured second under a fixed load schedule and required latency/error gates.','rate','request'),
 metric('request_error_rate','Reduce request errors','percent','minimize','100 times failed and timed-out requests divided by all attempted requests.','ratio','request'),
 metric('cpu_ms_per_request','Use less CPU per request','ms/request','minimize','Measured service CPU time divided by accounted requests at a pinned workload.','ratio','request'),
 metric('peak_memory_mb','Reduce peak memory','MB','minimize','Peak measured process/container memory under the fixed workload.','max','sample'),
 metric('query_p95_ms','Reduce measured query p95','ms','minimize','95th percentile of measured execution time for fixed queries, data, and cache policy; not estimated planner cost.','p95','query'),
 metric('query_buffer_reads','Reduce database buffer reads','reads','minimize','Actual buffer reads for a fixed query corpus and cache policy; retain plans and result equivalence.','sum','query'),
 metric('rows_examined','Examine fewer rows','rows','minimize','Executed rows examined for the same query corpus and result set.','sum','query'),
 metric('journey_pass_rate','Complete required journeys','percent','maximize','100 times passing required journeys divided by the unchanged journey inventory.','ratio','journey'),
 metric('journey_p95_ms','Reduce end-to-end journey p95','ms','minimize','95th percentile of full successful journey durations with failures/timeouts separately required and recorded.','p95','journey'),
 metric('test_failures','Fix required test failures','failures','minimize','Failed tests in an immutable required test inventory, including skipped or missing required cases.','sum','test'),
 metric('test_duration_ms','Reduce test suite time','ms','minimize','Elapsed time for the same test inventory and runner resources.','median','suite'),
 metric('flake_rate','Reduce test flakiness','percent','minimize','Percent of required cases with inconsistent outcomes across independent fresh repetitions.','ratio','test'),
]);
const rule=(id,label,description)=>({id:`repo-${id}`,label,metric:id,operator:'==',value:true,unit:'',severity:'hard',valueType:'boolean',description});
export const REPOSITORY_CONSTRAINTS=freeze([
 rule('build_passed','Build succeeds','The declared build exits successfully; retain its command and log digest.'),
 rule('required_tests_passed','Required tests pass','All required cases pass. Missing, removed, or skipped required cases fail this gate.'),
 rule('test_inventory_preserved','Preserve required checks','Protect test assertions, test selection, and approved snapshots from candidate edits.'),
 rule('mutation_scope_preserved','Stay inside allowed files','The candidate diff is inside allowed paths and excludes every protected path.'),
 rule('critical_journeys_passed','Critical journeys pass','The pinned critical browser/API/data journeys all complete successfully.'),
 rule('auth_checks_passed','Preserve authorization behavior','Tenant isolation and authentication/authorization regression cases pass.'),
 rule('response_equivalence','Preserve results','API/query outputs remain equivalent under pinned assertions.'),
 rule('schema_contract_passed','Preserve API and data contracts','Required API compatibility and schema/migration assertions pass.'),
 rule('load_slo_passed','Meet workload SLOs','The pinned error, timeout, latency, and throughput thresholds all pass.'),
 rule('visual_baseline_approved','Protect approved visuals','Baseline images and comparison settings remain human-approved and immutable.'),
]);
const goalFor=id=>{const item=REPOSITORY_GOALS.find(goal=>goal.metric===id);requireValue(item,`Unknown recipe metric ${id}.`);const {aggregation,sampleUnit,category,binding,description,...goal}=item;return goal;};
const guardFor=id=>{const item=REPOSITORY_CONSTRAINTS.find(rule=>rule.metric===id);requireValue(item,`Unknown recipe guardrail ${id}.`);const {description,valueType,...guard}=item;return guard;};
const common=['build_passed','test_inventory_preserved','mutation_scope_preserved'];
const recipe=(id,kind,label,description,goals,gates,defaultSearch,evaluator,mutationHints,requiresPreview=false)=>({id,version:1,kind,label,description,objectives:goals.map((id,index)=>({...goalFor(id),rank:index+1,priority:['primary','secondary','tertiary','quaternary'][index]})),constraints:[...new Set([...common,...gates])].map(guardFor),defaultSearch,evaluator,mutationHints,requiresPreview});
export const REPOSITORY_RECIPES=freeze([
 recipe('frontend-performance','frontend','Page speed','Improve loading and responsiveness under a fixed browser profile.',['lab_lcp_ms','lab_tbt_ms','lab_cls','transferred_bytes'],['required_tests_passed','critical_journeys_passed'],'greedy','Lighthouse CI + browser journeys',['Split routes and reduce blocking work','Optimize images, fonts, and cache behavior'],true),
 recipe('frontend-bundle','frontend','Bundle size','Reduce shipped code while keeping required interactions working.',['initial_js_gzip_bytes','transferred_bytes','lab_lcp_ms','build_duration_ms'],['required_tests_passed','critical_journeys_passed'],'greedy','Build manifest + compressed asset sizes + browser runs',['Remove unused dependencies and code','Compare imports, splitting, and compression']),
 recipe('frontend-accessibility','frontend','Accessibility','Reduce automated findings and keyboard failures in required journeys.',['automated_a11y_serious','keyboard_journey_failures','journey_pass_rate','component_failures'],['critical_journeys_passed'],'greedy','axe + keyboard assertions + manual review',['Fix semantics, labels, focus, and keyboard behavior','Retain manual assessment outside automated scores'],true),
 recipe('frontend-visual','frontend','Visual consistency','Compare component and page alternatives against approved visuals.',['unapproved_visual_diffs','component_failures','lab_cls','journey_pass_rate'],['critical_journeys_passed','visual_baseline_approved'],'best-of-n','Pinned browser screenshots + component assertions',['Compare layout and component alternatives','Keep approved snapshots protected'],true),
 recipe('backend-api','backend','API latency','Reduce the response-time tail under a fixed workload.',['api_p95_ms','api_p99_ms','cpu_ms_per_request','peak_memory_mb'],['required_tests_passed','schema_contract_passed','auth_checks_passed','load_slo_passed'],'greedy','Load generator + contract tests + runtime telemetry',['Reduce repeated work and allocations','Compare serialization, caching, and batching']),
 recipe('backend-throughput','backend','Throughput','Increase sustained capacity within latency and error limits.',['throughput_rps','api_p95_ms','request_error_rate','cpu_ms_per_request'],['required_tests_passed','load_slo_passed','response_equivalence'],'coordinate','Pinned load schedule + threshold checks',['Sweep concurrency, pooling, or batch settings','Keep offered load and duration fixed']),
 recipe('backend-database','backend','Database efficiency','Make fixed queries cheaper while preserving their results.',['query_p95_ms','query_buffer_reads','rows_examined','cpu_ms_per_request'],['required_tests_passed','response_equivalence','schema_contract_passed'],'greedy','Query corpus + actual plans + result assertions',['Compare query shape and indexes','Pin fixtures, schema, and warm/cold cache policy']),
 recipe('backend-resources','backend','Resource efficiency','Use less CPU and memory for the same completed work.',['cpu_ms_per_request','peak_memory_mb','api_p95_ms','throughput_rps'],['required_tests_passed','response_equivalence','load_slo_passed'],'coordinate','Pinned workload + CPU/memory accounting',['Sweep bounded cache, pool, and batch sizes','Compare allocations and background work']),
 recipe('fullstack-journey','fullstack','Critical journeys','Repair end-to-end behavior across the UI, API, and data layer.',['journey_pass_rate','test_failures','journey_p95_ms','request_error_rate'],['auth_checks_passed','schema_contract_passed'],'greedy','Browser/API/data assertions in an isolated preview',['Improve one failing user journey at a time','Keep fixtures and acceptance assertions fixed'],true),
 recipe('fullstack-performance','fullstack','End-to-end performance','Compare cross-layer changes against the same deployed journey.',['journey_p95_ms','api_p95_ms','lab_lcp_ms','transferred_bytes'],['required_tests_passed','critical_journeys_passed','auth_checks_passed','load_slo_passed'],'best-of-n','Runway preview + browser/load evidence',['Compare rendering, request waterfalls, and data fetching','Pin the preview environment and source revision'],true),
 recipe('verification','custom','Test reliability','Repair failures and flakes without weakening the required suite.',['test_failures','flake_rate','test_duration_ms','component_failures'],[],'greedy','Pinned test inventory + fresh repeated suites',['Change implementation within allowed paths','Do not remove assertions or required tests']),
 recipe('custom','custom','Custom experiment','Define goals, guardrails, and a measurement plan for this repo.',['test_failures'],[],'greedy','User-specified evaluator binding',['Name metrics returned by an actual evaluator']),
]);
export const recipeById=id=>REPOSITORY_RECIPES.find(recipe=>recipe.id===id)||null;

/** Suggestions are argv arrays. They are never passed to a shell by this app. */
export function repositoryCommands(stack='node',root='.'){
 const commands={
  node:[['build','npm','run','build'],['test','npm','test'],['evaluate','npm','run','research:eval']],
  python:[['build','python','-m','compileall','-q','.'],['test','python','-m','pytest'],['evaluate','python','research/evaluate.py']],
  go:[['build','go','build','./...'],['test','go','test','./...'],['evaluate','go','run','./research/evaluate']],
  rust:[['build','cargo','build','--release'],['test','cargo','test'],['evaluate','cargo','run','--release','--bin','research-evaluate']],
  custom:[['build'],['test'],['evaluate']],
 }[stack];
 requireValue(commands,'Choose a supported command template.');
 return commands.map(([id,...argv])=>({id,argv,cwd:root}));
}
export function normalizeRepositoryPlan(raw){
 if(raw==null)return null;
 keys(raw,['schema','kind','recipeId','recipeVersion','stack','root','allowedPaths','protectedPaths','commands','evaluation'],'Repository plan');
 requireValue(raw.schema===undefined||raw.schema===REPOSITORY_PLAN_SCHEMA,'Unsupported repository plan schema.');
 const selected=recipeById(raw.recipeId||'custom');requireValue(selected,'Unknown repository recipe.');
 requireValue(raw.recipeVersion===undefined||raw.recipeVersion===selected.version,'Unsupported repository recipe version.');
 const kind=raw.kind||selected.kind,stack=raw.stack||'node';
 requireValue(REPOSITORY_KINDS.some(item=>item.id===kind),'Unknown repository kind.');
 requireValue(selected.id==='custom'||selected.kind==='custom'||kind===selected.kind,'Repository kind does not match the recipe.');
 requireValue(REPOSITORY_STACKS.some(item=>item.id===stack),'Unknown repository command template.');
 const root=relativePath(raw.root??'.','Repository root');
 const commands=raw.commands??repositoryCommands(stack,root);requireValue(Array.isArray(commands)&&commands.length<=8,'Use at most eight command steps.');
 const normalizedCommands=commands.map(command=>{keys(command,['id','argv','cwd'],'Repository command');requireValue(typeof command.id==='string'&&/^[a-z][a-z0-9-]{0,39}$/.test(command.id),'Command steps need a short unique ID.');requireValue(Array.isArray(command.argv)&&command.argv.length<=32,'Commands must use an argv array with at most 32 entries.');const argv=command.argv.map((entry,index)=>{string(entry,`Command ${command.id} argument ${index+1}`,512);return entry;});requireValue(!argv.length||argv[0].trim().length>0,'Command program must not be empty.');return {id:command.id,argv,cwd:relativePath(command.cwd??root,`Command ${command.id} directory`)};});
 requireValue(new Set(normalizedCommands.map(command=>command.id)).size===normalizedCommands.length,'Command step IDs must be unique.');
 const e=raw.evaluation??{};keys(e,['repetitions','warmupRuns','harnessDigest','environmentDigest','datasetDigest'],'Evaluation plan');
 const repetitions=e.repetitions??5,warmupRuns=e.warmupRuns??1;
 // Empty numbers and partial digest text are retained while editing a draft.
 const numericDraft=value=>(typeof value==='number'&&Number.isFinite(value))||(typeof value==='string'&&value.length<=32&&(value===''||value.trim()!==''&&Number.isFinite(Number(value))));
 requireValue(numericDraft(repetitions),'Repetitions must be numeric.');
 requireValue(numericDraft(warmupRuns),'Warmup runs must be numeric.');
 const digest=key=>e[key]==null||e[key]===''?null:string(e[key],key,128);
 return freeze({schema:REPOSITORY_PLAN_SCHEMA,kind,recipeId:selected.id,recipeVersion:selected.version,stack,root,allowedPaths:paths(raw.allowedPaths??['src/**'],'Allowed paths'),protectedPaths:paths(raw.protectedPaths??DEFAULT_PROTECTED_PATHS,'Protected paths'),commands:normalizedCommands,evaluation:{repetitions:repetitions===''?'':Number(repetitions),warmupRuns:warmupRuns===''?'':Number(warmupRuns),harnessDigest:digest('harnessDigest'),environmentDigest:digest('environmentDigest'),datasetDigest:digest('datasetDigest')}});
}
export function validateRepositoryPlan(raw){
 let plan;try{plan=normalizeRepositoryPlan(raw);}catch(error){return [{section:'repository',message:error.message}];}
 if(!plan)return [];
 const errors=[],add=message=>errors.push({section:'repository',message});
 if(!plan.allowedPaths.length)add('Choose at least one allowed repository path.');
 if(!plan.protectedPaths.length)add('Protect the evaluation harness and required test paths.');
 for(const id of ['build','test','evaluate'])if(!plan.commands.some(command=>command.id===id&&command.argv.length))add(`Set the ${id} command as a program and arguments.`);
 if(!Number.isInteger(plan.evaluation.repetitions)||plan.evaluation.repetitions<1||plan.evaluation.repetitions>30)add('Use between 1 and 30 fresh evaluation repetitions.');
 if(!Number.isInteger(plan.evaluation.warmupRuns)||plan.evaluation.warmupRuns<0||plan.evaluation.warmupRuns>10)add('Use between 0 and 10 warmup runs.');
 for(const key of ['harnessDigest','environmentDigest','datasetDigest'])if(plan.evaluation[key]!==null&&!HASH.test(plan.evaluation[key]))add(`${key} must be sha256: followed by 64 lowercase hexadecimal characters, or left unset in a draft.`);
 return errors;
}

export function createRepositoryRecipeDefinition(id,{current={},stack}={}){
 const selected=recipeById(id);requireValue(selected,`Unknown repository recipe: ${id}.`);
 const input=current.optimization?{...current,...current.optimization}:current;
 const previous=input.repository?normalizeRepositoryPlan(input.repository):null;
 const actualStack=stack||previous?.stack||'node';
 const repository=normalizeRepositoryPlan({kind:selected.kind,recipeId:id,stack:actualStack,root:previous?.root||'.',allowedPaths:previous?.allowedPaths|| (selected.kind==='fullstack'?['apps/**','packages/**']:['src/**']),protectedPaths:previous?.protectedPaths||DEFAULT_PROTECTED_PATHS,commands:previous&&actualStack===previous.stack?clone(previous.commands):repositoryCommands(actualStack,previous?.root||'.'),evaluation:previous?.evaluation||{repetitions:5,warmupRuns:1,harnessDigest:null,environmentDigest:null,datasetDigest:null}});
 return {name:input.name||selected.label,description:input.description||selected.description,project:input.project||'No project',scope:`${selected.kind==='custom'?'Repository':REPOSITORY_KINDS.find(kind=>kind.id===selected.kind).label} · ${selected.label}`,systemLinks:normalizeSystemLinks(input.systemLinks),repository,objectives:clone(selected.objectives),constraints:clone(selected.constraints),selectionStrategy:'lexicographic',search:{schema:'autoresearch.search-policy.v1',method:selected.defaultSearch,batchSize:4,beamWidth:3,restartAfter:8,seed:0},stop:{maxIterations:null,budgetUsd:25,maxMinutes:null,plateauTrials:null,stopOnTarget:false,...input.stop},swarm:{mode:'solo',agents:1,maxInFlight:1,strategy:'hill-climb',...input.swarm},runner:{kind:'repository-plan'}};
}

export function repositoryReadiness(definition={}){
 const input=definition.optimization?{...definition,...definition.optimization}:definition;
 const issues=validateRepositoryPlan(input.repository),selected=recipeById(input.repository?.recipeId);
 let links;try{links=normalizeSystemLinks(input.systemLinks);}catch{links=null;}
 const source=links?.source,plan=input.repository;
 const sourceReady=!!source?.repositoryId&&/^[a-f0-9]{40}$/.test(source?.revision||'')&&/^[a-f0-9]{40}$/.test(source?.treeOid||'')&&HASH.test(source?.manifestDigest||'');
 const requirements=[
  {id:'plan',label:'Valid command and file plan',met:!!plan&&!issues.length,detail:issues.length?issues.map(issue=>issue.message).join(' '):'Commands, allowed and protected paths, and repetition settings have valid structure.'},
  {id:'source',label:'Pinned Source revision',met:sourceReady,detail:'Repository ID, full commit and tree OIDs, and snapshot manifest digest are required.'},
  ...[['harnessDigest','Pinned evaluator'],['environmentDigest','Pinned environment'],['datasetDigest','Pinned workload / fixtures']].map(([key,label])=>({id:key,label,met:HASH.test(plan?.evaluation?.[key]||''),detail:key==='environmentDigest'?'Include runtime/image, browser/device, resource limits, network and cache policy.':key==='datasetDigest'?'Include route/query/test inventory, data fixtures, load schedule, and exclusion/error policy.':'The harness and metric/gate definitions must be independently versioned and protected.'})),
  ...(selected?.requiresPreview?[{id:'runway',label:'Pinned Runway preview',met:!!links?.runway?.workspaceId&&!!links?.runway?.deploymentId&&validateSystemLinks({runway:links.runway}).length===0,detail:'Record the isolated deployment used for browser or end-to-end measurements; a reference is not verification.'}]:[]),
  {id:'runner',label:'Compatible repository evaluator',met:false,detail:'No repository-code evaluator is installed. The connected service-runner protocol currently evaluates retrieval configurations only.'},
 ];
 return {status:'runner-required',ready:false,requirements,missing:requirements.filter(item=>!item.met),issues};
}

/** Export enough to implement a runner without implying that a draft is evidence. */
export function exportRepositoryPlan(definition={}){
 const input=definition.optimization?{...definition,...definition.optimization}:definition;
 const repository=normalizeRepositoryPlan(input.repository);requireValue(repository,'Choose a repository recipe before exporting.');
 const systemLinks=normalizeSystemLinks(input.systemLinks),linkIssues=validateSystemLinks(systemLinks);
 const safeDefinition={name:typeof input.name==='string'?input.name:'',description:typeof input.description==='string'?input.description:'',scope:typeof input.scope==='string'?input.scope:'',repository:clone(repository),systemLinks:clone(systemLinks),search:input.search?clone(input.search):null,selectionStrategy:input.selectionStrategy||'lexicographic',objectives:clone(input.objectives||[]),constraints:clone(input.constraints||[]),stop:clone(input.stop||{}),swarm:clone(input.swarm||{}),runner:{kind:'repository-plan'}};
 const metrics=(input.objectives||[]).map(goal=>{const known=REPOSITORY_GOALS.find(item=>item.metric===goal.metric);return{metric:goal.metric,unit:goal.unit||'',direction:goal.direction,aggregation:known?.aggregation||'custom-required',sampleUnit:known?.sampleUnit||'custom-required',missing:'block',binding:'repository-runner-required'};});
 return {schema:REPOSITORY_EXPORT_SCHEMA,version:1,executionStatus:'not-executed',definition:safeDefinition,measurements:metrics,requiredEvidence:['exact source and candidate tree/patch identities','harness, environment, and workload digests','raw timing/sample artifacts including errors and timeouts','command exits and unchanged required test inventory','per-repetition results and independent final validation','runner assignment, bounded usage, and immutable receipt'],readiness:{...repositoryReadiness(safeDefinition),linkIssues},notes:['Command suggestions need verification against this repository; this application does not execute them.','Search-policy settings, concurrency, and ranked goal selection are separate.','Repeated lab runs do not establish field percentiles or statistical independence.']};
}

export function repositoryCapabilities(){return {schema:REPOSITORY_PLAN_SCHEMA,configured:false,status:'runner-required',supportsPlans:true,supportsExecution:false,recipes:REPOSITORY_RECIPES.map(({id,version,kind,label,defaultSearch,evaluator})=>({id,version,kind,label,defaultSearch,evaluator})),reason:'Plans can be saved and exported. No evaluator for arbitrary frontend, backend, or full-stack repository code is installed.'};}
