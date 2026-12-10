import {build} from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd(),dist=path.join(root,'dist'),assets={};
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.json':'application/json'};
async function collect(directory){for(const entry of await fs.readdir(directory,{withFileTypes:true})){const filename=path.join(directory,entry.name);if(entry.isDirectory())await collect(filename);else{const relative='/'+path.relative(dist,filename).split(path.sep).join('/');const type=types[path.extname(filename)];if(!type)throw new Error(`Unsupported embedded asset: ${relative}`);assets[relative]={type,body:await fs.readFile(filename,'utf8')};}}}
await collect(dist);
if(!assets['/index.html'])throw new Error('Vite did not produce the application entry point.');
const bundled=await build({entryPoints:[path.join(root,'worker/index.js')],bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',external:['cloudflare:*']});
const source=bundled.outputFiles[0].text;
await fs.rm(dist,{recursive:true,force:true});
await fs.mkdir(path.join(dist,'server'),{recursive:true});
await fs.mkdir(path.join(dist,'.openai'),{recursive:true});
await fs.writeFile(path.join(dist,'server/index.js'),`const ASSETS=${JSON.stringify(assets)};\n${source}`);
try{await fs.copyFile(path.join(root,'.openai/hosting.json'),path.join(dist,'.openai/hosting.json'));}
catch(error){if(error.code!=='ENOENT')throw error;} // A portable checkout can build without a private Sites identity.
console.log(`Built Sites Worker with ${Object.keys(assets).length} embedded application assets.`);
