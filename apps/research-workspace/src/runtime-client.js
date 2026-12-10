import {useEffect,useRef,useState} from 'react';
import {isActiveTrial,setCampaignExecution} from './research-engine.js';
import {sendStoredCommand} from './command-outbox.js';

const API='/api/research';
let selectedWorkspace=null;
try{selectedWorkspace=localStorage.getItem('autoresearch.workspace-selection.v1')||null;}catch{}
export function setWorkspaceSelection(id){selectedWorkspace=id||null;try{if(id)localStorage.setItem('autoresearch.workspace-selection.v1',id);else localStorage.removeItem('autoresearch.workspace-selection.v1');}catch{}}
export function workspaceSelection(){return selectedWorkspace;}
export class RuntimeRequestError extends Error {
  constructor(message,status,{apiResponse=false}={}){super(message);this.name='RuntimeRequestError';this.status=status;this.apiResponse=apiResponse;}
}
export async function requestRuntime(path,body,signal,workspaceId=selectedWorkspace){
  const hasBody=body!==undefined&&body!==null;
  const response=await fetch(`${API}${path}`,{method:hasBody?'POST':'GET',headers:{...(hasBody?{'Content-Type':'application/json'}:{}),...(workspaceId?{'X-Research-Workspace':workspaceId}:{})},body:hasBody?JSON.stringify(body):undefined,signal,credentials:'same-origin'});
  if(!response.headers.get('content-type')?.includes('application/json'))throw new RuntimeRequestError('Durable Object runtime is not configured for this preview.',response.status);
  let value;
  try{value=await response.json();}catch{throw new RuntimeRequestError('The runtime returned an unreadable response.',response.status);}
  if(!response.ok||value.ok===false)throw new RuntimeRequestError(value.error?.message||value.error||value.message||`Runtime request failed (${response.status}).`,response.status,{apiResponse:true});
  return value;
}

function localEvidence(trial,local){const review=local.reviews?.[trial.id];return {...trial,...(local.holdoutResults?.[trial.id]||{}),...(review?{decision:review.decision}:local.reviewRequests?.[trial.id]?{decision:'review'}:{})};}
export function mergeRuntimeSnapshot(local,remote,campaignId){
  const incoming=remote?.campaigns?.find(c=>c.id===campaignId);
  if(!incoming)return local;
  return {...local,campaigns:local.campaigns.some(c=>c.id===incoming.id)?local.campaigns.map(c=>c.id===incoming.id?{...incoming,runtime:'durable-objects'}:c):[...local.campaigns,{...incoming,runtime:'durable-objects'}],trials:[...local.trials.filter(t=>t.campaign!==incoming.id),...(remote.trials||[]).map(t=>localEvidence(t,local))],agents:[...(local.agents||[]).filter(a=>a.campaign!==incoming.id),...(remote.agents||[])],events:[...(remote.events||[]),...(local.events||[]).filter(e=>e.campaign!==incoming.id)].sort((a,b)=>(b.at||0)-(a.at||0)).slice(0,120),eventLog:[...(local.eventLog||[]).filter(e=>e.campaign!==incoming.id),...(remote.eventLog||[])].slice(-600)};
}

function abortError(){return new DOMException('Runtime connection was cancelled.','AbortError');}
function waitForLocalTick(ms,signal){
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(abortError());return;}
    const aborted=()=>{clearTimeout(timer);reject(abortError());};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',aborted);resolve();},ms);
    signal.addEventListener('abort',aborted,{once:true});
  });
}
function sameLocalResult(local,remote){
  if(!remote)return false;
  return ['id','campaign','revision','parent','startedAt','finishedAt','phase','score','cost'].every(key=>local[key]===remote[key])&&JSON.stringify(local.metrics||{})===JSON.stringify(remote.metrics||{});
}

