/** Convert an exported Source acquisition into a verified complete snapshot.
 * This validates imported bytes and identities. It does not authenticate to
 * Source, reauthorize the exporter, or attest current provider access.
 */
import {createRepositorySnapshot,verifyRepositorySnapshot,repositoryTreeIdentity,hashRepositoryBytes,repositoryGitOid,REPOSITORY_LIMITS} from './repository-contract.js';
import {ScientificContractError,canonicalJson} from './scientific-contract.js';

export const SOURCE_ACQUISITION_IMPORT_SCHEMA='autoresearch.source-acquisition-import.v1';
const HASH=/^sha256:[a-f0-9]{64}$/;
const OID=/^[a-f0-9]{40}$/;
const REPO_ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const MAX_COMMIT_BYTES=262144;
const PROVIDER_LIMIT_FIELDS=['maxFiles','maxSnapshotBytes','maxFileBytes','maxObjectBytes','maxPathBytes','maxPathDepth','maxTreeObjects','maxManifestBytes','maxMetadataBytes','maxListMetadataBytes','maxOperationMetadataBytes','maxOperationObjectBytes','maxOperationObjects','maxPreparedCommits','maxHistoryWalk','maxMetadataQueries'];
const encoder=new TextEncoder();
const requireValue=(condition,message)=>{if(!condition)throw new ScientificContractError(message);};
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
function keys(value,allowed,label){requireValue(plain(value),`${label} must be an object.`);for(const name of Object.keys(value))requireValue(allowed.includes(name),`Unsupported ${label} field: ${name}.`);}
function count(value,label,max=Number.MAX_SAFE_INTEGER){requireValue(Number.isSafeInteger(value)&&value>=0&&value<=max,`${label} must be a bounded nonnegative integer.`);return value;}
function identity(value,expected,label){requireValue(value===expected,`${label} differs from the pinned Source acquisition.`);}

/** Exported provider limits describe the export; our own bounds still govern import. */
function checkProviderLimits(value){
  keys(value,PROVIDER_LIMIT_FIELDS,'Source provider limits');
  for(const [name,maximum] of Object.entries(value)){
    count(maximum,`Source provider limit ${name}`,0xffffffff);
    requireValue(maximum>0,`Source provider limit ${name} must be positive.`);
  }
}

const credentialFields=new Set(['token','accesstoken','refreshtoken','password','secret','secretkey','authorization','cookie','setcookie','headers','credentials','credential','auth']);
/** Dependency closure is informational for a complete tree, never authority. */
function checkClosure(value,acquisition,depth=0){
  requireValue(depth<=16,'Source dependency closure is nested too deeply.');
  if(value===null||typeof value==='string'||typeof value==='boolean')return;
  if(typeof value==='number'){requireValue(Number.isFinite(value),'Source dependency closure must contain finite JSON values.');return;}
  if(Array.isArray(value)){requireValue(value.length<=2048,'Source dependency closure is too large.');for(const entry of value)checkClosure(entry,acquisition,depth+1);return;}
  requireValue(plain(value),'Source dependency closure must contain plain JSON.');
  for(const [name,entry] of Object.entries(value)){
    requireValue(!credentialFields.has(name.toLowerCase().replace(/[-_]/g,'')),'Credentials and authentication metadata are not accepted in a Source import.');
    if(['repositoryId','revision','treeOid','manifestDigest'].includes(name))identity(entry,acquisition[name],`Dependency closure ${name}`);
    checkClosure(entry,acquisition,depth+1);
  }
}

