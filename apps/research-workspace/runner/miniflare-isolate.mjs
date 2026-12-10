import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';
import {readIsolateJson,remainingTimeout,validateIsolateModules} from './isolate.js';

/** Local verification adapter; production uses the Worker Loader adapter. */
export function createMiniflareIsolateFactory({compatibilityDate='2026-11-25',onBlockedRequest=()=>{}}={}) {
  return async function createIsolate({id,modules,mainModule='entrypoint.js',timeoutMs=15000,maxOutputBytes=65536,deadline,signal}) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,256}$/.test(id)) throw new Error('Invalid isolate identity.');
    validateIsolateModules(modules,mainModule);
    const mf = new Miniflare({...convertV4MiniflareOptions({
      log:new Log(LogLevel.NONE),
      workers:[{name:'repository-candidate',modules:modules.map(module=>({type:'ESModule',path:`/repository/${module.name}`,contents:module.content})),modulesRoot:'/repository',compatibilityDate,cf:false,outboundService:()=>{onBlockedRequest();return new Response('External requests are denied',{status:403});}}],
    }),enableDevRegistry:false});
    let disposed=false;
    async function dispose(){if(!disposed){disposed=true;try{await mf.dispose();}catch(error){if(error?.code!=='ERR_RUNTIME_FAILURE')throw error;}}}
    async function request(path,body) {
      if (disposed || signal?.aborted) throw new Error('Repository assignment cancelled.');
      const timeoutMsNow=remainingTimeout(deadline,timeoutMs);
      let timer,listener;
      const stop=new Promise((_,reject)=>{
        timer=setTimeout(()=>{void dispose();reject(new Error('Isolate wall-clock deadline exceeded.'));},timeoutMsNow);
        listener=()=>{void dispose();reject(new Error('Repository assignment cancelled.'));};
        signal?.addEventListener('abort',listener,{once:true});
      });
      try {
        return await Promise.race([
          mf.dispatchFetch(`http://candidate.invalid${path}`,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}).then(response=>readIsolateJson(response,maxOutputBytes)),stop,
        ]);
      } finally {clearTimeout(timer);signal?.removeEventListener('abort',listener);}
    }
    return {probe:()=>request('/__build'),invoke:(exportName,args)=>request('/invoke',{exportName,args}),dispose,isolation:{runtime:'local-workerd',externalNetwork:false,bindings:false,nodeCompatibility:false,cpuLimit:'external-process-deadline'}};
  };
}
