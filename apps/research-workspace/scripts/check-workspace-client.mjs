import assert from 'node:assert/strict';
import {sendStoredCommand,pendingCommands,retryStoredCommands,forgetFailedCommand,setCommandScope} from '../src/command-outbox.js';
import {mergeWorkspaceSnapshot} from '../src/workspace-client.js';

const tests=[];
const test=(name,run)=>tests.push({name,run});
const clone=value=>JSON.parse(JSON.stringify(value));
const prefix='autoresearch.commands.v1:';
function browserStore(){
  const rows=new Map();
  return {rows,getItem:key=>rows.get(key)||null,setItem:(key,value)=>rows.set(key,String(value)),removeItem:key=>rows.delete(key)};
}
async function withBrowser(store,run){
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
  const oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'window',{configurable:true,writable:true,value:new EventTarget()});
  Object.defineProperty(globalThis,'localStorage',{configurable:true,writable:true,value:store});
  try{return await run();}finally{
    if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else delete globalThis.window;
    if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage;
  }
}
const rejection=(status,apiResponse=true)=>Object.assign(new Error(`HTTP ${status}`),{status,apiResponse});
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};

test('lost responses survive a module restart and retry the exact committed key',async()=>{
  await withBrowser(browserStore(),async()=>{
    const receipts=new Map(),calls=[];let writes=0,drop=true;
    const server=async(path,body,_signal,workspaceId)=>{
      calls.push({path,body:clone(body),workspaceId});
      const identity=workspaceId+':'+body.idempotencyKey;
      if(!receipts.has(identity))receipts.set(identity,{receipt:`write-${++writes}`});
      if(drop){drop=false;throw new TypeError('Response disconnected after commit.');}
      return receipts.get(identity);
    };
    await assert.rejects(sendStoredCommand(server,'/workspace/commands',{action:'annotation.save',record:{text:'Recorded once'}},{workspaceId:'lost-response'}),/disconnected/);
    const first=pendingCommands('lost-response')[0];
    assert.equal(first.status,'unknown');assert.equal(first.attempts,1);assert.equal(writes,1);
    // A new module has no in-memory outbox or in-flight entries, like a reload.
    const restarted=await import(`../src/command-outbox.js?reload=${crypto.randomUUID()}`);
    assert.equal(restarted.pendingCommands('lost-response')[0].key,first.key);
    const outcomes=await restarted.retryStoredCommands(server,'lost-response');
    assert.equal(outcomes[0].ok,true);assert.equal(writes,1);assert.equal(calls.length,2);
    assert.deepEqual(calls[1],calls[0]);assert.deepEqual(restarted.pendingCommands('lost-response'),[]);
  });
});

test('a command snapshots its JSON body before caller mutation and keeps it on retry',async()=>{
  await withBrowser(browserStore(),async()=>{
    const sent=[],input={action:'draft.save',record:{name:'First',objectives:[{metric:'task_quality'}]}};
    const task=sendStoredCommand(async(_path,body)=>{sent.push(clone(body));throw rejection(503);},'/workspace/commands',input,{workspaceId:'body-snapshot'});
    input.record.name='Changed';input.record.objectives[0].metric='cost_usd';
    await assert.rejects(task);
    await retryStoredCommands(async(_path,body)=>{sent.push(clone(body));return {ok:true};},'body-snapshot');
    assert.equal(sent[0].record.name,'First');assert.equal(sent[0].record.objectives[0].metric,'task_quality');
    assert.deepEqual(sent[1],sent[0]);
  });
});

test('concurrent equivalent user intents share one in-flight request',async()=>{
  await withBrowser(browserStore(),async()=>{
    const gate=deferred();let calls=0;
    const request=async()=>{calls++;return gate.promise;};
    const first=sendStoredCommand(request,'/workspace/commands',{action:'draft.save',record:{name:'A',version:1}},{workspaceId:'concurrent'});
    const second=sendStoredCommand(request,'/workspace/commands',{record:{version:1,name:'A'},action:'draft.save',idempotencyKey:'different-new-key'},{workspaceId:'concurrent'});
    await Promise.resolve();assert.equal(calls,1);assert.equal(pendingCommands('concurrent').length,1);
    gate.resolve({ok:true});assert.deepEqual(await first,await second);assert.deepEqual(pendingCommands('concurrent'),[]);
  });
});

