import assert from 'node:assert/strict';
import {mkdir,rm} from 'node:fs/promises';
import {build} from 'esbuild';
import React from 'react';
import {renderToString} from 'react-dom/server';
import {createBenchmarkCampaignDefinition,evaluateBenchmarkCandidate} from '../backend/scientific.js';
import {createCandidateArtifact} from '../src/scientific-contract.js';
import {createResearchCampaign} from '../src/research-engine.js';
const directory=new URL('../node_modules/.cache/autoresearch-check/',import.meta.url);
await mkdir(directory,{recursive:true});
const output=new URL('app.mjs',directory);
await build({entryPoints:{app:'src/App.jsx',production:'src/ProductionViews.jsx',links:'src/SystemLinks.jsx',editor:'src/GoalEditor.jsx'},bundle:true,platform:'node',format:'esm',packages:'external',loader:{'.css':'empty'},outdir:directory.pathname,outExtension:{'.js':'.mjs'},logLevel:'silent'});
const oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
globalThis.localStorage={getItem:()=>null};
globalThis.window={location:{hash:''}};
let checks=0;
const noop=()=>{};
function renderChecked(name,Component,props,expected=[]){
 const html=renderToString(React.createElement(Component,props));
 assert.ok(html.length>100,`${name}: empty rendering`);
 assert.ok(!/NaN|\bundefined\b|Invalid Date/.test(html),`${name}: missing or invalid value rendered`);
 for(const text of expected)assert.ok(html.includes(text),`${name}: missing ${text}`);
 checks++;console.log(`PASS render: ${name}`);return html;
}
try{
 const {default:App}=await import(output.href);
 for(const route of ['overview','campaigns','campaigns/context','campaigns/triage','live/context','statistics/context','statistics/triage','evaluations/ctx-024','reviews','datasets','connections']){
  window.location.hash='#'+route;
  const html=renderChecked(route,App,{});assert.ok(html.length>5000,route);
 }
 const {MeasuredEvidence,WorkspaceSettings,ScientificLibrary,RuntimeConnections,EvidenceHandoffs}=await import(new URL('production.mjs',directory).href);
 const {SystemLinksSummary,SystemLinksEditor,SystemConnectionStatus}=await import(new URL('links.mjs',directory).href);
 const {GoalEditor}=await import(new URL('editor.mjs',directory).href);
 const now=Date.UTC(2026,11,10,12);
 const definition=await createBenchmarkCampaignDefinition({name:'Measured UI benchmark'});
 const campaign=createResearchCampaign(definition,{id:'ui-benchmark',now});
 const systemLinks={schema:'autoresearch.system-links.v1',kanbanger:{workspaceId:'workspace-ui',projectId:'project-ui',name:'Retrieval research',key:'RSC',workspaceSlug:'research-ui'},source:{repositoryId:'repo-ui',repositoryName:'research-fixture',revision:'a'.repeat(40),treeOid:'b'.repeat(40),manifestDigest:`sha256:${'c'.repeat(64)}`},runway:{workspaceId:'delivery-ui',planId:'plan-ui',planRevision:`sha256:${'d'.repeat(64)}`,deploymentId:'deployment-ui',environment:'preview'}};
 const candidate=await createCandidateArtifact({...definition.baselineArtifact.configuration,topK:2},{parentDigest:definition.baselineArtifact.digest,trialId:'ui-benchmark-try-0001'});
 // These observations are executed against the actual pinned evaluator. Review
 // and delivery rows below are UI fixtures, not external execution claims.
 const evaluation=await evaluateBenchmarkCandidate({contract:definition.scientificContract,candidate});
 const holdout=await evaluateBenchmarkCandidate({contract:definition.scientificContract,candidate,split:'holdout',authorizeHoldout:true});
 const trial={...evaluation,id:'ui-benchmark-try-0001',campaign:campaign.id,seq:1,label:'Two-document retrieval',phase:'completed',status:'completed',percent:100,candidate,revision:candidate.digest,startedAt:now,finishedAt:now+1000,decision:'kept',islandId:'island-1',rationale:'Actual deterministic retrieval observations rendered in a UI fixture.',scientificEvidence:{digest:evaluation.digest,analysis:evaluation.analysis,observations:evaluation.observations,artifacts:evaluation.artifacts},holdout:'passed',holdoutEvidence:holdout,usageSettlement:{chargedUsd:evaluation.usage.billedProviderUsd,status:'reconciled'}};
 campaign.bestTrialId=trial.id;
 const review={id:'ui-review',trialId:trial.id,campaignId:campaign.id,decision:'approved',note:'UI approval fixture for the exact evaluated candidate.',candidateDigest:candidate.digest,contractDigest:definition.scientificContract.digest,evidenceDigest:evaluation.digest,at:now+2000};
 const workspace={available:true,status:'connected',pending:[],workspace:{id:'ui-workspace',name:'Measured research team',role:'owner',members:[{subject:'owner-fixture',role:'owner'},{subject:'viewer-fixture',role:'viewer'}]},command:async()=>{},select:async()=>{},refresh:async()=>{}};
 const data={campaigns:[campaign],trials:[trial],annotations:{},handoffs:[],datasets:[{id:'dataset-ui',name:'Validated retrieval corpus',revision:2,updatedAt:now,executable:true,manifest:definition.scientificContract.dataset}],drafts:[{id:'draft-ui',name:'Four-goal search draft',revision:3,definition}]};
 const measuredProps={campaign,trials:[trial],selectedId:trial.id,onSelect:noop,onHoldout:noop,onReview:noop,onToast:noop,reviews:{[trial.id]:review},workspace,data};
 const summary=renderChecked('measured results / summary',MeasuredEvidence,measuredProps,['Measured results','Measured evaluation','Goal comparison','Paired evidence','Primary','Secondary','Tertiary','Quaternary','95% exploratory interval','Cloudflare compute is unpriced']);
 assert.ok(!summary.includes('Synthetic measurements'));assert.ok(summary.includes(review.note));
 const caseHtml=renderChecked('measured results / actual cases',MeasuredEvidence,{...measuredProps,initialTab:'cases'},['Development cases',evaluation.caseScores[0].id]);
 for(const id of evaluation.caseScores[0].retrieved)assert.ok(caseHtml.includes(id));
 renderChecked('measured results / reproducibility',MeasuredEvidence,{...measuredProps,initialTab:'artifacts'},['Reproducibility',definition.scientificContract.digest,candidate.digest,evaluation.digest,'Not recorded']);
 renderChecked('measured results / trial history',MeasuredEvidence,{...measuredProps,initialTab:'history'},['Every attempt','completed','island-1']);
 renderChecked('measured results / no admitted trial',MeasuredEvidence,{...measuredProps,trials:[]},['Measured results','Run a trial']);
 const active={id:'ui-benchmark-try-0002',campaign:campaign.id,seq:2,label:'Pending actual evaluation',phase:'running',percent:35,metrics:{},eligible:false,holdout:'pending'};
 renderChecked('measured results / pending evaluation',MeasuredEvidence,{...measuredProps,trials:[active],selectedId:active.id,reviews:{}},['Measured evaluation','Measurements appear after the evaluator completes.','unsettled']);
 renderChecked('workspace settings / owner',WorkspaceSettings,{workspace,onToast:noop},['Measured research team','owner-fixture','viewer-fixture','Add member','Open a shared workspace']);
 const viewer={...workspace,workspace:{...workspace.workspace,role:'viewer'}};
 const settings=renderChecked('workspace settings / viewer',WorkspaceSettings,{workspace:viewer,onToast:noop},['Your role:','viewer','Save name']);
 assert.ok(!settings.includes('Add member'));assert.ok(!settings.includes('>Remove</button>'));assert.match(settings,/<input[^>]*disabled/);
 const libraryProps={workspace,data,onToast:noop,onDraft:noop};
 renderChecked('scientific library / executable input',ScientificLibrary,libraryProps,['Executable benchmark','Validated retrieval corpus','Use dataset','Validate and save']);
 renderChecked('scientific library / saved draft',ScientificLibrary,{...libraryProps,initialTab:'drafts'},['Saved drafts','Four-goal search draft','Open draft']);
 renderChecked('scientific library / installed scorers',ScientificLibrary,{...libraryProps,initialTab:'scorers'},['Installed deterministic scorers','task_quality','context_terms','comparison_count']);
 renderChecked('runtime connections / optional services pending',RuntimeConnections,{onToast:noop},['Research MCP','/mcp','External agent runner','Model proposer','Evidence handoffs']);
 const handoff={id:'handoff-ui',campaignId:campaign.id,trialId:trial.id,target:'source',status:'unknown',message:'Submission acknowledgement lost; reconcile the same intent.'};
 renderChecked('evidence handoff / approved exact candidate',EvidenceHandoffs,{workspace,trial,review,handoffs:[handoff],onToast:noop},['Deliver approved evidence','Request handoff','source','unknown',handoff.message,'Refresh status','do not merge changes']);
 assert.equal(renderToString(React.createElement(EvidenceHandoffs,{workspace,trial,review:{...review,decision:'rejected'},handoffs:[handoff],onToast:noop})), '');
 checks++;console.log('PASS render: evidence handoff / rejected candidate has no delivery controls');
 const linked=renderChecked('system links / canonical provider references',SystemLinksSummary,{campaign:{...campaign,systemLinks}},['KanBanger','Source','Runway','Retrieval research','repo-ui','deployment-ui','Unverified references','does not mean this candidate has been deployed']);
 assert.ok(linked.includes('https://tasks.gmac.io/'));assert.ok(linked.includes('https://source-scm-console.comfygait128.chatgpt.site/'));assert.ok(linked.includes('https://runway.comfygait128.chatgpt.site'));
 assert.ok(!linked.includes('Catalog connected'));
 const legacy=renderChecked('system links / legacy label stays distinct',SystemLinksSummary,{campaign:{...campaign,project:'Research before linkage',systemLinks:undefined}},['Existing label:','Research before linkage','Not linked']);
 assert.ok(!legacy.includes('Unverified references'));
 const invalidLinks={...systemLinks,source:{repositoryId:'repo-ui',revision:'main'}};
 renderChecked('system links / partial pin validation',SystemLinksEditor,{value:invalidLinks,onChange:noop,validate:true},['aria-invalid="true"','Pinned revision','References are unverified','Live catalogs are not connected'.toLowerCase()]);
 renderChecked('system links / URL still being typed',SystemLinksEditor,{value:{...systemLinks,source:{...systemLinks.source,url:'https://'}},onChange:noop,validate:true},['aria-invalid="true"','Source repository URL','credential-free HTTPS']);
 const editor=renderChecked('goal editor / linked draft',GoalEditor,{initialValues:{...definition,systemLinks},onSave:noop,onClose:noop,onSaveDraft:noop},['Project, code &amp; deployment','workspace-ui','project-ui','repo-ui',systemLinks.source.revision,'deployment-ui','Save draft']);
 assert.ok(!editor.includes('<option>ADLC / Bob</option>'));
 renderChecked('connections / reference-only catalogs',SystemConnectionStatus,{capabilities:Object.fromEntries(['kanbanger','source','runway'].map(provider=>[provider,{configured:false,catalogAvailable:false,status:'reference-only',reason:'Provider catalog access is not configured.'}]))},['KanBanger','Source','Runway','References only','Provider catalog access is not configured.']);
 renderChecked('runtime connections / delivery separate from catalogs',RuntimeConnections,{onToast:noop,initialState:{protocolVersion:'2026-07-28',tools:[],runtime:{capabilities:{systemLinks:{runway:{configured:false,catalogAvailable:false,status:'reference-only'}},delivery:{runway:{configured:true}}}}}},['References only','Runway · preview request','Configured']);
 const missingPins=renderChecked('evidence handoff / source pins required',EvidenceHandoffs,{workspace,campaign,trial,review,handoffs:[],onToast:noop},['Add these pins','Source repository','Git tree OID','Source manifest digest']);
 assert.match(missingPins,/<button[^>]*\sdisabled=""[^>]*>[\s\S]*?Request handoff/);
 const legacyHandoff=renderChecked('evidence handoff / Runway and legacy intents',EvidenceHandoffs,{workspace,campaign:{...campaign,systemLinks},trial,review,handoffs:[{...handoff,id:'handoff-legacy',target:'flightdeck'},{...handoff,id:'handoff-runway',target:'runway'}],onToast:noop},['value="runway"','Runway · preview request','Flightdeck (legacy)','Runway','unknown']);
 assert.ok(!legacyHandoff.includes('value="flightdeck"'));
 console.log(`UI rendering: ${checks} scenarios passed (11 legacy routes and ${checks-11} production-view states).`);
}finally{
 if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage;
 if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else delete globalThis.window;
 await rm(directory,{recursive:true,force:true});
}
