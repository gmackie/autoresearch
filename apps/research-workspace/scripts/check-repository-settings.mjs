import assert from 'node:assert/strict';
import {mkdir,rm} from 'node:fs/promises';
import {build} from 'esbuild';
import React from 'react';
import {renderToString} from 'react-dom/server';
import {REPOSITORY_GOAL_PRESETS,orderedRepositoryGoals,updateRepositorySettings,updateRepositoryGoal,moveRepositoryGoal,addRepositoryGoal,removeRepositoryGoal,repositorySwarmForMode,repositoryConcurrencyLimit,validateRepositorySettings} from '../src/repository-settings.js';
import {WORKERD_MODULE_METRICS} from '../runner/profile.js';
import {repositoryExampleInput,prepareRepositoryInput} from '../backend/repository-inputs.js';
import {SEARCH_METHODS} from '../src/search-policy.js';

let checks=0;
async function checked(name,run){await run();checks++;console.log(`PASS repository settings: ${name}`);}
const {input:example}=await repositoryExampleInput();
const fourGoals=addRepositoryGoal(addRepositoryGoal(example));
const clone=value=>structuredClone(value);

await checked('the five metric choices match the installed evaluator exactly',()=>{
  assert.deepEqual(REPOSITORY_GOAL_PRESETS.map(({metric,unit,aggregation})=>({metric,unit,aggregation})),WORKERD_MODULE_METRICS.map(({metric,unit,aggregation})=>({metric,unit,aggregation})));
  assert.equal(new Set(REPOSITORY_GOAL_PRESETS.map(goal=>goal.metric)).size,5);assert.ok(REPOSITORY_GOAL_PRESETS.every(goal=>Object.isFrozen(goal)));
});
await checked('settings edits preserve exact source, workload, domain, links and unrelated fields',()=>{
  const input={...example,workload:{privateFixtureDigest:'kept'},provenance:{kind:'supplied-evidence'},definition:{...example.definition,ownerNote:'retained',stop:{...example.definition.stop,opaque:'kept'},swarm:{...example.definition.swarm,opaque:'kept'}}},before=JSON.stringify(input);
  const next=updateRepositorySettings(input,{stop:{maxIterations:null},search:{method:'coordinate'},swarm:{agents:4,maxInFlight:2}});
  assert.equal(next.source,input.source);assert.equal(next.domain,input.domain);assert.equal(next.workload,input.workload);assert.equal(next.provenance,input.provenance);assert.equal(next.definition.repository,input.definition.repository);assert.equal(next.definition.systemLinks,input.definition.systemLinks);assert.equal(next.definition.constraints,input.definition.constraints);
  assert.equal(next.definition.ownerNote,'retained');assert.equal(next.definition.stop.opaque,'kept');assert.equal(next.definition.stop.maxMinutes,input.definition.stop.maxMinutes);assert.equal(next.definition.swarm.opaque,'kept');assert.equal(next.definition.search.seed,input.definition.search.seed);assert.equal(next.definition.selectionStrategy,input.definition.selectionStrategy);assert.equal(JSON.stringify(input),before);
  assert.throws(()=>updateRepositorySettings(input,{source:{}}),/Unsupported repository setting/);assert.throws(()=>updateRepositorySettings(input,{stop:{other:1}}),/Unsupported stop setting/);assert.throws(()=>updateRepositorySettings({},{}),/Load an experiment bundle/);
});
await checked('goal reorder explicitly rewrites primary through quaternary without mutating earlier data',()=>{
  const before=JSON.stringify(fourGoals),original=orderedRepositoryGoals(fourGoals),next=moveRepositoryGoal(fourGoals,3,-1),goals=orderedRepositoryGoals(next);
  assert.deepEqual(goals.map(goal=>goal.metric),[original[0].metric,original[1].metric,original[3].metric,original[2].metric]);assert.deepEqual(goals.map(goal=>goal.priority),['primary','secondary','tertiary','quaternary']);assert.deepEqual(goals.map(goal=>goal.rank),[1,2,3,4]);assert.equal(JSON.stringify(fourGoals),before);
  assert.equal(moveRepositoryGoal(fourGoals,0,-1),fourGoals);assert.equal(moveRepositoryGoal(fourGoals,3,1),fourGoals);assert.equal(next.source,fourGoals.source);assert.equal(next.definition.selectionStrategy,'lexicographic');
});
await checked('add and remove keep unique IDs, a minimum goal, and the supported sixteen-goal bound',()=>{
  let next=addRepositoryGoal(fourGoals);assert.equal(next.definition.objectives.at(-1).metric,'flake_rate');next=removeRepositoryGoal(next,1);next=addRepositoryGoal(next);
  assert.equal(new Set(next.definition.objectives.map(goal=>goal.id)).size,next.definition.objectives.length);assert.equal(next.definition.objectives.at(-1).metric,'initial_js_gzip_bytes');
  const one=updateRepositorySettings(example,{objectives:[example.definition.objectives[0]]});assert.equal(removeRepositoryGoal(one,0),one);
  let many=example;while(many.definition.objectives.length<16)many=addRepositoryGoal(many,'custom');assert.equal(many.definition.objectives[15].priority,'priority-16');assert.throws(()=>addRepositoryGoal(many),/at most 16/);
});
await checked('custom goals remain editable and disclose their evaluator requirement',()=>{
  const custom=addRepositoryGoal(example,'custom'),edited=updateRepositoryGoal(custom,2,{label:'Custom latency',metric:'custom_latency',unit:'ms',direction:'minimize',target:10});
  assert.equal(edited.definition.objectives[2].metric,'custom_latency');assert.ok(validateRepositorySettings(edited).some(issue=>issue.message.includes('compatible installed evaluator')));
  assert.equal(edited.source,example.source);assert.throws(()=>updateRepositoryGoal(custom,2,{source:{}}),/Only goal/);
  const measured={...example,definition:{...example.definition,objectives:example.definition.objectives.map((goal,index)=>index?goal:{...goal,measurement:{metric:'old'}})}};
  assert.equal(updateRepositoryGoal(measured,0,{label:'New label'}).definition.objectives[0].measurement,measured.definition.objectives[0].measurement);
  assert.equal(updateRepositoryGoal(measured,0,{metric:'flake_rate',unit:'percent'}).definition.objectives[0].measurement,undefined);
});
await checked('unset iteration caps serialize as null while invalid intermediate edits stay visible',()=>{
  const unbounded=updateRepositorySettings(example,{stop:{maxIterations:null}});assert.equal(JSON.parse(JSON.stringify(unbounded)).definition.stop.maxIterations,null);assert.deepEqual(validateRepositorySettings(unbounded),[]);
  for(const value of ['',0,-1,1.5,'12']){const changed=updateRepositorySettings(example,{stop:{maxIterations:value}});assert.equal(changed.definition.stop.maxIterations,value);assert.ok(validateRepositorySettings(changed).some(issue=>issue.field==='stop.maxIterations'));}
  const changed=updateRepositorySettings(example,{swarm:{agents:'',maxInFlight:''}});assert.equal(changed.definition.swarm.agents,'');assert.ok(validateRepositorySettings(changed).some(issue=>issue.field==='swarm.agents'));
});
await checked('topology, agent counts and installed concurrency ceilings are enforced independently',()=>{
  assert.deepEqual(repositorySwarmForMode(example.definition.swarm,'solo'),{mode:'solo',agents:1,maxInFlight:1,strategy:'hill-climb'});
  assert.deepEqual(repositorySwarmForMode({agents:12,maxInFlight:10},'islands',{maxInFlight:4}),{mode:'islands',agents:12,maxInFlight:4,strategy:'diverse-islands'});assert.equal(repositoryConcurrencyLimit(),8);
  const islands=updateRepositorySettings(example,{swarm:{mode:'islands',agents:1,maxInFlight:1}});assert.ok(validateRepositorySettings(islands).some(issue=>issue.field==='swarm.agents'));
  for(const swarm of [{agents:17,maxInFlight:1},{agents:2,maxInFlight:3},{agents:10,maxInFlight:9}])assert.ok(validateRepositorySettings(updateRepositorySettings(example,{swarm})).some(issue=>issue.field.startsWith('swarm.')));
  assert.ok(validateRepositorySettings(updateRepositorySettings(example,{swarm:{agents:5,maxInFlight:3}}),{limits:{maxInFlight:2}}).some(issue=>issue.field==='swarm.maxInFlight'));
  const opaque={...example,definition:{...example.definition,swarm:{...example.definition.swarm,opaque:'preserved'}}};assert.equal(updateRepositorySettings(opaque,{swarm:repositorySwarmForMode(opaque.definition.swarm,'solo')}).definition.swarm.opaque,'preserved');
});
await checked('ordered goals, optional cap, search and islands prepare a valid real scientific contract',async()=>{
  const original=JSON.stringify(example),originalSource=example.source,originalDomain=example.domain,baseline=await prepareRepositoryInput(example);
  let changed=moveRepositoryGoal(fourGoals,3,-1);changed=updateRepositorySettings(changed,{stop:{maxIterations:null},search:{method:'coordinate',seed:31},swarm:{mode:'islands',agents:3,maxInFlight:2,strategy:'diverse-islands'}});
  assert.deepEqual(validateRepositorySettings(changed),[]);const material=await prepareRepositoryInput(changed);
  assert.equal(changed.source,originalSource);assert.equal(changed.domain,originalDomain);assert.equal(material.source.digest,baseline.source.digest);assert.equal(material.contract.mutationDomainDigest,baseline.contract.mutationDomainDigest);assert.equal(material.contract.workload.digest,baseline.contract.workload.digest);assert.deepEqual(material.contract.systemLinks,baseline.contract.systemLinks);
  assert.deepEqual(material.definition.objectives.map(goal=>goal.priority),['primary','secondary','tertiary','quaternary']);assert.equal(material.definition.objectives[2].metric,'test_duration_ms');assert.equal(material.definition.stop.maxIterations,null);assert.equal(material.definition.search.method,'coordinate');assert.equal(material.definition.search.seed,31);assert.equal(material.definition.swarm.agents,3);assert.equal(material.definition.swarm.maxInFlight,2);assert.equal(material.definition.swarm.mode,'islands');assert.notEqual(material.contract.digest,baseline.contract.digest);assert.equal(JSON.stringify(example),original);
});
await checked('duplicate goals and invalid search settings are actionable without silent normalization',()=>{
  const duplicate=addRepositoryGoal(example,'test_failures');assert.ok(validateRepositorySettings(duplicate).some(issue=>issue.message.includes('distinct metric')));
  const changed=updateRepositorySettings(example,{search:{method:'beam',beamWidth:''}});assert.equal(changed.definition.search.beamWidth,'');assert.ok(validateRepositorySettings(changed).some(issue=>issue.field==='search'&&issue.message.includes('Beam width')));
  const stop=updateRepositorySettings(example,{stop:{stopOnTarget:true}});assert.ok(validateRepositorySettings(stop).some(issue=>issue.field==='stop.stopOnTarget'));
});