test('definite application rejections are retained as failed and are not automatically retried',async()=>{
  await withBrowser(browserStore(),async()=>{
    for(const status of [400,401,403,404,409,422]){
      const scope=`known-rejection-${status}`;let calls=0;
      await assert.rejects(sendStoredCommand(async()=>{calls++;throw rejection(status);},'/workspace/commands',{action:'draft.save'},{workspaceId:scope}));
      const failed=pendingCommands(scope)[0];assert.equal(failed.status,'failed');
      assert.deepEqual(await retryStoredCommands(async()=>{calls++;},scope),[]);assert.equal(calls,1);
      forgetFailedCommand(failed.key,scope);assert.deepEqual(pendingCommands(scope),[]);
    }
  });
});

test('timeouts, throttling, server failures and non-API errors keep their retry identity',async()=>{
  await withBrowser(browserStore(),async()=>{
    for(const [status,apiResponse] of [[408,true],[429,true],[500,true],[502,true],[503,true],[404,false]]){
      const scope=`uncertain-${status}-${apiResponse}`;let first;
      await assert.rejects(sendStoredCommand(async(_path,body)=>{first=body.idempotencyKey;throw rejection(status,apiResponse);},'/workspace/commands',{action:'draft.save'},{workspaceId:scope}));
      assert.equal(pendingCommands(scope)[0].status,'unknown');
      forgetFailedCommand(first,scope);assert.equal(pendingCommands(scope).length,1);
      await retryStoredCommands(async(_path,body)=>{assert.equal(body.idempotencyKey,first);return {ok:true};},scope);
      assert.deepEqual(pendingCommands(scope),[]);
    }
  });
});

test('workspace changes cannot redirect a queued command or an explicit retry',async()=>{
  await withBrowser(browserStore(),async()=>{
    const calls=[];
    setCommandScope('workspace-a');
    const first=sendStoredCommand(async(path,body,_signal,workspaceId)=>{calls.push({path,body,workspaceId});throw new TypeError('Connection lost');},'/workspace/commands',{action:'draft.save',idempotencyKey:'same-key'});
    setCommandScope('workspace-b');await assert.rejects(first);
    await sendStoredCommand(async(path,body,_signal,workspaceId)=>{calls.push({path,body,workspaceId});return {ok:true};},'/workspace/commands',{action:'draft.save',idempotencyKey:'same-key'});
    assert.equal(pendingCommands('workspace-a').length,1);assert.equal(pendingCommands('workspace-b').length,0);
    await retryStoredCommands(async(path,body,_signal,workspaceId)=>{calls.push({path,body,workspaceId});return {ok:true};},'workspace-a');
    assert.deepEqual(calls.map(row=>row.workspaceId),['workspace-a','workspace-b','workspace-a']);
    assert.ok(calls.every(row=>row.body.idempotencyKey==='same-key'));setCommandScope(null);
  });
});

test('the same explicit key cannot be reused for a different pending operation',async()=>{
  await withBrowser(browserStore(),async()=>{
    await assert.rejects(sendStoredCommand(async()=>{throw new TypeError('Lost');},'/workspace/commands',{action:'draft.save',idempotencyKey:'bound-key'},{workspaceId:'key-binding'}));
    let calls=0;
    await assert.rejects(sendStoredCommand(async()=>{calls++;},'/workspace/commands',{action:'member.remove',idempotencyKey:'bound-key'},{workspaceId:'key-binding'}),/different command/);
    assert.equal(calls,0);assert.equal(pendingCommands('key-binding')[0].body.action,'draft.save');
  });
});

test('blocked, full or corrupt browser storage prevents a network side effect',async()=>{
  for(const kind of ['missing','blocked','quota','corrupt']){
    const store=browserStore();
    if(kind==='blocked')store.getItem=()=>{throw new Error('Blocked');};
    if(kind==='quota')store.setItem=()=>{throw new Error('Quota exceeded');};
    if(kind==='corrupt')store.rows.set(prefix+`storage-${kind}`,'broken-json');
    await withBrowser(kind==='missing'?null:store,async()=>{
      let calls=0;
      await assert.rejects(sendStoredCommand(async()=>{calls++;},'/workspace/commands',{action:'draft.save'},{workspaceId:`storage-${kind}`}),/safely save command state/);
      assert.equal(calls,0);assert.doesNotThrow(()=>pendingCommands(`storage-${kind}`));
    });
  }
});

