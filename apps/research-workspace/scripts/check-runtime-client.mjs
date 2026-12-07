import assert from 'node:assert/strict';
import {createRuntimeSession,requestRuntime,RuntimeRequestError} from '../src/runtime-client.js';
import {createDefaultGoalContract} from '../src/goal-catalog.js';
import {createResearchCampaign,upgradeResearchState,setCampaignExecution,admitTrial,tickResearchState} from '../src/research-engine.js';

const tests=[];
const test=(name,run)=>tests.push({name,run});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
function stateFor(ids=['a']){
  return upgradeResearchState({campaigns:ids.map(id=>createResearchCampaign(createDefaultGoalContract({id,name:`Campaign ${id}`,description:'A focused connection check.'}),{id,now:1000})),trials:[],events:[],eventLog:[],agents:[],reviews:{},holdoutResults:{},reviewRequests:{}},1000);
}
function snapshot(id,cursor,state=stateFor([id])){return{ok:true,cursor,state:{...state,campaigns:state.campaigns.filter(c=>c.id===id),trials:state.trials.filter(t=>t.campaign===id),agents:state.agents.filter(a=>a.campaign===id)}};}
function harness(initial,request,wait){
  let data=structuredClone(initial),status={connected:false,status:'connecting'};
  const session=createRuntimeSession({getState:()=>data,updateState:update=>{data=update(data);},request,wait,onStatus:patch=>{status=typeof patch==='function'?patch(status):{...status,...patch};}});
  return{session,get data(){return data;},set data(value){data=value;},get status(){return status;}};
}
const missing=()=>new RuntimeRequestError('Campaign not found.',404,{apiResponse:true});

test('typed HTTP errors distinguish an API 404 from auth, outage and HTML failures',async()=>{
  const original=globalThis.fetch;
  try{
    globalThis.fetch=async()=>Response.json({ok:false,error:'Sign in.'},{status:401});
    await assert.rejects(requestRuntime('/runtime'),error=>error.status===401&&error.apiResponse===true);
    globalThis.fetch=async()=>Response.json({ok:false,error:'Campaign not found.'},{status:404});
    await assert.rejects(requestRuntime('/campaigns/a'),error=>error.status===404&&error.apiResponse===true);
    globalThis.fetch=async()=>new Response('Missing route',{status:404});
    await assert.rejects(requestRuntime('/campaigns/a'),error=>error.status===404&&error.apiResponse===false);
  }finally{globalThis.fetch=original;}
});

test('existing large histories reconnect with GET and are never uploaded again',async()=>{
  const initial=stateFor();initial.campaigns[0].runtime='durable-objects';
  initial.trials=Array.from({length:100},(_,i)=>({id:`a-${i}`,campaign:'a',seq:i+1,phase:'completed',cost:0.5,notes:'x'.repeat(6000)}));
  assert.ok(JSON.stringify(initial).length>512*1024);
  const calls=[];
  const h=harness(initial,async(path,body)=>{calls.push({path,body});return snapshot('a',77,initial);});
  await h.session.ensure('a',h.session.activate('a'));
  assert.equal(calls.length,1);assert.equal(calls[0].body,null);assert.equal(h.data.trials.length,100);assert.equal(h.session.cursorFor('a'),77);
});

test('only a confirmed API 404 permits create; other failures preserve local data',async()=>{
  for(const [status,apiResponse] of [[401,true],[403,true],[500,true],[503,true],[404,false]]){
    const calls=[];
    const h=harness(stateFor(),async(path,body)=>{calls.push({path,body});throw new RuntimeRequestError('No connection.',status,{apiResponse});});
    await assert.rejects(h.session.ensure('a'));
    assert.equal(calls.length,1);assert.equal(calls[0].body,null);assert.equal(h.session.has('a'),false);
  }
  const calls=[];
  const h=harness(stateFor(),async(path,body)=>{calls.push({path,body});if(!body)throw missing();return{...snapshot('a',1),created:true};});
  await h.session.ensure('a');
  assert.equal(calls.length,2);assert.equal(calls[0].body,null);assert.equal(calls[1].body.campaign.execution.enabled,false);assert.equal(h.session.has('a'),true);
});

