import assert from 'node:assert/strict';
import {importSourceAcquisition,SOURCE_ACQUISITION_IMPORT_SCHEMA} from '../src/source-acquisition.js';
import {repositoryTreeIdentity,repositoryGitOid,hashRepositoryBytes,verifyRepositorySnapshot} from '../src/repository-contract.js';

const clone=value=>structuredClone(value);
let checks=0;
async function checked(name,fn){await fn();checks++;console.log(`PASS Source acquisition: ${name}`);}
const files=[{path:'src/module.js',mode:'100644',content:'export function solve(value) { return value * 2; }\n'},{path:'research/fixture.json',mode:'100644',content:'{"cases":[1,2,3]}\n'},{path:'scripts/check.sh',mode:'100755',content:'#!/bin/sh\nprintf checked\n'}];
const tree=await repositoryTreeIdentity(files);
const rawCommit=`tree ${tree.treeOid}\nauthor Research Fixture <research@example.test> 1800000000 +0000\ncommitter Research Fixture <research@example.test> 1800000000 +0000\n\nImmutable fixture \u2713\n`;
const revision=await repositoryGitOid('commit',rawCommit),externalManifest=`sha256:${'f'.repeat(64)}`;
const acquisition={repositoryId:'repo-source-fixture',revision,treeOid:tree.treeOid,manifestDigest:externalManifest,paths:[],files:tree.files.map(file=>({path:file.path,mode:file.mode,oid:file.blobOid,digest:file.sha256,size:file.size})),selectedCount:tree.files.length,totalFiles:tree.files.length,selectedBytes:tree.totalBytes,totalBytes:tree.totalBytes,completeSnapshot:true,missingPaths:[],historyComplete:true,mode:'full-snapshot',dependencyClosure:{selectedPaths:tree.files.map(file=>file.path)}};
const input={schema:SOURCE_ACQUISITION_IMPORT_SCHEMA,acquisition,rawCommit,files};
const commitDescriptor={repositoryId:acquisition.repositoryId,oid:revision,type:'commit',digest:await hashRepositoryBytes(rawCommit),size:new TextEncoder().encode(rawCommit).length,bodyBase64:Buffer.from(rawCommit).toString('base64')};
const nativeLimits={maxFiles:512,maxSnapshotBytes:4194304,maxFileBytes:262144,maxObjectBytes:1048576,maxPathBytes:1024,maxPathDepth:64,maxTreeObjects:512,maxManifestBytes:1048576,maxMetadataBytes:1048576,maxListMetadataBytes:2097152,maxOperationMetadataBytes:4194304,maxOperationObjectBytes:8388608,maxOperationObjects:2048,maxPreparedCommits:16,maxHistoryWalk:128,maxMetadataQueries:900};
await checked('complete acquisition verifies Git and file bytes while preserving distinct external manifest pin',async()=>{
  const snapshot=await importSourceAcquisition(input);
  assert.equal(snapshot.commitVerified,true);assert.equal(snapshot.revision,revision);assert.equal(snapshot.treeOid,tree.treeOid);
  assert.equal(snapshot.manifestDigest,externalManifest);assert.equal(snapshot.manifestKind,'provider-reference');assert.equal(snapshot.contentManifestDigest,tree.contentManifestDigest);
  assert.notEqual(snapshot.contentManifestDigest,externalManifest);assert.equal(snapshot.providerManifest,null);assert.equal(snapshot.providerAccess,undefined);assert.equal(snapshot.authorized,undefined);
  assert.ok(Object.isFrozen(snapshot));await verifyRepositorySnapshot(snapshot,{requireCommit:true});
});
await checked('native Source commit-object descriptor preserves exact UTF-8 body',async()=>{
  const snapshot=await importSourceAcquisition({...input,rawCommit:commitDescriptor});assert.equal(snapshot.rawCommit,rawCommit);assert.equal(snapshot.revision,revision);
});
await checked('native acquisition limits remain informational and do not alter verified identity',async()=>{
  const snapshot=await importSourceAcquisition({...input,rawCommit:commitDescriptor,acquisition:{...acquisition,limits:nativeLimits,dependencyClosure:'Caller-selected paths only; no language dependency inference.'}});
  assert.equal(snapshot.digest,(await importSourceAcquisition(input)).digest);assert.equal(snapshot.limits,undefined);
  await assert.rejects(importSourceAcquisition({...input,acquisition:{...acquisition,limits:nativeLimits,selectedBytes:2097153,totalBytes:2097153}}),/bounded/);
});
await checked('provider limits reject credential metadata and invalid or unbounded descriptors',async()=>{
  for(const limits of [[],null,{authorization:'do-not-log'},{maxFiles:0},{maxFiles:-1},{maxFiles:'512'},{maxFiles:0x100000000},{maxFiles:Infinity},{maxFiles:{value:512}}])await assert.rejects(importSourceAcquisition({...input,acquisition:{...acquisition,limits}}));
});
await checked('file order and explicit complete path list do not alter canonical identity',async()=>{
  const ordered=await importSourceAcquisition({...input,files:[...files].reverse(),acquisition:{...acquisition,paths:files.map(file=>file.path)}});
  assert.equal(ordered.digest,(await importSourceAcquisition(input)).digest);
});
await checked('incomplete parent history does not pretend the complete snapshot is sparse',async()=>{
  const result=await importSourceAcquisition({...input,acquisition:{...acquisition,historyComplete:false}});assert.equal(result.treeOid,tree.treeOid);
});
await checked('sparse, missing and partial snapshot acquisitions are rejected',async()=>{
  for(const patch of [{completeSnapshot:false},{mode:'sparse'},{missingPaths:['missing.js']},{paths:['src/module.js']},{selectedCount:2},{totalFiles:2}])await assert.rejects(importSourceAcquisition({...input,acquisition:{...acquisition,...patch}}));
});
await checked('missing, extra, duplicate and substituted files are rejected',async()=>{
  for(const changed of [files.slice(1),[...files,{path:'extra.js',mode:'100644',content:''}],[files[0],files[0],files[2]],files.map((file,index)=>index?file:{...file,content:file.content+'// changed'})])await assert.rejects(importSourceAcquisition({...input,files:changed}));
});
await checked('declared counts and every file byte identity must agree',async()=>{
  for(const key of ['selectedBytes','totalBytes'])await assert.rejects(importSourceAcquisition({...input,acquisition:{...acquisition,[key]:acquisition[key]+1}}));
  for(const [key,value] of [['size',acquisition.files[0].size+1],['oid','b'.repeat(40)],['digest',`sha256:${'a'.repeat(64)}`]]){
    const changed=clone(input);changed.acquisition.files[0][key]=value;await assert.rejects(importSourceAcquisition(changed));
  }
});
await checked('changed branches and cross-repository descriptors cannot substitute a snapshot',async()=>{
  await assert.rejects(importSourceAcquisition({...input,acquisition:{...acquisition,revision:'main'}}),/immutable/);
  await assert.rejects(importSourceAcquisition({...input,acquisition:{...acquisition,revision:'a'.repeat(40)}}),/commit OID/);
  await assert.rejects(importSourceAcquisition({...input,files:files.map((file,index)=>index?file:{...file,repositoryId:'another-repo'})}),/repository/);
  await assert.rejects(importSourceAcquisition({...input,files:files.map((file,index)=>index?file:{...file,revision:'b'.repeat(40)})}),/revision/);
  await assert.rejects(importSourceAcquisition({...input,acquisition:{...acquisition,dependencyClosure:{repositoryId:'another-repo'}}}),/repositoryId/);
});
await checked('raw commit object repository, type, OID, digest, length and encoding are verified',async()=>{
  for(const patch of [{repositoryId:'another-repo'},{type:'blob'},{oid:'a'.repeat(40)},{digest:`sha256:${'b'.repeat(64)}`},{size:commitDescriptor.size+1},{bodyBase64:commitDescriptor.bodyBase64+'\n'},{bodyBase64:'A==='}])await assert.rejects(importSourceAcquisition({...input,rawCommit:{...commitDescriptor,...patch}}));
});
await checked('raw commit must name the exact materialized tree',async()=>{
  const changed=rawCommit.replace(tree.treeOid,'c'.repeat(40));const changedRevision=await repositoryGitOid('commit',changed);
  await assert.rejects(importSourceAcquisition({...input,acquisition:{...acquisition,revision:changedRevision},rawCommit:changed}),/exact verified source tree/);
});
await checked('invalid UTF-8 commit body cannot be repaired while importing',async()=>{
  const bytes=new Uint8Array([0xff,0xfe,0x61]);const oid=await repositoryGitOid('commit',bytes);
  const descriptor={...commitDescriptor,oid,digest:await hashRepositoryBytes(bytes),size:bytes.length,bodyBase64:Buffer.from(bytes).toString('base64')};
  await assert.rejects(importSourceAcquisition({...input,acquisition:{...acquisition,revision:oid},rawCommit:descriptor}),/exact UTF-8/);
});
await checked('symlink, submodule and changed file-mode identities fail',async()=>{
  for(const mode of ['120000','160000','100755']){
    const changed=clone(input);changed.acquisition.files[0].mode=mode;await assert.rejects(importSourceAcquisition(changed));
  }
});
await checked('unknown credential fields never enter imported execution metadata',async()=>{
  await assert.rejects(importSourceAcquisition({...input,token:'do-not-log'}),/Unsupported/);
  await assert.rejects(importSourceAcquisition({...input,rawCommit:{...commitDescriptor,authorization:'do-not-log'}}),/Unsupported/);
  await assert.rejects(importSourceAcquisition({...input,acquisition:{...acquisition,dependencyClosure:{transport:{access_token:'do-not-log'}}}}),/Credentials/);
});
await checked('private environment and key material are rejected as a complete import, not filtered',async()=>{
  for(const file of [{path:'.env',mode:'100644',content:'PASSWORD=private\n'},{path:'.npmrc',mode:'100644',content:'//registry.example.test/:_authToken=private-fixture-token\n'},{path:'key.txt',mode:'100644',content:'-----BEGIN PRIVATE KEY-----\nprivate\n-----END PRIVATE KEY-----\n'}]){
    const values=[...files,file],identity=await repositoryTreeIdentity(values),commit=rawCommit.replace(tree.treeOid,identity.treeOid);
    const plan={...acquisition,treeOid:identity.treeOid,revision:await repositoryGitOid('commit',commit),files:identity.files.map(row=>({path:row.path,mode:row.mode,oid:row.blobOid,digest:row.sha256,size:row.size})),selectedCount:values.length,totalFiles:values.length,selectedBytes:identity.totalBytes,totalBytes:identity.totalBytes};
    await assert.rejects(importSourceAcquisition({acquisition:plan,rawCommit:commit,files:values}),/Credential|Private key|Registry credentials/);
  }
});
await checked('credential-free templates and runtime variable placeholders remain usable',async()=>{
  const values=[...files,{path:'.env.example',mode:'100644',content:'PUBLIC_ORIGIN=https://example.test\n'},{path:'.npmrc',mode:'100644',content:'//registry.example.test/:_authToken=${NPM_TOKEN}\n'}];
  const identity=await repositoryTreeIdentity(values),commit=rawCommit.replace(tree.treeOid,identity.treeOid);
  const plan={...acquisition,treeOid:identity.treeOid,revision:await repositoryGitOid('commit',commit),files:identity.files.map(row=>({path:row.path,mode:row.mode,oid:row.blobOid,digest:row.sha256,size:row.size})),selectedCount:values.length,totalFiles:values.length,selectedBytes:identity.totalBytes,totalBytes:identity.totalBytes};
  const imported=await importSourceAcquisition({acquisition:plan,rawCommit:commit,files:values});assert.equal(imported.files.length,values.length);
});
console.log(`Source acquisition: ${checks} scenarios passed.`);
