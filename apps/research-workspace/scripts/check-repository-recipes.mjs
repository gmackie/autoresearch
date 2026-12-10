import assert from 'node:assert/strict';
import {REPOSITORY_RECIPES,REPOSITORY_GOALS,REPOSITORY_STACKS,REPOSITORY_PLAN_SCHEMA,createRepositoryRecipeDefinition,normalizeRepositoryPlan,validateRepositoryPlan,repositoryReadiness,exportRepositoryPlan,repositoryCapabilities,repositoryCommands} from '../src/repository-recipes.js';
import {normalizeGoalContract,validateGoalContract,createDefaultGoalContract} from '../src/goal-catalog.js';
import {createBenchmarkCampaignInput} from '../src/scientific-contract.js';

const tests=[];const test=(name,run)=>tests.push({name,run});
const sha=letter=>`sha256:${letter.repeat(64)}`;
const links={kanbanger:{workspaceId:'team',projectId:'project',name:'User project'},source:{repositoryId:'source-repo',revision:'a'.repeat(40),treeOid:'b'.repeat(40),manifestDigest:sha('c')},runway:{workspaceId:'team',deploymentId:'preview-1'}};

test('all twelve recipes declare valid ordered goals, guards and an explicit planning mode',()=>{
 assert.equal(REPOSITORY_RECIPES.length,12);
 assert.equal(new Set(REPOSITORY_RECIPES.map(recipe=>recipe.id)).size,12);
 for(const recipe of REPOSITORY_RECIPES){
  const definition=createRepositoryRecipeDefinition(recipe.id);
  assert.equal(definition.runner.kind,'repository-plan');
  assert.equal(definition.repository.recipeVersion,recipe.version);
  assert.equal(definition.stop.maxIterations,null);
  const normalized=normalizeGoalContract(definition);
  assert.deepEqual(validateGoalContract(normalized),[],recipe.id);
  assert.equal(normalized.objectives[0].priority,'primary');
  if(recipe.id!=='custom')assert.equal(normalized.objectives[3].priority,'quaternary');
  assert.ok(definition.constraints.every(rule=>rule.severity==='hard'));
  assert.equal(repositoryReadiness(definition).ready,false);
 }
});
test('recipe selection retains project pins, limits and swarm settings',()=>{
 const current={name:'Keep my name',description:'My actual brief',systemLinks:links,stop:{maxIterations:7,budgetUsd:19,plateauTrials:3},swarm:{mode:'islands',agents:6,maxInFlight:3,strategy:'diverse-islands'}};
 const changed=createRepositoryRecipeDefinition('fullstack-performance',{current});
 assert.equal(changed.name,current.name);assert.equal(changed.description,current.description);
 assert.equal(changed.systemLinks.source.revision,links.source.revision);assert.equal(changed.systemLinks.runway.deploymentId,'preview-1');
 assert.equal(changed.stop.maxIterations,7);assert.equal(changed.stop.budgetUsd,19);assert.equal(changed.swarm.agents,6);
 assert.equal(changed.search.method,'best-of-n');assert.equal(changed.repository.kind,'fullstack');
});
test('plans are detached, deeply immutable and roundtrip without loss',()=>{
 const source=structuredClone(createRepositoryRecipeDefinition('backend-api').repository);
 const normalized=normalizeRepositoryPlan(source);source.commands[0].argv[0]='changed';
 assert.equal(normalized.commands[0].argv[0],'npm');assert.ok(Object.isFrozen(normalized.commands[0].argv));
 assert.deepEqual(normalizeRepositoryPlan(JSON.parse(JSON.stringify(normalized))),normalized);
});
test('command templates cover five stacks and are suggestions, never executed',()=>{
 for(const stack of REPOSITORY_STACKS){const commands=repositoryCommands(stack.id,'services/api');assert.equal(commands.length,3);assert.ok(commands.every(c=>c.cwd==='services/api'));if(stack.id==='custom')assert.ok(commands.every(c=>c.argv.length===0));}
 const plan=createRepositoryRecipeDefinition('custom',{stack:'custom'}).repository;
 assert.equal(validateRepositoryPlan(plan).filter(issue=>issue.message.includes('command')).length,3);
 assert.throws(()=>repositoryCommands('invented'),/supported/);
});
test('argv retains literal spaces and empty arguments without interpreting shell syntax',()=>{
 const plan=structuredClone(createRepositoryRecipeDefinition('backend-api').repository);
 plan.commands[0].argv=['tool',' spaced value ','','$(not-executed)','`literal`'];
 assert.deepEqual(normalizeRepositoryPlan(plan).commands[0].argv,plan.commands[0].argv);
 plan.commands[0].argv=[' '];assert.throws(()=>normalizeRepositoryPlan(plan),/program/);
 plan.commands[0].argv=['tool','\n'];assert.throws(()=>normalizeRepositoryPlan(plan),/control/);
});
test('unknown and credential-like fields fail closed at each nested schema',()=>{
 const plan=structuredClone(createRepositoryRecipeDefinition('backend-api').repository);
 for(const extra of [{token:'secret'},{configured:true},{schema:'v999'},{recipeVersion:2}])assert.throws(()=>normalizeRepositoryPlan({...plan,...extra}));
 assert.throws(()=>normalizeRepositoryPlan({...plan,evaluation:{...plan.evaluation,env:{TOKEN:'secret'}}}));
 assert.throws(()=>normalizeRepositoryPlan({...plan,commands:[{id:'build',argv:['npm'],secret:'secret'}]}));
 assert.throws(()=>normalizeRepositoryPlan({...plan,commands:'npm run build'}));
 assert.throws(()=>normalizeRepositoryPlan({...plan,kind:'frontend'}),/does not match/);
});
test('relative scopes and command roots reject traversal and absolute paths',()=>{
 const plan=createRepositoryRecipeDefinition('backend-api').repository;
 for(const root of ['../outside','/etc','a/../b','C:\\temp','https://example.test','a//b'])assert.throws(()=>normalizeRepositoryPlan({...plan,root}));
 assert.throws(()=>normalizeRepositoryPlan({...plan,allowedPaths:['../**']}));
 assert.throws(()=>normalizeRepositoryPlan({...plan,commands:[{id:'build',argv:['npm'],cwd:'/tmp'}]}));
 assert.ok(plan.protectedPaths.includes('**/*.test.*'));assert.ok(plan.protectedPaths.includes('**/__snapshots__/**'));
});
test('partial draft values survive while malformed numbers never turn into JSON null defaults',()=>{
 const plan=createRepositoryRecipeDefinition('backend-api').repository;
 const partial=normalizeRepositoryPlan({...plan,evaluation:{repetitions:'',warmupRuns:'',harnessDigest:'sha256:abc'}});
 assert.equal(partial.evaluation.repetitions,'');assert.equal(partial.evaluation.harnessDigest,'sha256:abc');
 assert.equal(validateRepositoryPlan(partial).length,3);
 for(const value of ['oops','NaN','Infinity',' ',Infinity,{},null]){
  if(value===null)continue; // null intentionally uses an unset field's default.
  assert.throws(()=>normalizeRepositoryPlan({...plan,evaluation:{repetitions:value}}));
 }
 for(const value of [0,31,1.5])assert.ok(validateRepositoryPlan({...plan,evaluation:{repetitions:value}}).length);
 assert.equal(normalizeRepositoryPlan({...plan,evaluation:{repetitions:'6',warmupRuns:'0'}}).evaluation.repetitions,6);
});
test('all provider and evaluator pins still leave execution explicitly unavailable',()=>{
 const definition=createRepositoryRecipeDefinition('fullstack-performance',{current:{systemLinks:links}});
 const pinned={...definition,repository:{...definition.repository,evaluation:{repetitions:5,warmupRuns:1,harnessDigest:sha('d'),environmentDigest:sha('e'),datasetDigest:sha('f')}}};
 const readiness=repositoryReadiness(pinned);assert.equal(readiness.ready,false);assert.equal(readiness.status,'runner-required');
 assert.deepEqual(readiness.missing.map(item=>item.id),['runner']);
 const incompletePreview=repositoryReadiness({...pinned,systemLinks:{...links,runway:{deploymentId:'preview-only'}}});
 assert.equal(incompletePreview.requirements.find(item=>item.id==='runway').met,false);
 assert.equal(repositoryCapabilities().supportsExecution,false);assert.equal(repositoryCapabilities().configured,false);
});
test('exports retain immutable identifiers and measured definitions without claiming observations',()=>{
 const definition=createRepositoryRecipeDefinition('frontend-performance',{current:{systemLinks:links}});
 const exported=exportRepositoryPlan({...definition,token:'do-not-export',receipt:{invented:true}});
 assert.equal(exported.executionStatus,'not-executed');assert.equal(exported.definition.repository.schema,REPOSITORY_PLAN_SCHEMA);
 assert.equal(exported.definition.runner.kind,'repository-plan');assert.equal(exported.definition.systemLinks.source.revision,links.source.revision);
 assert.equal(exported.measurements[0].metric,'lab_lcp_ms');assert.equal(exported.measurements[0].aggregation,'median');
 assert.ok(!JSON.stringify(exported).includes('do-not-export'));assert.ok(!Object.hasOwn(exported,'observations'));
 assert.ok(exported.requiredEvidence.some(item=>item.includes('timeouts')));
});
test('legacy retrieval contracts have no repository or search identity added',()=>{
 const original=createBenchmarkCampaignInput();const normalized=normalizeGoalContract(original);
 assert.ok(!Object.hasOwn(normalized,'repository'));assert.ok(!Object.hasOwn(normalized,'search'));
 assert.equal(normalizeRepositoryPlan(null),null);
 const withPlan=createRepositoryRecipeDefinition('backend-api');const upgraded=createDefaultGoalContract({name:'Draft',optimization:withPlan});
 assert.equal(upgraded.repository.recipeId,'backend-api');assert.equal(upgraded.search.method,'greedy');
});
test('lab, tail, and accessibility recipes declare distinct sample units and aggregations',()=>{
 const byMetric=Object.fromEntries(REPOSITORY_GOALS.map(goal=>[goal.metric,goal]));
 assert.equal(byMetric.api_p95_ms.aggregation,'p95');assert.equal(byMetric.lab_lcp_ms.aggregation,'median');
 assert.match(byMetric.lab_tbt_ms.description,/not Interaction/);assert.match(byMetric.automated_a11y_serious.description,/do not establish full/);
 assert.match(byMetric.query_p95_ms.description,/not estimated planner cost/);
});

for(const {name,run} of tests){await run();console.log(`PASS ${name}`);}
console.log(`Repository recipes: ${tests.length} checks passed.`);
