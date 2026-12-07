import assert from 'node:assert/strict';
import {mkdir,rm} from 'node:fs/promises';
import {build} from 'esbuild';
import React from 'react';
import {renderToString} from 'react-dom/server';
const directory=new URL('../node_modules/.cache/autoresearch-check/',import.meta.url);
await mkdir(directory,{recursive:true});
const output=new URL('app.mjs',directory);
await build({entryPoints:['src/App.jsx'],bundle:true,platform:'node',format:'esm',packages:'external',loader:{'.css':'empty'},outfile:output.pathname,logLevel:'silent'});
globalThis.localStorage={getItem:()=>null};
globalThis.window={location:{hash:''}};
try{
 const {default:App}=await import(output.href);
 for(const route of ['overview','campaigns','campaigns/context','campaigns/triage','live/context','statistics/context','statistics/triage','evaluations/ctx-024','reviews','datasets','connections']){
  window.location.hash='#'+route;
  const html=renderToString(React.createElement(App));assert.ok(html.length>5000,route);assert.ok(!html.includes('NaN'),route);console.log(`PASS render: ${route}`);
 }
}finally{await rm(directory,{recursive:true,force:true});}