test('a storage failure after server commit preserves the pending key for safe replay',async()=>{
  const store=browserStore(),persist=store.setItem;let writes=0,commitCount=0,firstKey;
  store.setItem=(key,value)=>{if(++writes>=3)throw new Error('Storage became full');persist(key,value);};
  await withBrowser(store,async()=>{
    await assert.rejects(sendStoredCommand(async(_path,body)=>{firstKey=body.idempotencyKey;commitCount++;return {ok:true};},'/workspace/commands',{action:'draft.save'},{workspaceId:'after-commit'}),/safely save command state/);
    assert.equal(JSON.parse(store.getItem(prefix+'after-commit'))[0].key,firstKey);
    store.setItem=persist;
    await retryStoredCommands(async(_path,body)=>{assert.equal(body.idempotencyKey,firstKey);return {ok:true,replayed:true};},'after-commit');
    assert.equal(commitCount,1);assert.deepEqual(pendingCommands('after-commit'),[]);
  });
});

test('a synchronous adapter failure releases its in-flight lock and can be retried',async()=>{
  // Nonbrowser consumers intentionally have process-lifetime memory persistence.
  const scope='node-memory';let key;
  await assert.rejects(sendStoredCommand((_path,body)=>{key=body.idempotencyKey;throw new Error('Synchronous network adapter failure');},'/workspace/commands',{action:'draft.save'},{workspaceId:scope}));
  assert.equal(pendingCommands(scope)[0].key,key);
  const result=await retryStoredCommands((_path,body)=>{assert.equal(body.idempotencyKey,key);return {ok:true};},scope);
  assert.equal(result[0].ok,true);assert.deepEqual(pendingCommands(scope),[]);
});

function fullState(){
  return {workspaceId:'alpha',campaigns:[{id:'experiment',sequence:20,status:'completed',iterations:3,bestTrialId:'experiment-try-3',scientificContract:{digest:'scientific-pin'}}],trials:[{id:'experiment-try-3',campaign:'experiment',seq:3,phase:'completed',status:'completed',percent:100,receivedAt:200,heartbeat:190,metrics:{task_quality:96},caseScores:[{id:'case-a',baseline:80,candidate:96}],scientificEvidence:{digest:'full-evidence'},holdout:'passed',holdoutEvidence:{digest:'held-evidence'},decision:'kept'}],agents:[{id:'agent-a',campaign:'experiment',status:'idle'}],events:[{id:'finished',campaign:'experiment',at:200}],eventLog:[{id:'finished',campaign:'experiment',at:200}],reviews:{},reviewRequests:{},holdoutResults:{},annotations:{},datasets:[],drafts:[],handoffs:[]};
}
function snapshot(campaign,trial,extra={}){
  return {workspace:{id:'alpha'},cursor:100,state:{campaigns:campaign?[campaign]:[],trials:trial?[trial]:[],agents:[],events:[],eventLog:[],partialTrialHistory:true,reviews:{},reviewRequests:{},...extra}};
}

test('newer workspace cursors cannot regress a newer full campaign and completed trial',()=>{
  const local=fullState(),original=clone(local);
  const next=mergeWorkspaceSnapshot(local,snapshot({id:'experiment',sequence:19,status:'running',iterations:2},{id:'experiment-try-3',campaign:'experiment',seq:3,phase:'running',status:'running',percent:50,receivedAt:180,metrics:{},holdout:'pending'},{agents:[{id:'agent-a',campaign:'experiment',status:'running'}],reviews:{'experiment-try-3':{decision:'approved'}}}));
  assert.equal(next.campaigns[0].sequence,20);assert.equal(next.campaigns[0].status,'completed');
  assert.equal(next.trials[0].phase,'completed');assert.equal(next.trials[0].metrics.task_quality,96);assert.equal(next.trials[0].scientificEvidence.digest,'full-evidence');assert.equal(next.trials[0].decision,'approved');
  assert.equal(next.agents[0].status,'idle');assert.equal(next.eventLog[0].id,'finished');assert.deepEqual(local,original);
});

