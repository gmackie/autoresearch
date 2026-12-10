import {requestRuntime} from './runtime-client.js';
import {sendStoredCommand} from './command-outbox.js';

const ACTIONS=new Set(['prepare','baseline','start','pause','stop','validate','approve','handoff']);
export const REPOSITORY_INPUT_MAX_BYTES=3*1024*1024;
const runPath=id=>{
  if(typeof id!=='string'||!id||id.length>160||/[\u0000-\u001f]/.test(id))throw new Error('A repository run ID is required.');
  return `/repository/runs/${encodeURIComponent(id)}`;
};
const key=value=>{
  if(typeof value!=='string'||!value||value.length>160||/[\u0000-\u001f]/.test(value))throw new Error('A stable idempotency key is required.');
  return value;
};

/** A retry uses the caller's original identity; this adapter never invents one. */
export function createRepositoryService({request=requestRuntime,workspaceId,subscribe=subscribeRepositoryRun}={}){
  const call=(path,body,signal)=>request(path,body,signal,workspaceId);
  const write=(path,body)=>{
    if(!workspaceId)throw new Error('Connect to your workspace before sending a repository command.');
    return sendStoredCommand(request,path,body,{workspaceId});
  };
  return {
    list:({signal}={})=>call('/repository/runs',null,signal),
    get:(id,{signal}={})=>call(runPath(id),null,signal),
    evidence:(id,candidateId,{signal}={})=>{
      if(typeof candidateId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(candidateId))throw new Error('A valid repository candidate ID is required.');
      return call(`${runPath(id)}/trials/${encodeURIComponent(candidateId)}`,null,signal);
    },
    example:({signal}={})=>call('/repository/example',null,signal),
    importSource:(input,{signal}={})=>call('/repository/source-acquisition',input,signal),
    create:({name,input,idempotencyKey})=>write('/repository/runs',{name,input,idempotencyKey:key(idempotencyKey)}),
    action:(id,action,{idempotencyKey,candidateId}={})=>{
      if(!ACTIONS.has(action))throw new Error('Unsupported repository action.');
      return write(`${runPath(id)}/actions`,{action,idempotencyKey:key(idempotencyKey),...(candidateId?{candidateId}:{})});
    },
    subscribe:(id,onEvent,options={})=>subscribe({id,workspaceId,onEvent,...options}),
  };
}

/** Bounded reconnects complement the workspace's HTTP refresh fallback. */
export function subscribeRepositoryRun({id,workspaceId,onEvent,onStatus=()=>{},origin=globalThis.location?.origin,WebSocketImpl=globalThis.WebSocket,setTimer=setTimeout,clearTimer=clearTimeout}){
  if(!origin||!WebSocketImpl){onStatus('polling');return()=>{};}
  const base=new URL(`/api/research${runPath(id)}/stream`,origin);
  base.protocol=base.protocol==='https:'?'wss:':'ws:';
  if(workspaceId)base.searchParams.set('workspace',workspaceId);
  let stopped=false,socket,timer,retries=0,cursor=0;
  function connect(){
    if(stopped)return;
    const url=new URL(base);url.searchParams.set('cursor',String(cursor));
    onStatus('connecting');
    try{socket=new WebSocketImpl(url.href);}catch{onStatus('polling');return;}
    socket.onopen=()=>{if(!stopped){retries=0;onStatus('live');}};
    socket.onmessage=event=>{
      if(stopped)return;
      try{
        const value=JSON.parse(event.data);
        if(value.type==='access.revoked'){onStatus('unavailable');stopped=true;socket.close();return;}
        if(value.run?.id&&value.run.id!==id)return;
        if(Number.isFinite(value.cursor)){
          if(value.cursor<cursor&&!value.reset)return;
          cursor=value.cursor;
        }
        if(!['pong','ready'].includes(value.type))onEvent(value);
      }catch{socket.close();}
    };
    socket.onerror=()=>socket.close();
    socket.onclose=()=>{
      if(stopped)return;
      onStatus('polling');
      if(++retries<=3)timer=setTimer(connect,2500);
    };
  }
  connect();
  return()=>{stopped=true;if(timer)clearTimer(timer);if(socket){socket.onclose=null;socket.close();}};
}

export function parseRepositoryRunInput(text){
  if(typeof text!=='string'||new TextEncoder().encode(text).byteLength>REPOSITORY_INPUT_MAX_BYTES)throw new Error('Keep the repository input bundle under 3 MiB.');
  let value;try{value=JSON.parse(text);}catch{throw new Error('Provide a complete repository input bundle as JSON.');}
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('The repository input bundle must be a JSON object.');
  return value;
}

/** Attach server-verified bytes while keeping the experiment settings explicit. */
export function attachRepositorySource(input,source){
  if(!input?.definition||typeof input.definition!=='object'||Array.isArray(input.definition))throw new Error('Load an example or import experiment settings before attaching Source.');
  if(source?.schema!=='autoresearch.repository-snapshot.v1'||source.commitVerified!==true||!/^sha256:[a-f0-9]{64}$/.test(source.digest||'')||!/^[a-f0-9]{40}$/.test(source.revision||''))throw new Error('Source verification did not return a complete verified snapshot.');
  const oldLinks=input.definition.systemLinks||{},oldSource=oldLinks.source;
  const linkedSource={...(oldSource?.repositoryId===source.repositoryId?oldSource:{}),repositoryId:source.repositoryId,revision:source.revision,treeOid:source.treeOid,manifestDigest:source.manifestDigest};
  const result={...input,source,definition:{...input.definition,systemLinks:{...oldLinks,source:linkedSource}}};
  parseRepositoryRunInput(JSON.stringify(result));
  return result;
}
