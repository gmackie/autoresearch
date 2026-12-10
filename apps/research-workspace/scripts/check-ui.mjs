import assert from 'node:assert/strict';
import {mkdir,rm} from 'node:fs/promises';
import {build} from 'esbuild';
import React from 'react';
import {renderToString} from 'react-dom/server';
import {createBenchmarkCampaignDefinition,evaluateBenchmarkCandidate} from '../backend/scientific.js';
import {createCandidateArtifact} from '../src/scientific-contract.js';
import {createResearchCampaign} from '../src/research-engine.js';
import {REPOSITORY_RECIPES,REPOSITORY_KINDS,createRepositoryRecipeDefinition} from '../src/repository-recipes.js';
import {SEARCH_METHODS,DEFAULT_SEARCH_POLICY} from '../src/search-policy.js';
const directory=new URL('../node_modules/.cache/autoresearch-check/',import.meta.url);
await mkdir(directory,{recursive:true});
const output=new URL('app.mjs',directory);
await build({entryPoints:{app:'src/App.jsx',production:'src/ProductionViews.jsx',links:'src/SystemLinks.jsx',editor:'src/GoalEditor.jsx',paradigms:'src/RepositoryPlan.jsx',live:'src/LiveWorkspace.jsx'},bundle:true,platform:'node',format:'esm',packages:'external',loader:{'.css':'empty'},outdir:directory.pathname,outExtension:{'.js':'.mjs'},logLevel:'silent'});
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
 const {RepositoryPlanEditor,RepositoryRecipeLibrary,SearchMethodEditor,SearchPolicySummary,SearchStepSummary}=await import(new URL('paradigms.mjs',directory).href);
 const {default:LiveWorkspace}=await import(new URL('live.mjs',directory).href);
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
 const plan=createRepositoryRecipeDefinition('frontend-performance');
 for(const recipe of REPOSITORY_RECIPES){
  const values=createRepositoryRecipeDefinition(recipe.id);
  const planHtml=renderChecked(`repository recipe / ${recipe.id}`,GoalEditor,{initialValues:values,onSave:noop,onClose:noop,onSaveDraft:noop},['Optimization recipe','Repository plan · evaluator required','Save plan','Download plan',recipe.label.replaceAll('&','&amp;')]);
  assert.ok(!planHtml.includes('>Create experiment</'));
  assert.ok(!planHtml.includes('value="benchmark"'));
 }
 const offlinePlan=renderChecked('repository plan / download while workspace disconnected',GoalEditor,{initialValues:plan,onSave:noop,onClose:noop},['Download plan','Save plan','Plan only · evaluator required']);
 assert.match(offlinePlan,/<button[^>]*disabled=""[^>]*>[\s\S]*?Save plan/);
 renderChecked('repository plan / explicit simulation',GoalEditor,{initialValues:{...plan,runner:{kind:'synthetic'}},onSave:noop,onClose:noop,onSaveDraft:noop},['Demo · simulated','Repository code is not executed.','Create experiment','Simulation · no repository execution']);
 const partialPlan={...plan,repository:{...plan.repository,commands:plan.repository.commands.map((command,index)=>index===0?{...command,argv:'["npm",'}:command),evaluation:{...plan.repository.evaluation,harnessDigest:'sha256:',repetitions:''}}};
 renderChecked('repository plan / partial draft is editable',GoalEditor,{initialValues:partialPlan,onSave:noop,onClose:noop,onSaveDraft:noop},['Download plan','Save plan','sha256:']);
 renderChecked('repository plan / malformed command explains validation',RepositoryPlanEditor,{value:partialPlan.repository,definition:partialPlan,onChange:noop,validate:true},['aria-invalid="true"','Commands must use an argv array','Compatible repository evaluator','Repository evaluator required']);
 for(const kind of REPOSITORY_KINDS)renderChecked(`repository recipe library / ${kind.id}`,RepositoryRecipeLibrary,{onSelect:noop,initialKind:kind.id},['Start with your repo','Use recipe',kind.label.replaceAll('&','&amp;'),'Repository execution requires a compatible evaluator']);
 for(const method of SEARCH_METHODS){
  const value={...DEFAULT_SEARCH_POLICY,method:method.id};
  const html=renderChecked(`search method / ${method.id}`,SearchMethodEditor,{value,onChange:noop},[method.label.replaceAll('&','&amp;'),'Search seed']);
  for(const [id,label] of [['best-of-n','Candidates per comparison'],['beam','Beam width'],['random-restart','Non-improving trials before restart']])assert.equal(html.includes(`aria-label="${label}"`),method.id===id,`${method.id} only shows relevant controls`);
 }
 renderChecked('search policy / partial seed stays editable',SearchMethodEditor,{value:{...DEFAULT_SEARCH_POLICY,seed:''},onChange:noop,validate:true},['Search seed must be a whole number']);
 const searchEditor=renderChecked('goal editor / search and concurrency separate',GoalEditor,{initialValues:{...definition,search:{...DEFAULT_SEARCH_POLICY,method:'best-of-n'}},initialSection:'swarm',onSave:noop,onClose:noop},['Search method','Candidates per comparison','Agent coordination','Number of agents','Maximum concurrent trials']);
 assert.ok(!searchEditor.includes('Evolutionary search'));
 renderChecked('search policy / ordered goal ranking remains independent',SearchPolicySummary,{campaign:{...campaign,selectionStrategy:'lexicographic',search:{...DEFAULT_SEARCH_POLICY,method:'beam'}}},['Beam search','3 retained parents']);
 const cohortTrial={...trial,selectionPending:true,search:{method:'best-of-n',parentTrialId:'baseline',cohortId:'group-ui',cohortIndex:1,cohortSize:4}};
 function assertButtonDisabled(html,label){const button=[...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].find(match=>match[2].replace(/<[^>]*>/g,'').trim()===label);assert.ok(button,`Missing button: ${label}`);assert.match(button[1],/\sdisabled=""/,`${label} must be disabled until cohort selection completes`);}
 const pendingActions=renderChecked('cohort selection / holdout and review blocked',MeasuredEvidence,{...measuredProps,campaign:{...campaign,execution:{...campaign.execution,enabled:false}},trials:[{...cohortTrial,eligible:true,holdout:'pending'}],selectedId:cohortTrial.id,reviews:{}},['Complete the comparison group, or stop the search','Finalize holdout','Request review']);
 assertButtonDisabled(pendingActions,'Finalize holdout');assertButtonDisabled(pendingActions,'Request review');
 const pendingDelivery=renderChecked('cohort selection / handoff blocked despite approval',EvidenceHandoffs,{workspace,campaign:{...campaign,systemLinks},trial:cohortTrial,review,handoffs:[],onToast:noop},['Delivery is unavailable until selection completes.','Request handoff']);
 assertButtonDisabled(pendingDelivery,'Request handoff');
 renderChecked('cohort selection / partial resolution explained',SearchStepSummary,{trial:{...cohortTrial,selectionPending:false,searchResolution:{truncated:true,admitted:2,requested:4}}},['Partial comparison:','planned candidates were admitted. Selection used eligible completed results.']);

 renderChecked('search step / cohort waits before selection',SearchStepSummary,{trial:cohortTrial},['Best of N','Pinned baseline','2','4','Waiting for the remaining candidates']);
 renderChecked('search step / beam ancestry',SearchStepSummary,{trial:{...trial,search:{method:'beam',parentTrialId:trial.id,beamParentRank:1,beamParents:['baseline',trial.id]}}},['Beam search','Admitted parent',trial.id,'Beam parent']);
 renderChecked('search step / seeded trajectory',SearchStepSummary,{trial:{...trial,search:{method:'random-restart',parentTrialId:'baseline',trajectoryId:'trajectory-ui',trajectoryStep:0,restarted:true}}},['Random restart','Seeded restart']);
 const pendingMonitor=renderChecked('live monitor / cohort is not an incumbent',LiveWorkspace,{campaign:{...campaign,search:{...DEFAULT_SEARCH_POLICY,method:'best-of-n'}},trials:[cohortTrial],agents:[],events:[],live:{},onAction:noop,onTrial:noop,onConfigure:noop,onToast:noop},['Awaiting group','Best of N','Waiting for the remaining candidates']);
 assert.ok(!pendingMonitor.includes('Evolutionary search'));
 renderChecked('connections / repository execution reported separately',RuntimeConnections,{onToast:noop,initialState:{protocolVersion:'2026-07-28',tools:[],runtime:{capabilities:{repositoryPlans:{supportsPlans:true,supportsExecution:false,configured:false}}}}},['Repository evaluator','Required · not installed','repository code requires a separate adapter']);
 console.log(`UI rendering: ${checks} scenarios passed (11 legacy routes and ${checks-11} production-view states).`);
}finally{
 if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage;
 if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else delete globalThis.window;
 await rm(directory,{recursive:true,force:true});
}