/** Transport state is keyed by campaign; selected-view status also has a generation. */
export function createRuntimeSession({getState,updateState,request=requestRuntime,onStatus=()=>{},wait=waitForLocalTick,sendCommand=null}){
  const cursors=new Map(),known=new Set(),initializing=new Map(),reconciling=new Map(),busy=new Map();
  const preservedLocal=new Map();
  let active=null,generation=0;
  const path=id=>`/campaigns/${encodeURIComponent(id)}`;
  const currentLease=id=>active?.id===id?active:{id,generation:-1};
  const isCurrent=lease=>!!lease&&active?.id===lease.id&&active.generation===lease.generation;
  const report=(id,lease,patch)=>{if(id===active?.id&&isCurrent(lease))onStatus(patch);};
  function activate(id){
    active={id,generation:++generation};
    report(id,active,{status:'connecting',connected:false,error:null,sequence:cursors.get(id)||0,busy:(busy.get(id)||0)>0});
    return active;
  }
  function deactivate(lease){if(isCurrent(lease)){active=null;generation++;}}
  function rememberLocal(id,state){
    const ids=preservedLocal.get(id)||new Set();
    for(const trial of state.trials.filter(t=>t.campaign===id&&(isActiveTrial(t)||t.requestId)))ids.add(trial.id);
    preservedLocal.set(id,ids);
  }
  async function drainLocal(id,entry,lease){
    const before=getState(),campaign=before.campaigns.find(c=>c.id===id);
    if(!campaign)throw new Error('Campaign not found.');
    if(campaign.runtime==='durable-objects')return;
    rememberLocal(id,before);
    if(campaign.execution?.enabled||before.trials.some(t=>t.campaign===id&&isActiveTrial(t))){
      updateState(local=>{
        const current=local.campaigns.find(c=>c.id===id);
        if(!current||current.runtime==='durable-objects')return local;
        rememberLocal(id,local);
        return setCampaignExecution(local,id,'pause');
      });
    }
    // The local engine still advances admitted trials after admissions pause.
    while(true){
      if(entry.controller.signal.aborted)throw abortError();
      const local=getState(),current=local.campaigns.find(c=>c.id===id);
      if(!current)throw new Error('Campaign not found.');
      if(current.runtime==='durable-objects')return;
      if(!current.execution?.enabled&&!local.trials.some(t=>t.campaign===id&&isActiveTrial(t)))return;
      entry.stage='draining-local';
      report(id,lease,{status:'draining-local',connected:false,error:null,message:'Local admissions paused. Finishing current trials before connecting.'});
      await wait(250,entry.controller.signal);
    }
  }
  function preserveBeforeReplacing(id,response){
    const local=getState(),campaign=local.campaigns.find(c=>c.id===id);
    if(campaign?.runtime==='durable-objects')return;
    const ids=preservedLocal.get(id)||new Set();
    const remote=response.state?.trials||[];
    if(local.trials.some(trial=>trial.campaign===id&&ids.has(trial.id)&&!sameLocalResult(trial,remote.find(other=>other.id===trial.id))))throw new RuntimeRequestError('Local trials finished and were kept. A different remote history already uses this campaign ID; create a new campaign to preserve both histories.',409,{apiResponse:true});
  }
  function ingest(message,id,lease=currentLease(id)){
    if(message.state&&!message.state.campaigns?.some(c=>c.id===id))return false;
    if(message.patch?.campaign?.id&&message.patch.campaign.id!==id)return false;
    const cursor=cursors.get(id)||0;
    if(Number.isFinite(message.cursor)&&message.cursor<cursor&&!message.reset)return false;
    if(message.type==='event'&&message.cursor===cursor)return false;
    if(message.type==='event'&&cursor>0&&message.cursor>cursor+1){
      report(id,lease,{status:'resynchronizing',error:'Recovering a gap in the event stream.'});
      if(!reconciling.has(id)){
        const task=request(path(id)).then(snapshot=>ingest(snapshot,id,lease)).catch(error=>report(id,lease,{error:error.message})).finally(()=>reconciling.delete(id));
        reconciling.set(id,task);
      }
      return false;
    }
    if(message.state)updateState(local=>mergeRuntimeSnapshot(local,message.state,id));
    else if(message.patch?.campaign)updateState(local=>{
      const c=message.patch.campaign,t=message.patch.trial,a=message.patch.agents,changed=message.patch.trials||(t?[t]:[]);
      const event=message.event,added=message.patch.eventLogAdded||(event?[event]:[]),recent=message.patch.events;
      const log=[...(local.eventLog||[]).filter(item=>!added.some(row=>row.id===item.id)),...added].slice(-600);
      return {...local,campaigns:local.campaigns.map(item=>item.id===id?{...c,runtime:'durable-objects'}:item),trials:changed.length?[...local.trials.filter(item=>!changed.some(row=>row.id===item.id&&row.campaign===item.campaign)),...changed.map(trial=>localEvidence(trial,local))].sort((left,right)=>left.seq-right.seq):local.trials,agents:a?[...(local.agents||[]).filter(item=>item.campaign!==id),...a]:local.agents,events:recent?[...recent,...(local.events||[]).filter(item=>item.campaign!==id)].sort((left,right)=>(right.at||0)-(left.at||0)).slice(0,120):event?[event,...(local.events||[]).filter(item=>item.id!==event.id)].slice(0,120):local.events,eventLog:log};
    });
    if(!['resume','ready','pong'].includes(message.type))cursors.set(id,message.cursor??cursor);
    report(id,lease,value=>({...value,sequence:cursors.get(id)||0,lastEventAt:Date.now(),error:null,...(value.status==='resynchronizing'?{status:value.connected?'connected':'reconnecting'}:{})}));
    return true;
  }
  function ensure(id,lease=currentLease(id)){
    if(known.has(id))return Promise.resolve();
    if(initializing.has(id)){
      const pending=initializing.get(id);
      report(id,lease,{status:pending.stage,connected:false});
      return pending.promise;
    }
    const entry={controller:new AbortController(),stage:'connecting',promise:null};
    entry.promise=(async()=>{
      await drainLocal(id,entry,lease);
      entry.stage='connecting';report(id,lease,{status:'connecting',message:null});
      let response,existing=true;
      try{response=await request(path(id),null,entry.controller.signal);}
      catch(error){
        // An outage, sign-in failure or non-API 404 must not create a campaign.
        if(error.status!==404||!error.apiResponse)throw error;
        const state=getState(),campaign=state.campaigns.find(c=>c.id===id);
        if(!campaign)throw new Error('Campaign not found.');
        if(state.trials.some(t=>t.campaign===id&&isActiveTrial(t)))throw new Error('Local trials are still finishing; retry the connection.');
        response=await request(path(id),{campaign,trials:state.trials.filter(t=>t.campaign===id)},entry.controller.signal);
        existing=response.created===false;
      }
      if(entry.controller.signal.aborted)throw abortError();
      if(existing)preserveBeforeReplacing(id,response);
      if(!response.state?.campaigns?.some(c=>c.id===id))throw new Error('The runtime returned a different campaign.');
      ingest(response,id,lease);known.add(id);preservedLocal.delete(id);
    })().finally(()=>initializing.delete(id));
    initializing.set(id,entry);return entry.promise;
  }
  async function command(id,action,extra={}){
    const lease=currentLease(id);
    busy.set(id,(busy.get(id)||0)+1);report(id,lease,{busy:true});
    try{
      // An explicit Stop remains effective while the automatic handoff drains.
      if(action==='stop')updateState(local=>local.campaigns.find(c=>c.id===id)?.runtime!=='durable-objects'?setCampaignExecution(local,id,'stop'):local);
      await ensure(id,lease);
      const response=await (sendCommand||request)(`${path(id)}/commands`,{action,idempotencyKey:crypto.randomUUID(),...extra});
      ingest(response,id,lease);return response;
    }finally{busy.set(id,Math.max(0,(busy.get(id)||1)-1));report(id,lease,{busy:(busy.get(id)||0)>0});}
  }
  return {activate,deactivate,isCurrent,report,ingest,ensure,command,has:id=>known.has(id),cursorFor:id=>cursors.get(id)||0,abortPending:()=>{for(const entry of initializing.values())entry.controller.abort();}};
}