test('late initial snapshots cannot contaminate the newly selected campaign cursor or status',async()=>{
  const late=deferred();
  const h=harness(stateFor(['a','b']),async path=>path.endsWith('/a')?late.promise:snapshot('b',2));
  const a=h.session.activate('a'),first=h.session.ensure('a',a);await flush();
  const b=h.session.activate('b');await h.session.ensure('b',b);h.session.report('b',b,{status:'connected',connected:true});
  late.resolve(snapshot('a',90));await first;
  assert.equal(h.session.cursorFor('a'),90);assert.equal(h.session.cursorFor('b'),2);assert.equal(h.status.sequence,2);assert.equal(h.status.status,'connected');
  assert.equal(h.session.ingest({type:'event',cursor:3,patch:{campaign:{...h.data.campaigns.find(c=>c.id==='b'),name:'B updated'},trials:[]}},'b',b),true);
  assert.equal(h.status.sequence,3);assert.equal(h.data.campaigns.find(c=>c.id==='b').name,'B updated');
  const newerA=h.session.activate('a');h.session.report('a',newerA,{status:'connected'});h.session.report('a',a,{status:'unavailable',error:'stale failure'});
  assert.equal(h.status.status,'connected');assert.equal(h.status.error,null);
});

test('late commands and gap recovery update their campaign without changing the active view',async()=>{
  const delayedCommand=deferred(),gap=deferred();let recover=false;
  const h=harness(stateFor(['a','b']),async path=>path.endsWith('/commands')?delayedCommand.promise:path.endsWith('/a')&&recover?gap.promise:snapshot(path.endsWith('/a')?'a':'b',1));
  const a=h.session.activate('a');await h.session.ensure('a',a);
  const command=h.session.command('a','step');await flush();
  recover=true;h.session.ingest({type:'event',cursor:4,patch:{campaign:{id:'a'},trials:[]}},'a',a);
  const b=h.session.activate('b');await h.session.ensure('b',b);h.session.report('b',b,{status:'connected',connected:true});
  delayedCommand.resolve({...snapshot('a',2),command:{action:'step'}});await command;
  gap.resolve(snapshot('a',4));await flush();
  assert.equal(h.session.cursorFor('a'),4);assert.equal(h.session.cursorFor('b'),1);assert.equal(h.status.sequence,1);assert.equal(h.status.status,'connected');assert.equal(h.status.busy,false);
});

test('multi-trial patches and snapshots preserve local review/holdout overlays and ignore duplicate events',async()=>{
  const initial=stateFor();initial.reviews['a-1']={decision:'approved'};initial.holdoutResults['a-1']={holdout:'passed'};
  const h=harness(initial,async()=>snapshot('a',1));const lease=h.session.activate('a');await h.session.ensure('a',lease);
  const frame={type:'event',cursor:2,patch:{campaign:h.data.campaigns[0],trials:[{id:'a-1',campaign:'a',seq:1,decision:'kept'},{id:'a-2',campaign:'a',seq:2,decision:'discarded'}],agents:[],events:[],eventLogAdded:[{id:'a:event:1',campaign:'a'}]}};
  assert.equal(h.session.ingest(frame,'a',lease),true);assert.equal(h.session.ingest(frame,'a',lease),false);
  assert.equal(h.data.trials.length,2);assert.equal(h.data.trials[0].decision,'approved');assert.equal(h.data.trials[0].holdout,'passed');assert.equal(h.data.eventLog.length,1);
  h.session.ingest({type:'ready',cursor:2},'a',lease);assert.equal(h.session.cursorFor('a'),2);
  assert.equal(h.session.ingest(snapshot('a',1),'a',lease),false);
  assert.equal(h.session.ingest({...snapshot('a',1),type:'snapshot',reset:true},'a',lease),true);
});

