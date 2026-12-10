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
 if(relative==='docs/DEPLOYMENT.md')bytes=await fs.readFile(path.join(root,'docs/DEPLOYMENT-PORTABLE.md'));
 if(relative==='.gitignore')bytes=Buffer.from(bytes.toString('utf8')+'\ndist/\n.openai/\n');
 const output=path.join(destination,relative);await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,bytes);
 files.push({path:relative,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
}
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const dirty=!!execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim();
await fs.writeFile(path.join(destination,'SOURCE-MANIFEST.json'),JSON.stringify({source_commit:commit,source_dirty:dirty,exclusions:['private hosting metadata','generated builds','credentials','local runtime data'],deployment_document:'portable deployment guide replaces account-specific record',files},null,2)+'\n');
console.log(JSON.stringify({destination,source_commit:commit,source_dirty:dirty,files:files.length,total_bytes:files.reduce((sum,file)=>sum+file.bytes,0)}));
