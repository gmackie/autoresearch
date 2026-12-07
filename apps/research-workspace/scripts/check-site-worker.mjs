import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHandler} from '../worker/index.js';
const built=await import(`data:text/javascript;base64,${Buffer.from(await readFile('dist/server/index.js','utf8')).toString('base64')}`);
const page=await built.default.fetch(new Request('https://lab.test/'),{});
assert.equal(page.status,200);assert.match(await page.text(),/<div id="root">/);
const handler=createHandler({}),origin='https://lab.test';
const authenticated={'oai-authenticated-user-id':'test-owner'};
const env={RESEARCH_BACKEND_ORIGIN:'https://runtime.test',RESEARCH_SERVICE_TOKEN:'a-test-only-secret-never-used-in-deployment'};
assert.equal((await handler.fetch(new Request(`${origin}/api/research/runtime`),env)).status,401);
assert.equal((await handler.fetch(new Request(`${origin}/api/research/runtime`,{headers:authenticated}),{})).status,503);
assert.equal((await handler.fetch(new Request(`${origin}/api/research/not-a-route`,{headers:authenticated}),env)).status,404);
assert.equal((await handler.fetch(new Request(`${origin}/api/research/campaigns/test/commands`,{method:'POST',headers:{...authenticated,origin:'https://unrelated.test','content-type':'application/json'},body:'{}'}),env)).status,403);
const originalFetch=globalThis.fetch;let forwarded;
globalThis.fetch=async(url,options)=>{forwarded={url:String(url),...options};return Response.json({ok:true,runner:'synthetic'});};
try{
 const response=await handler.fetch(new Request(`${origin}/api/research/campaigns/test/commands?untrusted=https://example.test`,{method:'POST',headers:{...authenticated,origin,'content-type':'application/json',cookie:'do-not-forward','authorization':'do-not-forward'},body:JSON.stringify({action:'step',idempotencyKey:'example'})}),env);
 assert.equal(response.status,200);assert.equal(forwarded.url,'https://runtime.test/api/campaigns/test/commands');assert.equal(forwarded.headers.get('authorization'),`Bearer ${env.RESEARCH_SERVICE_TOKEN}`);assert.equal(forwarded.headers.get('cookie'),null);assert.equal(forwarded.headers.get('oai-authenticated-user-id'),null);assert.equal(response.headers.get('authorization'),null);assert.equal(forwarded.redirect,'manual');
 for(const status of [301,302,303,307,308]){
  let calls=0;
  globalThis.fetch=async()=>{calls++;return new Response(null,{status,headers:{location:'https://unrelated.test/credential-trap'}});};
  const redirected=await handler.fetch(new Request(`${origin}/api/research/runtime`,{headers:authenticated}),env);
  assert.equal(redirected.status,502);assert.equal(redirected.headers.get('location'),null);assert.equal(calls,1);
 }
}finally{globalThis.fetch=originalFetch;}
console.log('PASS: embedded application, private API, missing configuration, route allowlist, origin enforcement, credential isolation, fixed upstream, redirect rejection.');