/** Explicit credential files are rejected, never silently removed from a tree. */
function rejectCredentialMaterial(file){
  const name=file.path.toLowerCase(),segments=name.split('/'),leaf=segments.at(-1);
  const environmentFile=/^\.env(?:\..*)?$/.test(leaf)&&!/^\.env\.(?:example|sample|template|defaults)$/.test(leaf);
  const credentialFile=['.git-credentials','.netrc','.pypirc','id_rsa','id_ed25519','id_ecdsa','id_dsa'].includes(leaf)||name.endsWith('/.aws/credentials')||name==='.aws/credentials'||name.endsWith('/gcloud/application_default_credentials.json');
  requireValue(!environmentFile&&!credentialFile,'Credential or private environment files cannot be included in a Source execution import.');
  requireValue(!/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/.test(file.content),'Private key material cannot be included in a Source execution import.');
  if(leaf==='.npmrc')requireValue(!/(?:^|\n)\s*(?:[^\n=]*:)?_auth(?:Token)?\s*=\s*(?!\$\{)[^\s#][^\n]*/i.test(file.content),'Registry credentials cannot be included in a Source execution import.');
}

async function rawCommitText(input,acquisition){
  if(typeof input==='string'){
    requireValue(encoder.encode(input).byteLength<=MAX_COMMIT_BYTES,'Raw Git commit exceeds 256 KiB.');
    return input;
  }
  keys(input,['repositoryId','oid','type','digest','size','bodyBase64'],'raw Git commit descriptor');
  identity(input.repositoryId,acquisition.repositoryId,'Git commit repository');
  identity(input.oid,acquisition.revision,'Git commit revision');
  requireValue(input.type==='commit','The imported Git object must be a commit.');
  requireValue(HASH.test(input.digest),'Git commit body needs its SHA-256 digest.');
  count(input.size,'Git commit byte size',MAX_COMMIT_BYTES);
  const encoded=input.bodyBase64;
  requireValue(typeof encoded==='string'&&encoded.length<=Math.ceil(MAX_COMMIT_BYTES/3)*4&&encoded.length%4===0&&/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded),'Git commit body must be canonical bounded base64.');
  let binary;try{binary=atob(encoded);}catch{throw new ScientificContractError('Git commit body is invalid base64.');}
  requireValue(btoa(binary)===encoded,'Git commit body must use canonical base64 padding.');
  const bytes=Uint8Array.from(binary,character=>character.charCodeAt(0));
  identity(bytes.length,input.size,'Git commit byte size');
  identity(await hashRepositoryBytes(bytes),input.digest,'Git commit body digest');
  identity(await repositoryGitOid('commit',bytes),acquisition.revision,'Git commit canonical identity');
  let text;try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{throw new ScientificContractError('Git commit body must be exact UTF-8 text.');}
  return text;
}

export async function importSourceAcquisition(input){
  keys(input,['schema','acquisition','rawCommit','files'],'Source acquisition import');
  requireValue(input.schema===undefined||input.schema===SOURCE_ACQUISITION_IMPORT_SCHEMA,'Unsupported Source acquisition import schema.');
  const acquisition=input.acquisition;
  keys(acquisition,['repositoryId','revision','treeOid','manifestDigest','paths','files','selectedCount','totalFiles','selectedBytes','totalBytes','completeSnapshot','missingPaths','historyComplete','mode','dependencyClosure','limits'],'Source acquisition');
  if(acquisition.limits!==undefined)checkProviderLimits(acquisition.limits);
  requireValue(typeof acquisition.repositoryId==='string'&&REPO_ID.test(acquisition.repositoryId),'Source acquisition needs a bounded repository ID.');
  requireValue(OID.test(acquisition.revision)&&OID.test(acquisition.treeOid),'Source acquisition needs full immutable commit and tree OIDs.');
  requireValue(HASH.test(acquisition.manifestDigest),'Source acquisition needs its provider manifest digest.');
  requireValue(acquisition.completeSnapshot===true&&acquisition.mode==='full-snapshot','A complete full-snapshot Source acquisition is required; sparse selections cannot execute.');
  requireValue(Array.isArray(acquisition.missingPaths)&&acquisition.missingPaths.length===0,'Source acquisition cannot have missing paths.');
  requireValue(typeof acquisition.historyComplete==='boolean','Source acquisition must state whether Git history is complete.');
  requireValue(Array.isArray(acquisition.files)&&acquisition.files.length>0&&acquisition.files.length<=REPOSITORY_LIMITS.maxFiles,'Source acquisition must list every file in the bounded snapshot.');
  requireValue(Array.isArray(input.files)&&input.files.length===acquisition.files.length,'Imported file count differs from the complete Source acquisition.');
  count(acquisition.selectedCount,'Selected file count',REPOSITORY_LIMITS.maxFiles);count(acquisition.totalFiles,'Total file count',REPOSITORY_LIMITS.maxFiles);
  identity(acquisition.selectedCount,acquisition.files.length,'Selected file count');identity(acquisition.totalFiles,acquisition.files.length,'Total file count');
  count(acquisition.selectedBytes,'Selected byte count',REPOSITORY_LIMITS.maxSourceBytes);count(acquisition.totalBytes,'Total byte count',REPOSITORY_LIMITS.maxSourceBytes);
  identity(acquisition.selectedBytes,acquisition.totalBytes,'Selected byte count');
  const manifest=new Map();let declaredBytes=0;
  for(const file of acquisition.files){
    keys(file,['path','mode','oid','digest','size'],'Source acquisition file');
    requireValue(typeof file.path==='string'&&!manifest.has(file.path),'Source acquisition file paths must be unique.');
    requireValue(['100644','100755'].includes(file.mode),'Source acquisition supports regular and executable files only; symlinks and submodules are rejected.');
    requireValue(OID.test(file.oid)&&HASH.test(file.digest),'Every Source file needs its exact blob OID and SHA-256 digest.');
    count(file.size,'Source file byte size',REPOSITORY_LIMITS.maxFileBytes);declaredBytes+=file.size;manifest.set(file.path,file);
  }
  identity(declaredBytes,acquisition.totalBytes,'Manifest byte count');
  requireValue(Array.isArray(acquisition.paths)&&acquisition.paths.length<=REPOSITORY_LIMITS.maxFiles,'Source acquisition paths must be a bounded array.');
  if(acquisition.paths.length){requireValue(new Set(acquisition.paths).size===acquisition.paths.length&&acquisition.paths.length===manifest.size&&acquisition.paths.every(name=>typeof name==='string'&&manifest.has(name)),'Explicit Source paths must enumerate the complete snapshot.');}
  if(acquisition.dependencyClosure!==undefined){checkClosure(acquisition.dependencyClosure,acquisition);requireValue(encoder.encode(canonicalJson(acquisition.dependencyClosure)).byteLength<=65536,'Source dependency closure exceeds 64 KiB.');}
  const seen=new Set(),files=[];
  for(const file of input.files){
    keys(file,['path','mode','content','repositoryId','revision'],'imported Source file');
    const expected=manifest.get(file.path);requireValue(expected&&!seen.has(file.path),'Imported source contains an extra, missing, or duplicated path.');seen.add(file.path);
    if(file.repositoryId!==undefined)identity(file.repositoryId,acquisition.repositoryId,'Imported file repository');
    if(file.revision!==undefined)identity(file.revision,acquisition.revision,'Imported file revision');
    identity(file.mode,expected.mode,`Imported file ${file.path} mode`);requireValue(typeof file.content==='string','Imported source content must be UTF-8 text.');rejectCredentialMaterial(file);
    files.push({path:file.path,mode:file.mode,content:file.content,blobOid:expected.oid,sha256:expected.digest,size:expected.size});
  }
  const tree=await repositoryTreeIdentity(files);
  identity(tree.treeOid,acquisition.treeOid,'Complete Source tree');identity(tree.totalBytes,acquisition.totalBytes,'Complete Source byte count');
  const rawCommit=await rawCommitText(input.rawCommit,acquisition);
  const snapshot=await createRepositorySnapshot({repositoryId:acquisition.repositoryId,revision:acquisition.revision,treeOid:acquisition.treeOid,manifestDigest:acquisition.manifestDigest,rawCommit,files:tree.files});
  await verifyRepositorySnapshot(snapshot,{requireCommit:true,expectedSource:acquisition});
  return snapshot;
}