test('newer summaries update state while retaining full immutable case evidence',()=>{
  const local=fullState();local.trials[0].holdout='pending';delete local.trials[0].holdoutEvidence;
  const next=mergeWorkspaceSnapshot(local,snapshot({id:'experiment',sequence:21,status:'completed'},{id:'experiment-try-3',campaign:'experiment',seq:3,phase:'completed',percent:100,receivedAt:210,heartbeat:190,holdout:'passed',holdoutScore:95}));
  assert.equal(next.campaigns[0].sequence,21);assert.equal(next.campaigns[0].scientificContract.digest,'scientific-pin');
  assert.equal(next.trials[0].holdout,'passed');assert.equal(next.trials[0].holdoutScore,95);assert.equal(next.trials[0].scientificEvidence.digest,'full-evidence');assert.equal(next.trials[0].caseScores.length,1);
});

test('same-sequence heartbeat updates cannot move trial progress backwards',()=>{
  const local=fullState();local.trials[0]={id:'experiment-try-3',campaign:'experiment',seq:3,phase:'running',percent:70,receivedAt:200,heartbeat:190};
  for(const incoming of [{phase:'running',percent:70,receivedAt:180,heartbeat:170},{phase:'running',percent:50,receivedAt:210,heartbeat:200},{phase:'proposing',percent:5,receivedAt:210,heartbeat:200}]){
    const next=mergeWorkspaceSnapshot(local,snapshot({id:'experiment',sequence:20},{id:'experiment-try-3',campaign:'experiment',seq:3,...incoming}));
    assert.equal(next.trials[0].phase,'running');assert.equal(next.trials[0].percent,70);assert.equal(next.trials[0].receivedAt,200);
  }
});

test('a delayed partial projection preserves a newly created campaign and older full trial history',()=>{
  const local=fullState();local.trials.unshift({id:'experiment-try-1',campaign:'experiment',seq:1,phase:'completed',caseScores:[{id:'older'}]});
  const missing=mergeWorkspaceSnapshot(local,snapshot(null,null));
  assert.equal(missing.campaigns.length,1);assert.equal(missing.trials.length,2);assert.equal(missing.agents.length,1);
  const projected=mergeWorkspaceSnapshot(local,snapshot({id:'experiment',sequence:20},{id:'experiment-try-3',campaign:'experiment',seq:3,phase:'completed',percent:100}));
  assert.equal(projected.trials.length,2);assert.equal(projected.trials.find(t=>t.seq===1).caseScores[0].id,'older');
});

test('switching workspace clears all old overlays even when campaign and trial IDs collide',()=>{
  const local=fullState();Object.assign(local,{holdoutResults:{'experiment-try-3':{holdout:'passed'}},reviews:{'experiment-try-3':{decision:'approved'}},reviewRequests:{'old-request':true},annotations:{secret:{text:'Private notes'}},datasets:[{id:'private-dataset'}],drafts:[{id:'private-draft'}],handoffs:[{id:'private-handoff'}],futureOverlay:{secret:'never copy this'}});
  const message=snapshot({id:'experiment',sequence:1,status:'running'},{id:'experiment-try-3',campaign:'experiment',seq:3,phase:'running',percent:5});message.workspace.id='beta';
  const next=mergeWorkspaceSnapshot(local,message);
  assert.equal(next.workspaceId,'beta');assert.equal(next.campaigns[0].sequence,1);assert.equal(next.trials[0].phase,'running');
  assert.equal(next.trials[0].scientificEvidence,undefined);assert.equal(next.trials[0].holdoutEvidence,undefined);assert.equal(next.trials[0].decision,undefined);assert.equal(next.futureOverlay,undefined);
  for(const key of ['holdoutResults','reviews','reviewRequests','annotations'])assert.deepEqual(next[key],{});
  for(const key of ['datasets','drafts','handoffs','events','eventLog','agents'])assert.deepEqual(next[key],[]);
});

test('an explicit full snapshot can remove absent records while a message without state is inert',()=>{
  const local=fullState();const next=mergeWorkspaceSnapshot(local,snapshot(null,null,{partialTrialHistory:false}));
  assert.deepEqual(next.campaigns,[]);assert.deepEqual(next.trials,[]);assert.deepEqual(next.agents,[]);assert.deepEqual(next.eventLog,[]);
  assert.equal(mergeWorkspaceSnapshot(local,{workspace:{id:'alpha'},cursor:101}),local);
});

for(const {name,run} of tests){await run();console.log(`PASS ${name}`);}
console.log(`Workspace client: ${tests.length} scenarios passed.`);
