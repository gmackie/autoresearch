import {useCallback,useEffect,useRef,useState} from 'react';
import {requestRuntime,setWorkspaceSelection,workspaceSelection} from './runtime-client.js';
import {pendingCommands,retryStoredCommands,sendStoredCommand,setCommandScope} from './command-outbox.js';

const ARCHIVE='autoresearch.local-archive.v1';
function archiveLocal(state){try{if(!state.workspaceId&&!localStorage.getItem(ARCHIVE)&&state.campaigns?.length)localStorage.setItem(ARCHIVE,JSON.stringify(state));}catch{}}
export function localArchive(){try{const saved=JSON.parse(localStorage.getItem(ARCHIVE)||'null');return saved?.workspaceId?null:saved;}catch{return null;}}
export function mergeWorkspaceSnapshot(local,message){
  if(!message?.state)return local;
  const state=message.state;
  const workspaceId=message.workspace?.id||state.workspaceId;
  const sameWorkspace=!!workspaceId&&local?.workspaceId===workspaceId;
  // A workspace boundary clears every old overlay, including fields added by
  // future UI features. Never spread the prior scope into a different one.
  const previous=sameWorkspace?local:{};
  const partial=state.partialTrialHistory===true;
  const number=value=>Number.isFinite(value)?value:-1;
  const oldCampaigns=new Map((previous.campaigns||[]).map(c=>[c.id,c]));
  const incomingCampaigns=new Map((state.campaigns||[]).map(c=>[c.id,c]));
  const staleCampaign=id=>number(oldCampaigns.get(id)?.sequence)>number(incomingCampaigns.get(id)?.sequence);
  const campaignMap=new Map(partial?oldCampaigns:[]);
  for(const c of incomingCampaigns.values()){
    const old=oldCampaigns.get(c.id);
    campaignMap.set(c.id,{...old,...(old&&staleCampaign(c.id)?old:c),runtime:'durable-objects'});
  }
  const campaigns=[...campaignMap.values()];
  const trialKey=t=>JSON.stringify([t.campaign,t.id]);
  const oldTrials=new Map((previous.trials||[]).filter(t=>campaignMap.has(t.campaign)).map(t=>[trialKey(t),t]));
  const trialMap=new Map(partial?oldTrials:[]);
  const phaseOrder={proposing:0,running:1,scoring:2,completed:3,failed:3,cancelled:3};
  function staleTrial(old,incoming){
    if(!old)return false;
    if(staleCampaign(incoming.campaign))return true;
    if(number(phaseOrder[old.phase])>number(phaseOrder[incoming.phase]))return true;
    if(phaseOrder[old.phase]===3&&incoming.phase!==old.phase)return true;
    if(old.phase===incoming.phase&&Number.isFinite(old.percent)&&Number.isFinite(incoming.percent)&&old.percent>incoming.percent)return true;
    for(const field of ['receivedAt','heartbeat']){
      if(Number.isFinite(old[field])&&Number.isFinite(incoming[field])&&old[field]!==incoming[field])return old[field]>incoming[field];
    }
    return false;
  }
  for(const t of state.trials||[]){
    if(!campaignMap.has(t.campaign))continue;
    const key=trialKey(t),old=oldTrials.get(key);
    // Projections omit case evidence. Keep it when a newer summary arrives,
    // and ignore an older projection even if the workspace cursor is newer.
    trialMap.set(key,staleTrial(old,t)?old:{...old,...t});
  }
  const reviews=state.reviews||{},requested=state.reviewRequests||{};
  const mergeEvents=(field,descending,limit)=>{
    if(!partial)return state[field]||[];
    const rows=new Map((previous[field]||[]).filter(row=>campaignMap.has(row.campaign)).map(row=>[row.id,row]));
    for(const row of state[field]||[])if(!rows.has(row.id)||!staleCampaign(row.campaign))rows.set(row.id,row);
    const values=[...rows.values()].sort((a,b)=>descending?number(b.at)-number(a.at):number(a.at)-number(b.at));
    return descending?values.slice(0,limit):values.slice(-limit);
  };
  const agents=partial?(previous.agents||[]).filter(a=>campaignMap.has(a.campaign)&&(!incomingCampaigns.has(a.campaign)||staleCampaign(a.campaign))):[];
  agents.push(...(state.agents||[]).filter(a=>!partial||!staleCampaign(a.campaign)));
  return {...previous,...state,campaigns,trials:[...trialMap.values()].map(t=>({...t,...(reviews[t.id]?{decision:reviews[t.id].decision}:requested[t.id]?{decision:'review'}:{})})),agents,events:mergeEvents('events',true,120),eventLog:mergeEvents('eventLog',false,600),reviews,reviewRequests:requested,holdoutResults:state.holdoutResults||(sameWorkspace?previous.holdoutResults:{})||{},annotations:state.annotations||{},datasets:state.datasets||[],drafts:state.drafts||[],handoffs:state.handoffs||[],workspaceId};
}
export function useWorkspace({data,setData}){
  const [selection,setSelection]=useState(workspaceSelection);
  const [value,setValue]=useState({available:false,checked:false,status:'connecting',workspace:null,pending:[],error:null,cursor:0});
  const state=useRef(data),update=useRef(setData),cursor=useRef(0),bootstrapped=useRef(false),selected=useRef(selection),selectionAttempt=useRef(0);
  state.current=data;update.current=setData;selected.current=selection;
  const ingest=useCallback(message=>{
    if(!message||(!message.state&&!message.workspace))return;
    if(selected.current&&message.workspace?.id&&message.workspace.id!==selected.current)return;
    if(Number.isFinite(message.cursor)&&message.cursor<cursor.current&&!message.reset)return;
    if(message.state){if(!bootstrapped.current){archiveLocal(state.current);bootstrapped.current=true;}update.current(current=>mergeWorkspaceSnapshot(current,message));}
    cursor.current=message.cursor??cursor.current;
    if(message.workspace?.id)setCommandScope(message.workspace.id);
    setValue(current=>({...current,available:true,checked:true,workspace:message.workspace||current.workspace,cursor:cursor.current,error:null,pending:pendingCommands(message.workspace?.id||current.workspace?.id)}));
  },[]);
  const scopedRequest=useCallback((path,body,signal)=>requestRuntime(path,body,signal,selection),[selection]);
  const refresh=useCallback(async()=>{const next=await scopedRequest('/workspace');if(selected.current===selection)ingest(next);return next;},[ingest,scopedRequest,selection]);
  useEffect(()=>{
    let active=true,socket,retry,poll;const controller=new AbortController();
    const current=()=>active&&selected.current===selection;
    function unavailable(error){if(!current())return;setValue(v=>({...v,available:false,checked:true,status:'unavailable',error:error.message}));}
    async function connect(){
      if(!current())return;
      try{
        const next=await scopedRequest('/workspace',null,controller.signal);if(!current())return;ingest(next);
        await retryStoredCommands(scopedRequest,next.workspace.id);
        if(!current())return;
        const url=new URL('/api/research/workspace/stream',window.location.origin);url.protocol=url.protocol==='https:'?'wss:':'ws:';url.searchParams.set('cursor',String(cursor.current));if(selection)url.searchParams.set('workspace',selection);
        socket=new WebSocket(url);
        socket.onopen=()=>{if(current())setValue(v=>({...v,status:'connected',error:null}));};
        socket.onmessage=event=>{if(!current())return;try{const message=JSON.parse(event.data);if(message.type==='access.revoked'){unavailable(new Error('Your workspace access has been removed.'));socket.close();return;}if(message.state)ingest(message);else if(message.type!=='pong'&&message.type!=='ready')refresh().catch(unavailable);}catch{socket.close();}};
        socket.onclose=()=>{if(current()){setValue(v=>({...v,status:v.available?'reconnecting':'unavailable'}));retry=setTimeout(connect,2500);}};
        socket.onerror=()=>socket.close();
      }catch(error){if(current()&&error.name!=='AbortError'){unavailable(error);retry=setTimeout(connect,8000);}}
    }
    connect();poll=setInterval(()=>{if(bootstrapped.current)refresh().catch(unavailable);},20000);
    const changed=()=>setValue(v=>({...v,pending:pendingCommands(v.workspace?.id)}));window.addEventListener('autoresearch:outbox',changed);
    return()=>{active=false;controller.abort();clearTimeout(retry);clearInterval(poll);window.removeEventListener('autoresearch:outbox',changed);if(socket){socket.onclose=null;socket.close();}};
  },[ingest,refresh,scopedRequest,selection]);
  const command=useCallback(async(action,record)=>{
    if(!value.available||!value.workspace?.id)throw new Error('Workspace connection is not ready.');
    const result=await sendStoredCommand(scopedRequest,'/workspace/commands',{action,record},{workspaceId:value.workspace.id});if(selected.current===selection){ingest(result);if(!result.state)await refresh();}return result;
  },[value.available,value.workspace?.id,ingest,refresh,scopedRequest,selection]);
  const create=useCallback(async(campaign,trials=[])=>{
    if(!value.available||!value.workspace?.id)throw new Error('Connect before creating a shared experiment.');
    const result=await sendStoredCommand(scopedRequest,`/campaigns/${encodeURIComponent(campaign.id)}`,{campaign,trials},{workspaceId:value.workspace.id});
    if(selected.current!==selection)return result;
    if(result.state)update.current(current=>({...current,campaigns:[...current.campaigns.filter(c=>c.id!==campaign.id),...result.state.campaigns.map(c=>({...c,runtime:'durable-objects'}))],trials:[...current.trials.filter(t=>t.campaign!==campaign.id),...(result.state.trials||[])]}));
    await refresh();return result;
  },[value.available,value.workspace?.id,refresh,scopedRequest,selection]);
  const importLocal=useCallback(async()=>{
    const archive=localArchive();if(!archive)return;
    for(const campaign of archive.campaigns||[]){if(selected.current!==selection)throw new Error('Workspace changed; remaining imports were paused.');if(state.current.campaigns.some(c=>c.id===campaign.id))continue;await create({...campaign,execution:{...campaign.execution,enabled:false}},(archive.trials||[]).filter(t=>t.campaign===campaign.id&&!['proposing','running','scoring'].includes(t.phase)));}
    await refresh();
  },[create,refresh,selection]);
  const retry=useCallback(async()=>{await retryStoredCommands(scopedRequest,value.workspace?.id);await refresh();},[value.workspace?.id,refresh,scopedRequest]);
  const select=useCallback(async(id)=>{
    const attempt=++selectionAttempt.current;const target=id?.trim()||null;if(target&&!/^[A-Za-z0-9_-]{1,80}$/.test(target))throw new Error('Enter a valid workspace ID.');
    const verified=await requestRuntime('/workspace',null,undefined,target);if(attempt!==selectionAttempt.current)return;
    selected.current=target;setWorkspaceSelection(target);cursor.current=0;setSelection(target);setValue(v=>({...v,available:false,status:'connecting',pending:[]}));ingest({...verified,reset:true});
  },[ingest]);
  return {...value,selection,select,ingest,refresh,command,create,importLocal,retry};
}