test('connecting pauses local admissions, drains current work, then imports every finished trial',async()=>{
  let initial=setCampaignExecution(stateFor(),'a','start',1000);initial=admitTrial(initial,'a',{now:1000,requestId:'local-work'}).state;
  const drain=deferred(),calls=[];
  const h=harness(initial,async(path,body)=>{
    calls.push({path,body});if(!body)throw missing();
    return{...snapshot('a',1,{...h.data,campaigns:[body.campaign],trials:body.trials}),created:true};
  },async()=>drain.promise);
  const lease=h.session.activate('a'),connection=h.session.ensure('a',lease);await flush();
  assert.equal(h.data.campaigns[0].execution.enabled,false);assert.equal(h.data.trials[0].phase,'proposing');assert.equal(calls.length,0);assert.equal(h.status.status,'draining-local');assert.equal(h.session.has('a'),false);
  h.data=tickResearchState(h.data,14000);assert.equal(h.data.trials[0].phase,'completed');
  drain.resolve();await connection;
  assert.equal(calls.length,2);assert.equal(calls[1].body.trials.length,1);assert.equal(calls[1].body.trials[0].requestId,'local-work');assert.equal(calls[1].body.trials[0].phase,'completed');
  assert.equal(h.data.trials.length,1);assert.equal(h.data.campaigns[0].execution.enabled,false);assert.equal(h.data.campaigns[0].runtime,'durable-objects');
});

test('Pause while a handoff drains shares initialization and never rejects active local work',async()=>{
  let initial=setCampaignExecution(stateFor(),'a','start',1000);initial=admitTrial(initial,'a',{now:1000,requestId:'local-pause'}).state;
  const drain=deferred(),calls=[];
  const h=harness(initial,async(path,body)=>{
    calls.push({path,body});if(!body)throw missing();
    if(path.endsWith('/commands'))return{...snapshot('a',2,h.data),command:{action:body.action}};
    return{...snapshot('a',1,h.data),created:true};
  },async()=>drain.promise);
  const connect=h.session.ensure('a',h.session.activate('a'));await flush();
  const paused=h.session.command('a','pause');await flush();assert.equal(calls.length,0);
  h.data=tickResearchState(h.data,14000);drain.resolve();await connect;const result=await paused;
  assert.equal(result.command.action,'pause');assert.equal(calls.filter(c=>c.body?.campaign).length,1);assert.equal(h.data.trials[0].phase,'completed');
});

test('a conflicting remote history cannot silently replace freshly drained local evidence',async()=>{
  let initial=setCampaignExecution(stateFor(),'a','start',1000);initial=admitTrial(initial,'a',{now:1000,requestId:'keep-local'}).state;
  const h=harness(initial,async()=>snapshot('a',20),async()=>{h.data=tickResearchState(h.data,14000);});
  await assert.rejects(h.session.ensure('a',h.session.activate('a')),error=>error.status===409&&/were kept/.test(error.message));
  assert.equal(h.data.trials.length,1);assert.equal(h.data.trials[0].phase,'completed');assert.equal(h.data.trials[0].requestId,'keep-local');assert.notEqual(h.data.campaigns[0].runtime,'durable-objects');assert.equal(h.session.has('a'),false);
});

test('cancelling a pending connection does not restart or discard local trials',async()=>{
  let initial=setCampaignExecution(stateFor(),'a','start',1000);initial=admitTrial(initial,'a',{now:1000,requestId:'pending'}).state;
  const h=harness(initial,async()=>{throw Error('No network call expected before draining.');});
  const promise=h.session.ensure('a',h.session.activate('a'));await flush();h.session.abortPending();
  await assert.rejects(promise,error=>error.name==='AbortError');assert.equal(h.data.trials.length,1);assert.equal(h.data.trials[0].phase,'proposing');assert.equal(h.data.campaigns[0].execution.enabled,false);
});

for(const {name,run} of tests){await run();console.log(`PASS ${name}`);}
console.log(`PASS ${tests.length} focused runtime-client scenarios.`);
