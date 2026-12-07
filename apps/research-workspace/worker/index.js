/** Sites enforces the private audience; execution credentials remain server-only. */
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
export function createHandler(assets={}){
  return {async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname.startsWith('/api/research/')){
      if(!request.headers.get('oai-authenticated-user-id'))return json({ok:false,error:'Sign in to use the research runtime.'},401);
      if(!env.RESEARCH_BACKEND_ORIGIN||!env.RESEARCH_SERVICE_TOKEN)return json({ok:false,error:'Durable Object runtime is not configured.'},503);
      const path=url.pathname.slice('/api/research'.length);
      const valid=path==='/runtime'||/^\/campaigns\/[A-Za-z0-9_-]{1,80}(?:\/(?:commands|stream))?$/.test(path);
      if(!valid)return json({ok:false,error:'Not found.'},404);
      if(!['GET','POST'].includes(request.method))return json({ok:false,error:'Method not allowed.'},405);
      const upgrade=request.headers.get('upgrade')?.toLowerCase()==='websocket';
      if(request.method==='POST'||upgrade){
        const origin=request.headers.get('origin');
        if(origin!==url.origin)return json({ok:false,error:'The request origin is not allowed.'},403);
      }
      if(request.method==='POST'&&!request.headers.get('content-type')?.startsWith('application/json'))return json({ok:false,error:'Use application/json.'},415);
      if(Number(request.headers.get('content-length'))>524288)return json({ok:false,error:'Request body exceeds the configured limit.'},413);
      let target;
      try{target=new URL(env.RESEARCH_BACKEND_ORIGIN);if(target.protocol!=='https:')throw new Error();}catch{return json({ok:false,error:'Runtime endpoint is not configured correctly.'},503);}
      target.pathname=`/api${path}`;target.search='';
      if(path.endsWith('/stream')&&url.searchParams.has('cursor'))target.searchParams.set('cursor',url.searchParams.get('cursor'));
      const headers=new Headers({'Authorization':`Bearer ${env.RESEARCH_SERVICE_TOKEN}`});
      if(request.method==='POST')headers.set('content-type','application/json');
      if(upgrade){for(const key of ['upgrade','connection','sec-websocket-key','sec-websocket-version','sec-websocket-protocol']){const value=request.headers.get(key);if(value)headers.set(key,value);}}
      try{
        const response=await fetch(target,{method:request.method,headers,body:request.method==='POST'?request.body:undefined,redirect:'manual'});
        // Keep credentials at the configured endpoint; support the Site's compatibility date.
        if(response.status>=300&&response.status<400)return json({ok:false,error:'The research runtime returned an unexpected redirect.'},502);
        return response;
      }
      catch{return json({ok:false,error:'The research runtime could not be reached. Try reconnecting.'},502);}
    }
    if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405});
    const entry=assets[url.pathname]||(!url.pathname.split('/').at(-1)?.includes('.')?assets['/index.html']:null);
    if(!entry)return new Response('Not found',{status:404});
    const headers={'content-type':entry.type,'x-content-type-options':'nosniff','referrer-policy':'strict-origin-when-cross-origin','cache-control':url.pathname.startsWith('/assets/')?'private, max-age=31536000, immutable':'private, no-cache'};
    return new Response(request.method==='HEAD'?null:entry.body,{headers});
  }};
}
export default createHandler(typeof ASSETS==='undefined'?{}:ASSETS);
