import assert from 'node:assert/strict';
import {mkdir,rm,readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import React from 'react';
import {renderToString} from 'react-dom/server';
import {monitorRows,mergeRepositoryIndex,monitorSummary,monitorRecentActivity,monitorRelativeAge,monitorStatusLabel,monitorNeedsAttention,monitorIsRunning,monitorProgress} from '../src/monitor-model.js';

const cases=[],check=(label,fn)=>{fn();cases.push(label);console.log('PASS '+label);};
const stamp=1800000000000;
const campaign={id:'retrieval-1',name:'Retrieval quality',project:'Research project',runner:{kind:'benchmark'},runtime:'durable-objects',
  status:'paused',execution:{enabled:true},objectives:[{metric:'recall',label:'Required recall',unit:'percent'}],
  baselineMetrics:{recall:76},bestPrimary:82,iterations:3,stop:{maxIterations:10,budgetUsd:20},spent:0,sequence:14,lastEventAt:stamp};
const trials=[{id:'t1',campaign:'retrieval-1',phase:'completed',finishedAt:stamp-1000},
{id:'t2',campaign:'retrieval-1',phase:'running',startedAt:stamp,heartbeat:stamp},
{id:'t3',campaign:'retrieval-1',phase:'proposing',startedAt:stamp}];
const repository={id:'repo-1',name:'Isolated module search',status:'running',sequence:22,updatedAt:stamp+2000,
 statistics:{admitted:12,active:2,completed:9,externalChargeUsd:0},summary:'Search in progress'};
const data={campaigns:[campaign],trials,events:[{id:'event-1',campaign:'retrieval-1',at:stamp-1000,text:'Trial completed',detail:'Required checks passed'}]};
const rows=monitorRows(data,[repository]),retrieval=rows.find(x=>x.kind==='campaign'),repo=rows.find(x=>x.kind==='repository');

check('workspace and repository progress combine without replacing scientific identities',()=>{
  assert.equal(rows.length,2);assert.equal(rows[0].id,'repo-1');assert.equal(retrieval.id,'retrieval-1');
  assert.equal(retrieval.status,'running');assert.equal(retrieval.sourceKind,'measured');assert.equal(retrieval.best,82);
  assert.equal(retrieval.admitted,3);assert.equal(retrieval.active,2);assert.equal(retrieval.completed,1);
  assert.equal(repo.admitted,12);assert.equal(repo.active,2);assert.equal(repo.completed,9);assert.equal(repo.sourceKind,'measured');
});
check('progress is admitted work, not an inferred completion percentage',()=>{
  assert.equal(monitorProgress(retrieval),30);assert.equal(monitorProgress(repo),null);
  assert.equal(monitorProgress({...retrieval,admitted:60}),100);assert.equal(monitorProgress({...retrieval,admitted:0}),0);
});
check('workspace totals include both types and only actual active assignments',()=>{
  const total=monitorSummary(rows);assert.deepEqual(total,{total:2,running:2,activeTrials:4,needsAttention:0,repository:1,measured:2});
});
check('an unavailable scientific metric stays missing, not zero or fabricated',()=>{
  const unknown=monitorRows({campaigns:[{...campaign,bestPrimary:null,baselineMetrics:{},objectives:[{metric:'missing',label:'Unavailable score'}]}],trials:[]},[]);
  assert.equal(unknown[0].best,null);assert.equal(unknown[0].active,0);
  assert.equal(unknown[0].cap,10);
});
check('imported synthetic research is visibly distinct from measured work',()=>{
  const synthetic=monitorRows({campaigns:[{...campaign,runner:{kind:'synthetic'},execution:{enabled:false},status:'completed'}],trials:[]},[]);
  assert.equal(synthetic[0].sourceKind,'simulation');assert.equal(synthetic[0].status,'completed');
});
check('unknown repository states cannot masquerade as passed or running',()=>{
  const missing=monitorRows({},[{id:'missing',name:'Unknown run',status:'toString',statistics:{}}]);
  assert.equal(monitorStatusLabel(missing[0].status),'Status not reported');assert.equal(monitorIsRunning(missing[0]),false);
});
check('distinct experiment IDs from two execution families never collide',()=>{
  const both=monitorRows({campaigns:[{...campaign,id:'same'}]},[{...repository,id:'same'}]);
  assert.deepEqual(both.map(row=>row.key).sort(),['campaign:same','repository:same']);
});
check('a late repository snapshot cannot rewind committed state',()=>{
  const old={...repository,sequence:11,status:'prepared'},newer={...repository,sequence:12,status:'running'};
  assert.equal(mergeRepositoryIndex([newer],[old])[0].sequence,12);
  assert.equal(mergeRepositoryIndex([old],[newer])[0].sequence,12);
});
check('authoritative repository removals drop stale/unauthorized entries',()=>{
  assert.deepEqual(mergeRepositoryIndex([repository],[]),[]);
  assert.deepEqual(mergeRepositoryIndex([repository],[{id:'other',sequence:1}]).map(r=>r.id),['other']);
});
check('attention distinguishes blocked and failed results from active work',()=>{
  const problem=monitorRows({},[{...repository,status:'validation-failed'}]);
  assert.equal(monitorNeedsAttention(problem[0]),true);assert.equal(monitorIsRunning(problem[0]),false);
  assert.equal(monitorStatusLabel('validation-failed'),'Validation failed');
});
check('paused campaigns with unfinished trials are shown as draining',()=>{
  const paused=monitorRows({campaigns:[{...campaign,execution:{enabled:false}}],trials},[]);
  assert.equal(paused[0].status,'draining');
});
check('recent activity distinguishes recorded events and repository state snapshots',()=>{
  const activity=monitorRecentActivity(data,[repository],9);
  assert.equal(activity.length,2);assert.equal(activity[0].kind,'repository');assert.equal(activity[0].snapshot,true);
  assert.equal(activity[1].title,'Trial completed');assert.equal(activity[1].snapshot,undefined);
});
check('relative freshness uses real timestamps and marks absent data',()=>{
  assert.equal(monitorRelativeAge(null,stamp),'Update time not reported');
  assert.equal(monitorRelativeAge(stamp-1000,stamp),'Just updated');
  assert.equal(monitorRelativeAge(stamp-15000,stamp),'15s ago');
  assert.equal(monitorRelativeAge(stamp-120000,stamp),'2m ago');
});
check('empty account and inconsistent collections never synthesize experiments',()=>{
  assert.deepEqual(monitorRows({},[]),[]);
  assert.deepEqual(monitorSummary([]),{total:0,running:0,activeTrials:0,needsAttention:0,repository:0,measured:0});
  assert.deepEqual(monitorRecentActivity({},[]),[]);
});
check('unknown/invalid timestamps cannot create false freshness',()=>{
  assert.equal(monitorRows({campaigns:[{...campaign,updatedAt:Infinity,lastEventAt:'now'}],trials:[]})[0].updatedAt,null);
});

const directory=new URL('../node_modules/.cache/live-monitor-ui/',import.meta.url);
await mkdir(directory,{recursive:true});
try{
  const result=await build({entryPoints:{monitor:'src/LiveMonitor.jsx'},bundle:true,platform:'node',format:'esm',packages:'external',loader:{'.css':'empty'},outdir:directory.pathname,outExtension:{'.js':'.mjs'},metafile:true,logLevel:'silent'});
  check('SSR monitor bundle never imports server evaluators or private fixtures',()=>{
    assert.ok(!Object.keys(result.metafile.inputs).some(path=>path.startsWith('runner/')||path.startsWith('backend/')));
  });
  const {default:LiveMonitor}=await import(new URL('monitor.mjs',directory).href);
  const render=(input,workspace)=>renderToString(React.createElement(LiveMonitor,{data:input,workspace,onCampaign:()=>{},onRepository:()=>{},onNew:()=>{}}));
  const liveWorkspace={available:true,checked:true,status:'connected',workspace:{id:'ws-live'},cursor:14,refresh:async()=>{}};
  const html=render(data,liveWorkspace);
  check('live renderer contains connected status, actual goals and drilldown',()=>{
    for(const label of ['Live experiments','Workspace stream connected','Retrieval quality','Required recall','82 percent','Open live experiment','In-flight trials'])assert.ok(html.includes(label),label);
    assert.ok(html.includes('Measured retrieval'));assert.ok(!html.includes('Isolated module search'));
  });
  check('disconnected renderer does not show locally archived demo data as live experiments',()=>{
    const unavailable=render({campaigns:[{...campaign,runner:{kind:'synthetic'}}],trials}, {available:false,checked:true,status:'unavailable'});
    assert.ok(unavailable.includes('Connect to your workspace'));assert.ok(!unavailable.includes('Retrieval quality'));
  });
  check('empty connected workspace has explicit setup actions, not fabricated samples',()=>{
    const empty=render({campaigns:[],trials:[]},liveWorkspace);
    assert.ok(empty.includes('No experiments in this workspace'));assert.ok(empty.includes('Prepare repository search'));
  });
  const css=await readFile(new URL('../src/monitor.css',import.meta.url),'utf8');
  check('monitor layout supports tablet and mobile and reduced motion',()=>{
    assert.match(css,/@media\(max-width:1100px\)/);assert.match(css,/@media\(max-width:570px\)/);assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
  });
}finally{await rm(directory,{recursive:true,force:true});}
console.log('Realtime monitor: '+cases.length+'/'+cases.length+' cases passed.');
