import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const destination=process.argv[2]?path.resolve(process.argv[2]):await fs.mkdtemp(path.join(os.tmpdir(),'autoresearch-source-'));
if(destination===root||destination.startsWith(root+path.sep))throw new Error('Export into a separate directory outside the source checkout.');
await fs.mkdir(destination,{recursive:true});
if((await fs.readdir(destination)).length)throw new Error('Export destination must be empty.');
const tracked=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
const paths=[...new Set(tracked)].filter(file=>!['.git/','.openai/','dist/','node_modules/'].some(prefix=>file.startsWith(prefix))&&!/(^|\/)(\.env(?:\..*)?|\.dev\.vars(?:\..*)?)$/.test(file)).sort();
const files=[];
for(const relative of paths){
 const source=path.join(root,relative),stat=await fs.lstat(source);
 if(!stat.isFile())throw new Error(`Only regular source files may be exported: ${relative}`);
 let bytes=await fs.readFile(source);
 if(relative==='docs/DEPLOYMENT.md')bytes=Buffer.from(`# Deployment guide\n\nThe workspace supports local simulation and an authenticated Cloudflare runtime. The owner-private prototype uses a Site Worker proxy and separately deployed CampaignDO/TrialDO classes. Agents and trial measurements remain simulated.\n\n## Reproduce the source\n\nFrom the research workspace package root (apps/research-workspace in the GitHub repository), run npm ci, then npm run build, then npm run check. Node 24 is the recommended test runtime. The build works without a private Sites identity; registering a Site supplies its hosting manifest. Generated bundles, credentials, account identifiers, and private hosting metadata are not part of this export.\n\n## Deploy the runtime\n\nCopy backend/wrangler.example.jsonc to a local deployment configuration, choose your Worker name/account, and provision the CampaignDO and TrialDO bindings with the v1 SQLite migration. Set a random RESEARCH_SERVICE_TOKEN as a Worker secret. Set the matching secret and RESEARCH_BACKEND_ORIGIN on the authenticated UI proxy. Preserve the namespace identities for subsequent code releases. Do not run a fresh-namespace migration as a routine UI update.\n\nThe proxy in worker/index.js relies on the hosting platform's verified visitor header. A different host needs its own authenticated identity adapter before exposing APIs. It must strip caller-supplied identity headers and enforce tenant authorization. The backend service token is not a browser credential.\n\nRead [BACKEND.md](BACKEND.md) for implemented routes and guarantees, [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md) for release gates, and [CLOSEOUT.md](CLOSEOUT.md) for observed checks and remaining limitations. Real runners, durable workspace discovery, and production multi-tenant authorization are planned rather than supplied by this prototype.\n`);
 if(relative==='.gitignore')bytes=Buffer.from(bytes.toString('utf8')+'\ndist/\n.openai/\n');
 const output=path.join(destination,relative);await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,bytes);
 files.push({path:relative,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
}
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const dirty=!!execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim();
await fs.writeFile(path.join(destination,'SOURCE-MANIFEST.json'),JSON.stringify({source_commit:commit,source_dirty:dirty,exclusions:['private hosting metadata','generated builds','credentials','local runtime data'],deployment_document:'portable deployment guide replaces account-specific record',files},null,2)+'\n');
console.log(JSON.stringify({destination,source_commit:commit,source_dirty:dirty,files:files.length,total_bytes:files.reduce((sum,file)=>sum+file.bytes,0)}));
