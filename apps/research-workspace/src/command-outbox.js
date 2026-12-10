// Persist user intent before sending. Transport retries retain the same key.
const PREFIX='autoresearch.commands.v1:';
let scope=null;
const memory=new Map();
const inflight=new Map();
const stable=value=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
const clone=value=>JSON.parse(JSON.stringify(value));
function persistenceError(){return new Error('The browser could not safely save command state. Enable site storage or free storage space, then retry the pending command with its original key.');}
function storage(required=false){
  try{const target=globalThis.localStorage;if(target)return target;}catch{}
  if(required&&typeof window!=='undefined')throw persistenceError();
  return null;
}
function read(id,required=false){
  try{
    const target=storage(required);
    if(!target)return clone(memory.get(id)||[]);
    const rows=JSON.parse(target.getItem(PREFIX+id)||'[]');
    if(!Array.isArray(rows))throw new Error('Invalid command storage.');
    return rows;
  }catch{if(required&&typeof window!=='undefined')throw persistenceError();return clone(memory.get(id)||[]);}
}
function write(id,rows){
  // A browser command must survive a page close before it can reach the API.
  // Nonbrowser consumers have an explicit process-lifetime memory fallback.
  const serialized=JSON.stringify(rows),target=storage(true);
  if(target){try{target.setItem(PREFIX+id,serialized);}catch{throw persistenceError();}}
  memory.set(id,JSON.parse(serialized));
  if(typeof window!=='undefined')window.dispatchEvent(new Event('autoresearch:outbox'));
}
export function setCommandScope(value){scope=value;}
export function pendingCommands(id=scope){return id?read(id):[];}
export function forgetFailedCommand(key,id=scope){if(id)write(id,read(id,true).filter(row=>row.key!==key||row.status!=='failed'));}
export async function sendStoredCommand(request,path,input,{workspaceId=scope}={}){
  if(!workspaceId)throw new Error('Connect to your workspace before sending a command.');
  const provided={...input};delete provided.idempotencyKey;
  // Snapshot the exact JSON body; later caller mutations must not alter a retry.
  const body=JSON.parse(stable(provided));
  const fingerprint=stable({path,body}),rows=read(workspaceId,true);
  if(input.idempotencyKey&&rows.some(row=>row.key===input.idempotencyKey&&row.fingerprint!==fingerprint))throw new Error('This retry key already belongs to a different command.');
  let entry=rows.find(row=>row.status!=='failed'&&row.fingerprint===fingerprint);
  if(!entry){
    if(rows.length>=100)throw new Error('Resolve pending commands before adding more work.');
    entry={key:input.idempotencyKey||crypto.randomUUID(),path,body,fingerprint,status:'pending',createdAt:new Date().toISOString(),attempts:0};
    write(workspaceId,[...rows,entry]);
  }
  const identity=JSON.stringify([workspaceId,entry.key]);
  if(inflight.has(identity))return inflight.get(identity);
  // Defer execution until the in-flight identity is registered, including when
  // a request adapter throws synchronously before returning a promise.
  const task=Promise.resolve().then(async()=>{
    try{
      write(workspaceId,read(workspaceId,true).map(row=>row.key===entry.key?{...row,status:'pending',attempts:row.attempts+1}:row));
      const response=await request(path,{...entry.body,idempotencyKey:entry.key},undefined,workspaceId);
      write(workspaceId,read(workspaceId,true).filter(row=>row.key!==entry.key));
      return response;
    }catch(error){
      // Only a definite application rejection is final. A timeout, gateway
      // failure or dropped response could follow a committed server write.
      const failed=error.apiResponse&&error.status>=400&&error.status<500&&error.status!==408&&error.status!==429;
      write(workspaceId,read(workspaceId,true).map(row=>row.key===entry.key?{...row,status:failed?'failed':'unknown',error:error.message}:row));
      throw error;
    }finally{inflight.delete(identity);}
  });
  inflight.set(identity,task);return task;
}
export async function retryStoredCommands(request,workspaceId=scope){
  const outcomes=[];
  for(const entry of pendingCommands(workspaceId).filter(row=>row.status!=='failed')){
    try{outcomes.push({key:entry.key,ok:true,response:await sendStoredCommand(request,entry.path,{...entry.body,idempotencyKey:entry.key},{workspaceId})});}
    catch(error){outcomes.push({key:entry.key,ok:false,error:error.message});if(!error.apiResponse||error.status>=500)break;}
  }
  return outcomes;
}
