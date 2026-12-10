import {readIsolateJson,remainingTimeout,validateIsolateModules} from './isolate.js';

/**
 * Production isolate adapter. REPOSITORY_LOADER must be a real Worker Loader
 * binding. Every assignment/repetition has a distinct immutable loader key.
 * No credentials, storage, service bindings, Node compatibility or outbound
 * capability are passed to evaluated code.
 */
export function createCloudflareIsolateFactory(env,{compatibilityDate='2026-12-06',cpuMs=10}={}) {
  if (typeof env?.REPOSITORY_LOADER?.get !== 'function') throw new Error('The repository Worker Loader binding is not configured.');
  if (!Number.isInteger(cpuMs) || cpuMs < 1 || cpuMs > 100) throw new Error('Invalid repository isolate CPU limit.');
  return async function createIsolate({id,modules,mainModule='entrypoint.js',timeoutMs=15000,maxOutputBytes=65536,deadline,signal}) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,256}$/.test(id)) throw new Error('Invalid immutable isolate identity.');
    validateIsolateModules(modules,mainModule);
    let disposed = false;
    const config = {compatibilityDate,mainModule,modules:Object.fromEntries(modules.map(module=>[module.name,{js:module.content}])),globalOutbound:null,env:{},limits:{cpuMs,subRequests:0}};
    const worker = env.REPOSITORY_LOADER.get(id,async()=>config);
    const entrypoint = worker.getEntrypoint(null,{limits:{cpuMs,subRequests:0}});
    async function request(path,body) {
      if (disposed || signal?.aborted) throw new Error('Repository assignment cancelled.');
      const timeout = AbortSignal.timeout(remainingTimeout(deadline,timeoutMs));
      const requestSignal = signal ? AbortSignal.any([signal,timeout]) : timeout;
      const response = await entrypoint.fetch(new Request(`https://candidate.invalid${path}`,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:requestSignal,redirect:'manual'}));
      return readIsolateJson(response,maxOutputBytes);
    }
    return {
      probe:()=>request('/__build'),
      invoke:(exportName,args)=>request('/invoke',{exportName,args}),
      dispose:async()=>{disposed=true;},
      isolation:{runtime:'cloudflare-worker-loader',externalNetwork:false,bindings:false,nodeCompatibility:false,cpuMs,subRequests:0},
    };
  };
}