const directory=new URL('../node_modules/.cache/repository-settings-ui/',import.meta.url);
await mkdir(directory,{recursive:true});
try{
  const result=await build({entryPoints:{settings:'src/RepositorySettings.jsx'},bundle:true,platform:'node',format:'esm',packages:'external',loader:{'.css':'empty'},outdir:directory.pathname,outExtension:{'.js':'.mjs'},metafile:true,logLevel:'silent'});
  const {RepositorySettingsEditor,RepositorySettingsSummary}=await import(new URL('settings.mjs',directory).href);
  const render=(Component,props)=>renderToString(React.createElement(Component,props));
  function nodes(element,out=[]){if(Array.isArray(element))for(const child of element)nodes(child,out);else if(React.isValidElement(element)){out.push(element);nodes(element.props.children,out);}return out;}
  await checked('browser settings bundle does not import evaluator code or private fixtures',()=>{assert.ok(!Object.keys(result.metafile.inputs).some(path=>path.startsWith('runner/')||path.startsWith('backend/')));});
  await checked('four priorities, installed metrics and all search methods are directly editable',()=>{
    const html=render(RepositorySettingsEditor,{input:fourGoals,onChange:()=>{},limits:{maxInFlight:8,maxTrials:128}});
    for(const label of ['Primary','Secondary','Tertiary','Quaternary','Add goal','Goal selection rule','Maximum repository iterations','Repository swarm topology','Repository search agents','Repository concurrent trials'])assert.ok(html.includes(label),label);
    for(const metric of REPOSITORY_GOAL_PRESETS)assert.ok(html.includes(metric.label));for(const method of SEARCH_METHODS)assert.ok(html.includes(method.label));
    assert.ok(html.includes('128 candidate trials'));assert.ok(html.includes('required guardrails preserved'));assert.ok(!html.includes('Resolve before preparing'));
  });
  await checked('oversized imported goal lists render sixteen rows and remain explicitly invalid but reducible',()=>{
    const oversized={...example,definition:{...example.definition,objectives:Array.from({length:19},(_,index)=>({...example.definition.objectives[0],id:`import-${index}`,metric:`custom_${index}`}))}};
    const html=render(RepositorySettingsEditor,{input:oversized,onChange:()=>{}});assert.equal([...html.matchAll(/aria-label="[^"]+ goal metric"/g)].length,16);assert.ok(html.includes('Showing the first 16 of'));assert.ok(validateRepositorySettings(oversized).some(issue=>issue.message==='Choose between 1 and 16 ranked goals.'));
    const reduced=removeRepositoryGoal(oversized,0);assert.equal(reduced.definition.objectives.length,18);assert.equal(oversized.definition.objectives.length,19);assert.equal(reduced.source,oversized.source);
    assert.throws(()=>updateRepositorySettings(example,{objectives:oversized.definition.objectives}),/at most 16/);
  });
  await checked('checkbox and ranked-goal actions emit complete preserved input updates',()=>{
    const changed=[],tree=nodes(RepositorySettingsEditor({input:fourGoals,onChange:value=>changed.push(value)}));
    tree.find(element=>element.type==='input'&&element.props.type==='checkbox').props.onChange({target:{checked:false}});assert.equal(changed.at(-1).definition.stop.maxIterations,null);assert.equal(changed.at(-1).source,fourGoals.source);
    tree.find(element=>element.props['aria-label']==='Move quaternary goal up').props.onClick();assert.equal(changed.at(-1).definition.objectives[2].metric,'test_duration_ms');
    tree.find(element=>element.props['aria-label']==='Repository search agents').props.onChange({target:{value:''}});assert.equal(changed.at(-1).definition.swarm.agents,'');
  });
  await checked('readonly controls and handlers cannot change repository settings',()=>{
    let edits=0;const props={input:fourGoals,disabled:true,onChange:()=>edits++},html=render(RepositorySettingsEditor,props);assert.match(html,/<fieldset[^>]*disabled/);
    for(const button of html.matchAll(/<button\b([^>]*)>/g))assert.match(button[1],/disabled/);
    const tree=nodes(RepositorySettingsEditor(props));tree.find(element=>element.type==='input'&&element.props.type==='checkbox').props.onChange({target:{checked:false}});tree.find(element=>element.props['aria-label']==='Move quaternary goal up').props.onClick();assert.equal(edits,0);
    assert.match(render(RepositorySettingsEditor,{input:fourGoals}),/<fieldset[^>]*disabled/);
  });
  await checked('custom goals explain evaluator requirements and escape supplied labels',()=>{
    const custom=updateRepositoryGoal(addRepositoryGoal(example,'custom'),2,{label:'<script>unsafe()</script>',metric:'custom_latency',unit:'ms',direction:'minimize',target:10});
    const html=render(RepositorySettingsEditor,{input:custom,onChange:()=>{}});assert.ok(html.includes('Custom metrics require a compatible installed evaluator'));assert.ok(html.includes('Tertiary custom metric key'));assert.ok(html.includes('Resolve before preparing'));assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));
  });
  await checked('an unset cap and readonly summary communicate recorded goals and stops without execution claims',()=>{
    const changed=updateRepositorySettings(fourGoals,{stop:{maxIterations:null},swarm:{mode:'islands',agents:4,maxInFlight:2}});
    const html=render(RepositorySettingsEditor,{input:changed,onChange:()=>{}});assert.ok(html.includes('No user iteration cap'));assert.ok(!html.includes('aria-label="Maximum repository iterations"'));assert.ok(!/<input[^>]*type="checkbox"[^>]*checked/.test(html));
    const summary=render(RepositorySettingsSummary,{definition:changed.definition});for(const label of ['Primary','Secondary','Tertiary','Quaternary','Ordered priorities','No user cap','Independent islands','4 / 2','5','minutes','Required guardrails'])assert.ok(summary.includes(label),label);
    assert.ok(!/<(?:button|input|select)\b/.test(summary));assert.ok(!summary.includes('Execution ready'));assert.ok(!summary.includes('Executed'));
  });
}finally{await rm(directory,{recursive:true,force:true});}
console.log(`Repository settings: ${checks} scenarios passed.`);