/** Live coordination remains separate from the synthetic measurement runner. */
export function useResearchRuntime({campaign,data,setData,enabled=true}){
  const [runtime,setRuntime]=useState({available:false,checked:false,status:'checking',mode:'demo',runner:'synthetic',connected:false,error:null,busy:false});
  const current=useRef(data),callbacks=useRef({setData,setRuntime}),sessionRef=useRef(null);
  current.current=data;callbacks.current={setData,setRuntime};
  const scope=data.workspaceId||null;
  if(!sessionRef.current||sessionRef.current.scope!==scope){sessionRef.current?.abortPending();sessionRef.current=createRuntimeSession({
    getState:()=>current.current,
    request:(path,body,signal)=>requestRuntime(path,body,signal,scope),
    sendCommand:(path,body)=>sendStoredCommand((p,b)=>requestRuntime(p,b,undefined,scope),path,body,{workspaceId:scope}),
    updateState:update=>callbacks.current.setData(local=>{if((local.workspaceId||null)!==scope)return local;const next=update(local);current.current=next;return next;}),
    onStatus:patch=>callbacks.current.setRuntime(value=>typeof patch==='function'?patch(value):{...value,...patch}),
  });sessionRef.current.scope=scope;}
  const session=sessionRef.current;
  useEffect(()=>{
    const controller=new AbortController();
    requestRuntime('/runtime',null,controller.signal).then(result=>setRuntime(value=>({...value,available:true,checked:true,status:'ready',mode:'live',runner:result.runner||result.runtime?.runner||'synthetic',connected:false,error:null}))).catch(error=>{if(error.name!=='AbortError')setRuntime(value=>({...value,available:false,checked:true,status:'local',mode:'demo',runner:'synthetic',connected:false,error:null}));});
    return()=>{controller.abort();session.abortPending();};
  },[session]);
  useEffect(()=>{
    if(!enabled||!runtime.available||!campaign?.id)return;
    const id=campaign.id,lease=session.activate(id),controller=new AbortController();
    let retry,connection;
    async function connect(){
      if(!session.isCurrent(lease))return;
      try{
        session.report(id,lease,{status:'connecting',connected:false,error:null});
        await session.ensure(id,lease);if(!session.isCurrent(lease))return;
        const url=new URL(`${API}/campaigns/${encodeURIComponent(id)}/stream`,window.location.origin);url.protocol=url.protocol==='https:'?'wss:':'ws:';url.searchParams.set('cursor',String(session.cursorFor(id)));if(scope)url.searchParams.set('workspace',scope);
        connection=new WebSocket(url);
        connection.onopen=()=>session.report(id,lease,{status:'connected',connected:true,error:null,message:null});
        connection.onmessage=event=>{if(!session.isCurrent(lease))return;try{session.ingest(JSON.parse(event.data),id,lease);}catch{session.report(id,lease,{error:'An event could not be read. Reconnecting from the last cursor.'});connection.close();}};
        connection.onclose=()=>{if(session.isCurrent(lease)){session.report(id,lease,{status:'reconnecting',connected:false});retry=setTimeout(connect,2500);}};
        connection.onerror=()=>connection.close();
      }catch(error){if(session.isCurrent(lease)&&error.name!=='AbortError'){session.report(id,lease,{status:'unavailable',connected:false,error:error.message});retry=setTimeout(connect,8000);}}
    }
    connect();
    const reconcile=setInterval(()=>{
      // Do not overwrite local work while ensure() waits for admitted trials.
      if(session.isCurrent(lease)&&session.has(id))requestRuntime(`/campaigns/${encodeURIComponent(id)}`,null,controller.signal,scope).then(result=>{if(session.isCurrent(lease))session.ingest(result,id,lease);}).catch(()=>{});
    },15000);
    return()=>{clearTimeout(retry);clearInterval(reconcile);controller.abort();session.deactivate(lease);if(connection){connection.onclose=null;connection.close();}};
  },[enabled,runtime.available,campaign?.id,session]);
  return {...runtime,command:(id,action,extra)=>runtime.available?session.command(id,action,extra):Promise.resolve(null),has:session.has};
}
