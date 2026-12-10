import {handleMcp} from './mcp.js';
import {MCP_VERSION,RESEARCH_TOOLS,MCP_CAPABILITIES} from './mcp-catalog.js';
/** Sites authenticates the caller; backend credentials never reach the browser. */
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const validPath=path=>['/runtime','/benchmarks','/paradigms','/repository/capabilities','/repository/example','/repository/source-acquisition','/repository/runs'].includes(path)||/^\/repository\/runs\/[A-Za-z0-9_-]{1,80}(?:\/(?:actions|stream|events|trials\/[A-Za-z0-9_-]{1,80}))?$/.test(path)||/^\/workspace(?:\/(?:commands|stream|audit))?$/.test(path)||/^\/handoffs\/[A-Za-z0-9_.:-]{1,159}(?:\/reconcile)?$/.test(path)||/^\/campaigns\/[A-Za-z0-9_-]{1,80}(?:\/(?:commands|stream|contract|links|trials\/[A-Za-z0-9_-]{1,160}))?$/.test(path);
async function boundedJson(request,limit=524288){
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw Object.assign(new Error('Use application/json.'),{status:415});
  const reader=request.body?.getReader();if(!reader)throw Object.assign(new Error('JSON body required.'),{status:400});
  let bytes=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>limit){await reader.cancel();throw Object.assign(new Error('Request body exceeds the configured limit.'),{status:413});}chunks.push(value);}}finally{reader.releaseLock();}
  const buffer=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){buffer.set(chunk,offset);offset+=chunk.length;}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer));}catch{throw Object.assign(new Error('Invalid JSON.'),{status:400});}
}
export function createHandler(assets={}){
  return {async fetch(request,env){
    const url=new URL(request.url),research=url.pathname.startsWith('/api/research/'),mcp=url.pathname==='/mcp';
    if(research||mcp){
      const actor=request.headers.get('oai-authenticated-user-id');
      if(!actor)return json({ok:false,error:'Sign in to use the research workspace.'},401);
      if(!env.RESEARCH_BACKEND_ORIGIN||!env.RESEARCH_SERVICE_TOKEN)return json({ok:false,error:'Durable Object runtime is not configured.'},503);
      const upgrade=request.headers.get('upgrade')?.toLowerCase()==='websocket';
      if(request.method==='POST'||upgrade){const origin=request.headers.get('origin');if((!mcp&&origin!==url.origin)||(mcp&&origin&&origin!==url.origin))return json({ok:false,error:'The request origin is not allowed.'},403);}
      if(!['GET','POST'].includes(request.method)||mcp&&request.method!=='POST')return json({ok:false,error:'Method not allowed.'},405);
      const workspace=request.headers.get('x-research-workspace')||url.searchParams.get('workspace');
      if(workspace&&!/^[A-Za-z0-9_-]{1,80}$/.test(workspace))return json({ok:false,error:'Invalid workspace identifier.'},400);
      let endpoint;try{endpoint=new URL(env.RESEARCH_BACKEND_ORIGIN);if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password)throw new Error();}catch{return json({ok:false,error:'Runtime endpoint is not configured correctly.'},503);}
      async function forward(path,{body,stream=false,cursor}={}){
        const route=new URL(path,'https://research.internal');
        if(!path.startsWith('/')||route.origin!=='https://research.internal'||route.hash||!validPath(route.pathname)||[...route.searchParams.keys()].some(key=>key!=='cursor'))throw Object.assign(new Error('Not found.'),{status:404});
        const target=new URL(endpoint);target.pathname=`/api${route.pathname}`;target.search='';const after=cursor??route.searchParams.get('cursor');if(after!=null){if(!/^\d{1,16}$/.test(String(after)))throw Object.assign(new Error('Invalid event cursor.'),{status:422});target.searchParams.set('cursor',after);}
        // Construct headers from scratch: caller Authorization, actor assertions,
        // cookies, forwarding headers and upstream URLs are never forwarded.
        const headers=new Headers({'Authorization':`Bearer ${env.RESEARCH_SERVICE_TOKEN}`,'X-Research-Actor':actor});
        if(workspace)headers.set('X-Research-Workspace',workspace);
        if(body!==undefined)headers.set('content-type','application/json');
        if(stream){headers.set('upgrade','websocket');for(const key of ['connection','sec-websocket-key','sec-websocket-version','sec-websocket-protocol']){const value=request.headers.get(key);if(value)headers.set(key,value);}}
        const response=await fetch(target,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'manual'});
        if(response.status>=300&&response.status<400)throw Object.assign(new Error('The research runtime returned an unexpected redirect.'),{status:502});
        return response;
      }
      try{
        const api=async(path,body)=>{const response=await forward(path,{body});const value=await response.json();if(!response.ok||value.ok===false)throw Object.assign(new Error(value.error||'Research operation failed.'),{status:response.status});return value;};
        if(mcp)return await handleMcp(await boundedJson(request,3*1024*1024),request,{api,openStream:()=>forward('/workspace/stream',{stream:true})});
        const path=url.pathname.slice('/api/research'.length);
        if(path==='/capabilities'&&request.method==='GET')return json({ok:true,protocolVersion:MCP_VERSION,capabilities:MCP_CAPABILITIES,tools:RESEARCH_TOOLS,endpoint:'/mcp',authentication:'Sites OAuth and workspace membership',runtime:await api('/runtime')});
        if(!validPath(path))return json({ok:false,error:'Not found.'},404);
        return await forward(path,{body:request.method==='POST'?await boundedJson(request,path.startsWith('/repository/')?3*1024*1024:524288):undefined,stream:upgrade,cursor:path.endsWith('/stream')||path.endsWith('/events')?url.searchParams.get('cursor'):undefined});
      }catch(error){return json({ok:false,error:error.status?error.message:'The research runtime could not be reached. Retry the same command.'},error.status||502);}
    }
    if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405});
    const entry=assets[url.pathname]||(!url.pathname.split('/').at(-1)?.includes('.')?assets['/index.html']:null);
    if(!entry)return new Response('Not found',{status:404});
    const headers={'content-type':entry.type,'x-content-type-options':'nosniff','referrer-policy':'strict-origin-when-cross-origin','cache-control':url.pathname.startsWith('/assets/')?'private, max-age=31536000, immutable':'private, no-cache'};
    return new Response(request.method==='HEAD'?null:entry.body,{headers});
  }};
}
export default createHandler(typeof ASSETS==='undefined'?{}:ASSETS);
