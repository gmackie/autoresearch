/** Shared isolate wire protocol. The candidate never receives expected answers. */
export const ISOLATE_PROTOCOL = 'autoresearch.repository-isolate.v1';
export const ISOLATE_WRAPPER = `const parse = JSON.parse;
const stringify = JSON.stringify;
const ResponseConstructor = Response;
const URLConstructor = URL;
const isArray = Array.isArray;
const apply = Reflect.apply;
const requestText = Request.prototype.text;
const toString = String;
const ownKeys = Object.keys;
const descriptor = Object.getOwnPropertyDescriptor;
const hasOwn = Object.hasOwn;
const finite = Number.isFinite;
const freeze = Object.freeze;
const bounded = value => { if (value.length > 65536) throw new Error('Returned JSON exceeds the output allowance.'); return value; };
function encode(value, depth = 0) {
  if (depth > 24) throw new Error('Returned JSON is nested too deeply.');
  if (value === null) return 'null';
  if (typeof value === 'string') return bounded(stringify(bounded(value)));
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number' && finite(value)) return toString(value);
  if (typeof value !== 'object') throw new Error('Only finite JSON values may be returned.');
  let output = isArray(value) ? '[' : '{';
  const keys = ownKeys(value);
  if (keys.length > 8192) throw new Error('Returned JSON contains too many properties.');
  if (isArray(value)) {
    const length = descriptor(value,'length').value;
    if (keys.length !== length) throw new Error('Returned arrays must be dense JSON values.');
    for (let index = 0; index < length; index++) {
      const item = descriptor(value,toString(index));
      if (!item || !hasOwn(item,'value')) throw new Error('Returned JSON cannot contain getters.');
      output = bounded(output + (index ? ',' : '') + encode(item.value,depth+1));
    }
    return output + ']';
  }
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index], item = descriptor(value,key);
    if (!item || !hasOwn(item,'value')) throw new Error('Returned JSON cannot contain getters.');
    output = bounded(output + (index ? ',' : '') + stringify(key) + ':' + encode(item.value,depth+1));
  }
  return output + '}';
}
const implementationPromise = import('./candidate.js');
// Serialize only own data properties; candidate toJSON/prototype hooks cannot
// manufacture the trusted transport envelope after returning another value.
const reply = (value, status = 200) => new ResponseConstructor(encode(value), {status,headers:{'content-type':'application/json'}});
export default freeze({
  async fetch(request) {
    const implementation = await implementationPromise;
    const path = new URLConstructor(request.url).pathname;
    if (request.method === 'GET' && path === '/__build') return reply({protocol:'autoresearch.repository-isolate.v1',built:true});
    if (request.method !== 'POST' || path !== '/invoke') return new ResponseConstructor('Not found',{status:404});
    const input = parse(await apply(requestText,request,[]));
    if (typeof input.exportName !== 'string' || !isArray(input.args)) return new ResponseConstructor('Invalid call',{status:400});
    const fn = implementation[input.exportName];
    if (typeof fn !== 'function') return new ResponseConstructor('Required export is missing',{status:422});
    try {
      const value = await apply(fn,undefined,input.args);
      return reply({protocol:'autoresearch.repository-isolate.v1',returned:value !== undefined,value:value === undefined ? null : value});
    } catch (error) {
      return reply({protocol:'autoresearch.repository-isolate.v1',error:toString(error?.message || error).slice(0,1024)},422);
    }
  }
});`;

export async function readIsolateJson(response, maxBytes = 65536) {
  if (!(response instanceof Response) && !response?.body?.getReader) throw new Error('Isolate returned no response.');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Isolate returned an empty response.');
  const chunks = []; let total = 0;
  try {
    for (;;) {
      const {value,done} = await reader.read(); if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel(); throw new Error('Isolate output exceeded its byte limit.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength; }
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); }
  catch { throw new Error('Isolate returned invalid JSON.'); }
  if (!response.ok || value.protocol !== ISOLATE_PROTOCOL) throw new Error(value?.error || `Isolate invocation failed (${response.status}).`);
  return value;
}

export function isolateModules(source) {
  if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > 262144) throw new Error('The module profile accepts at most 256 KiB of UTF-8 JavaScript.');
  return [{name:'entrypoint.js',content:ISOLATE_WRAPPER},{name:'candidate.js',content:source}];
}

export function validateIsolateModules(modules,mainModule) {
  if(mainModule!=='entrypoint.js'||!Array.isArray(modules)||modules.length!==2||new Set(modules.map(module=>module.name)).size!==2)throw new Error('The installed profile requires exactly its trusted wrapper and candidate module.');
  if(modules.find(module=>module.name==='entrypoint.js')?.content!==ISOLATE_WRAPPER)throw new Error('The trusted isolate wrapper was altered.');
  const candidate=modules.find(module=>module.name==='candidate.js');
  if(!candidate)throw new Error('Candidate module is missing.');
  isolateModules(candidate.content);
}

export function remainingTimeout(deadline, limitMs) {
  const remaining = Math.min(limitMs, deadline - Date.now());
  if (!Number.isFinite(remaining) || remaining <= 0) throw new Error('Repository assignment deadline expired.');
  return Math.max(1,Math.floor(remaining));
}
