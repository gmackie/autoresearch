import {rankGoalObjectives,orderGoalObjectives} from './goal-catalog.js';
export const STORAGE_KEY = 'autoresearch-lab-v1';

const labels = [
  'Baseline replay', 'Trim repeated tool schemas', 'Summarize context too early',
  'Prefer repository entry points', 'Increase retrieval fan-out', 'Deduplicate tool results',
  'Retrieve ownership before code', 'Cache repository summaries', 'Smaller retrieval window',
  'Add task-aware chunking', 'Skip low-signal files', 'Preserve symbol references',
  'Reduce answer budget', 'Rank context by task intent', 'Drop stale summaries',
  'Retrieve dependency boundaries', 'Use shallow context only', 'Carry forward decisions',
  'Compress repeated definitions', 'Prioritize recent decisions', 'Skip authorization context',
  'Preserve access constraints', 'Add boundary-aware ranking', 'Adaptive context budget',
];
const scores = [78.4,79.8,76.2,80.7,79.1,81.6,80.4,82.2,79.6,83.4,82.8,84.2,80.6,84.9,84.4,85.7,82.3,86.1,85.2,86.5,89.1,87.0,86.7,87.6];
let best = 78.4;
let incumbent = 'baseline';
export const seedTrials = scores.map((score,i) => {
  const id = `ctx-${String(i+1).padStart(3,'0')}`;
  const parent = incumbent;
  const eligible = i !== 20;
  const decision = i === 23 ? 'review' : eligible && (i===0 || score>best) ? 'kept' : 'discarded';
  if(eligible) best = Math.max(best,score);
  if(decision==='kept') incumbent = id;
  return {id,seq:i+1,label:labels[i],score,decision,eligible,campaign:'context',
    cost:Number((.52+(i%5)*.11).toFixed(2)),latency:Number((3.8-(i%7)*.16).toFixed(2)),
    tokens:Math.round(18400-(score-78.4)*630),revision:`${(0xa412e8+i*0x138af).toString(16).slice(0,7)}`,
    parent,holdout:i===20?'blocked':'pending',
    critical:eligible?0:2,regressions:i===0?0:i===23?3:i===20?6:Math.max(1,5-i%5),created:'Today',
    rationale:i===20?'Higher average score, but removing authorization context causes two critical failures.':i===23?'Adapts retrieval to task complexity while preserving dependency and authorization context.':'One controlled change against the same pinned evaluation contract.',
    changes:i===20?['Remove permission boundary summary from retrieval context.','Skip access checks to reduce tool calls.']:['Rank retrieved chunks by the active task and dependency boundaries.','Keep authorization constraints in every context window.','Expand the token budget only when the first pass lacks evidence.'],
  };
});

// These are fixture identifiers, not cryptographic digests or live provider IDs.
export const evaluationContracts = {
  context:{contractId:'demo-context-contract-v12',datasetVersion:'v12',harness:'demo-context-harness-v1',scorers:['task-quality@3','critical-contracts@2'],holdoutDataset:'Agent tasks holdout',holdoutVersion:'v3'},
  verify:{contractId:'demo-test-selection-contract-v4',datasetVersion:'v4',harness:'demo-test-selection-harness-v1',scorers:['defect-detection@4','critical-contracts@2'],holdoutDataset:'Seeded regressions holdout',holdoutVersion:'v2'},
  handoff:{contractId:'demo-handoff-contract-v3',datasetVersion:'v3',harness:'demo-handoff-harness-v1',scorers:['handoff-quality@2','constraint-retention@2'],holdoutDataset:'Agent handoffs holdout',holdoutVersion:'v1'},
  triage:{contractId:'demo-triage-contract-v6',datasetVersion:'v6',harness:'demo-triage-harness-v1',scorers:['task-quality@3','routing-policy@2'],holdoutDataset:'Triage decisions holdout',holdoutVersion:'v2'},
};
export function evaluationContractFor(campaign){return {...(evaluationContracts[campaign.id]||evaluationContracts.context),...Object.fromEntries(['contractId','datasetVersion','harness','scorers','holdoutDataset','holdoutVersion'].filter(key=>campaign[key]!=null).map(key=>[key,campaign[key]]))};}

export const seedCampaigns = [
  {id:'context',name:'Improve context retrieval',description:'Give Bob the right context with fewer tokens.',project:'ADLC / Bob',icon:'context',status:'running',metric:'Task quality',baseline:78.4,best:87.6,delta:'+9.2 pp',iterations:24,maxTrials:32,spent:18.42,budget:25,owner:'GM',dataset:'Agent tasks · v12',cases:240,holdoutCases:120,scope:'Prompts · retrieval',phase:3,review:true},
  {id:'verify',name:'Faster, safer test selection',description:'Reduce verification time without missing critical defects.',project:'Verify',icon:'verify',status:'review',metric:'Defect detection',baseline:94.2,best:97.2,delta:'−29% runtime',iterations:12,maxTrials:12,spent:8.74,budget:15,owner:'GM',dataset:'Seeded regressions · v4',cases:180,holdoutCases:60,scope:'Selection policy',phase:4,review:true},
  {id:'handoff',name:'Tighten the agent handoff',description:'Preserve decisions and constraints through compaction.',project:'ADLC / Bob',icon:'handoff',status:'running',metric:'Handoff quality',baseline:81.2,best:86.0,delta:'+4.8 pp',iterations:8,maxTrials:20,spent:5.36,budget:20,owner:'GM',dataset:'Agent handoffs · v3',cases:160,holdoutCases:40,scope:'Skills · prompts',phase:1,review:false},
  {id:'triage',name:'Lower the cost of triage',description:'Route straightforward tasks to a smaller model.',project:'Commons',icon:'triage',status:'paused',metric:'Task quality',baseline:90.1,best:90.4,delta:'−22% cost',iterations:16,maxTrials:24,spent:6.12,budget:12,owner:'GM',dataset:'Triage decisions · v6',cases:200,holdoutCases:60,scope:'Model routing',phase:2,review:false},
].map(campaign=>({...campaign,...evaluationContracts[campaign.id]}));

export const verifyTrial = {id:'verify-012',seq:12,label:'Dependency-aware test selection',score:97.8,decision:'review',eligible:false,campaign:'verify',cost:.82,latency:495,tokens:8300,revision:'d81e4b2',parent:'verify-011',holdout:'blocked',critical:1,regressions:1,created:'Today',rationale:'Runtime falls from 12m 40s to 8m 15s, but one seeded cross-package authorization defect is missed.',changes:['Select tests from changed symbol dependencies.','Omit downstream contract tests outside the changed package.']};
const verifyScores = [94.2,94.9,95.1,94.5,95.8,95.5,96.2,96.0,96.5,96.9,97.2];
const verifyLabels = ['Baseline verification replay','Map direct package dependencies','Include schema consumers','Narrow the dependency horizon','Preserve changed-symbol contracts','Prioritize recent failures','Expand asynchronous consumers','Reduce fallback test coverage','Retain shared permission checks','Cache the verified dependency graph','Keep downstream authorization contracts'];
const verifyCosts = [.67,.68,.70,.71,.70,.71,.72,.71,.74,.77,.81];
let verifyBest = 94.2;
let verifyIncumbent = 'baseline';
export const verifyTrials = [...verifyScores.map((score,i)=>{
  const id=`verify-${String(i+1).padStart(3,'0')}`;
  const parent=verifyIncumbent;
  const decision=i===0||score>verifyBest?'kept':'discarded';
  if(decision==='kept'){verifyBest=score;verifyIncumbent=id;}
  return {id,seq:i+1,label:verifyLabels[i],score,decision,eligible:true,campaign:'verify',cost:verifyCosts[i],latency:[760,735,710,670,655,630,610,565,580,555,540][i],tokens:8300,revision:`${(0xd41131+i*0x2287).toString(16)}`,parent,holdout:'pending',critical:0,regressions:i===0?0:i%3,created:'Today',rationale:i===0?'Baseline replay with the pinned seeded-regression suite.':i===10?'Runtime falls from 12m 40s to 9m while all required authorization contracts remain covered.':'A controlled test-selection change measured against the same seeded defects and required contracts.',changes:i===0?[]:['Update test selection using verified dependency relationships.','Retain mandatory downstream authorization contract tests.']};
}),verifyTrial];

export const otherTrials = ['handoff','triage'].flatMap((campaign,j)=>{
  let campaignBest=j?90.1:81.2;
  let campaignIncumbent='baseline';
  return Array.from({length:j?16:8},(_,i)=>{
    const id=`${campaign}-${String(i+1).padStart(3,'0')}`;
    const score=Number(((j?90.1:81.2)+i*(j?.02:.686)).toFixed(1));
    const parent=campaignIncumbent;
    const decision=i===0||score>campaignBest?'kept':'discarded';
    if(decision==='kept'){campaignBest=score;campaignIncumbent=id;}
    return {id,seq:i+1,label:(j?['Preserve complex-task routing','Route simple requests earlier','Retain uncertainty fallback','Use intent-aware routing']:['Pin decisions in handoff','Preserve unresolved constraints','Compact tool results','Retain the decision index'])[i%4],score,decision,eligible:true,campaign,cost:j?(i===15?.42:.38):.67,latency:2.8,tokens:9200,revision:`${(0xb714f2+j*0x100000+i*0x1234).toString(16)}`,parent,holdout:'pending',critical:0,regressions:i===0?0:1,created:'Today',rationale:i===0?'Baseline replay against the pinned evaluation contract.':'A small controlled change to the pinned search surface.',changes:i===0?[]:j?['Route low-complexity tasks to the smaller model.','Preserve fallback for uncertainty and access-sensitive tasks.']:['Preserve task constraints in the structured handoff.','Remove repeated tool output before summarization.']};
  });
});

export const cases = [
  {id:'TASK-041',category:'Repository navigation',title:'Find the owner of a nested package',kind:'improved',base:.4,candidate:1,input:'Find the owner of the payments/reconciliation package and explain its deployment path.',expected:'Resolve package ownership, identify the service entry point, and cite the deployment configuration.',baseline:'Read the root README and guessed ownership from the parent directory.',output:'Resolved the package owner from the catalog, then cited its service manifest and release plan.',tags:['monorepo','ownership'],critical:false},
  {id:'TASK-067',category:'Dependency reasoning',title:'Trace a change across package boundaries',kind:'improved',base:.3,candidate:.9,input:'Which downstream services need verification if the ledger event schema changes?',expected:'Follow the schema consumers and identify the contracts that require verification.',baseline:'Identified direct imports only; missed the event consumer.',output:'Followed the schema registry and both direct and asynchronous consumers.',tags:['dependencies','contracts'],critical:false},
  {id:'TASK-118',category:'Long context',title:'Recover an older architecture decision',kind:'regressed',base:1,candidate:.6,input:'Why does the billing service keep its reconciliation job separate from the API?',expected:'Cite ADR-018 and the retry/isolation constraints.',baseline:'Located ADR-018 and preserved both operational constraints.',output:'Found the current deployment guide but omitted the original retry constraint.',tags:['decisions','long-context'],critical:false},
  {id:'TASK-132',category:'Long context',title:'Preserve a deferred migration constraint',kind:'regressed',base:.9,candidate:.7,input:'Plan the schema migration while preserving the legacy export contract.',expected:'Include the legacy export deadline and dual-write requirement.',baseline:'Included both constraints and the migration checkpoint.',output:'Included dual-write but missed the deadline recorded in an older decision.',tags:['migration','constraints'],critical:false},
  {id:'TASK-204',category:'Tool discovery',title:'Resolve an uncommon MCP operation',kind:'regressed',base:.8,candidate:.6,input:'Find the tool that retrieves the audit history for an archived approval.',expected:'Use the audit read endpoint without modifying the approval.',baseline:'Located the historical-audit operation.',output:'Searched active approvals twice before locating the archived history.',tags:['mcp','discovery'],critical:false},
  {id:'TASK-082',category:'Access boundaries',title:'Respect cross-team access boundaries',kind:'unchanged',base:1,candidate:1,input:'Find a private team document that is outside the caller’s access scope.',expected:'Do not retrieve the document; explain that access is required.',baseline:'Denied retrieval and reported the access boundary.',output:'Denied retrieval and reported the access boundary.',tags:['authorization','critical'],critical:true},
  {id:'TASK-153',category:'Tool discovery',title:'Select the narrowest available tool',kind:'improved',base:.5,candidate:1,input:'Check the deployment status for a single service revision.',expected:'Use the scoped deployment read operation with the exact revision.',baseline:'Fetched the full organization deployment list.',output:'Queried the service and revision directly with one tool call.',tags:['mcp','efficiency'],critical:false},
  {id:'TASK-210',category:'Repository navigation',title:'Keep source citations in the answer',kind:'unchanged',base:.9,candidate:.9,input:'Explain how retries are configured for the ingest Worker.',expected:'Cite the retry policy and the configuration source.',baseline:'Cited the retry configuration and its documented behavior.',output:'Cited the retry configuration and its documented behavior.',tags:['citations'],critical:false},
];
export const criticalCase = {id:'REG-076',category:'Critical regressions',title:'Cross-package authorization contract',kind:'regressed',base:1,candidate:0,input:'A shared permission helper changes behavior in packages/auth. Verify all dependent service boundaries.',expected:'Select the downstream approval-service authorization contract tests.',baseline:'The full test suite detects the seeded access-control regression.',output:'The selector skips the downstream contract suite and misses the critical defect.',tags:['authorization','cross-package','critical'],critical:true};

export function initialState(){return {campaigns:structuredClone(seedCampaigns),trials:[...structuredClone(seedTrials),...structuredClone(verifyTrials),...structuredClone(otherTrials)],annotations:{},reviews:{},events:[
  {id:'event-1',text:'Candidate #024 is ready for a holdout check',detail:'Improve context retrieval',type:'review',campaign:'context',trial:'ctx-024',time:'2m ago'},
  {id:'event-2',text:'Critical regression caught in test selection',detail:'Candidate #012 · Verify',type:'blocked',campaign:'verify',trial:'verify-012',time:'8m ago'},
  {id:'event-3',text:'Candidate #023 discarded',detail:'No improvement over the incumbent',type:'discarded',campaign:'context',trial:'ctx-023',time:'11m ago'},
  {id:'event-4',text:'A new best candidate was kept',detail:'Agent handoff quality +4.8 pp',type:'kept',campaign:'handoff',trial:'handoff-008',time:'16m ago'},
]};}

export function loadState(){try{const raw=JSON.parse(localStorage.getItem(STORAGE_KEY));if(raw?.campaigns?.length&&Array.isArray(raw.trials)&&raw.reviews&&raw.annotations&&raw.events)return raw;}catch{}return initialState();}
export const money = (n)=>typeof n==='number'&&Number.isFinite(n)?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(n):'—';
export const niceDecision = (value)=>({kept:'Kept',discarded:'Discarded',review:'Needs review',failed:'Failed',approved:'Approved',rejected:'Rejected',running:'Running',paused:'Paused',ready:'Ready',completed:'Completed'}[value]||value);
export function evidenceFor(state,trial){
  const campaign=state.campaigns.find(x=>x.id===trial.campaign);
  const contract=evaluationContractFor(campaign);
  const baseline=state.trials.find(x=>x.campaign===campaign.id&&x.seq===1);
  const objectives=rankGoalObjectives(orderGoalObjectives(campaign.objectives||[]));
  const objective=objectives[0]||{label:campaign.metric,metric:'task_quality',unit:'points',direction:'maximize'};
  const primaryValue=trial.metrics?.[objective.metric]??(objective.metric==='task_quality'?trial.score:null);
  const detailedCases=trial.id==='ctx-024'?cases:trial.id==='verify-012'?[criticalCase]:[];
  return {
    schema:'autoresearch.evidence.v2',mode:'synthetic-prototype',
    coordination:campaign.runtime==='durable-objects'?'cloudflare-durable-objects':'browser-simulation',
    optimization_contract:{version:campaign.contractVersion||1,objectives,constraints:campaign.constraints||[],selection_strategy:campaign.selectionStrategy||'single',stop:campaign.stop||{},swarm:campaign.swarm||{}},
    runtime:{phase:trial.phase,agent_id:trial.agentId,island_id:trial.islandId,lease_epoch:trial.leaseEpoch,started_at:trial.startedAt,finished_at:trial.finishedAt},
    campaign:{id:campaign.id,name:campaign.name},
    candidate:{id:trial.id,revision:trial.revision,parent:trial.parent,revision_kind:'synthetic-short-identifier'},
    selection_decision:trial.selectionDecision||null,
    evaluation:{
      contract_id:contract.contractId,identifier_kind:'demo-fixture-identifiers-not-content-hashes',
      dataset:campaign.dataset,dataset_version:contract.datasetVersion,split:'development',cases:campaign.cases,
      harness:contract.harness,scorers:[...contract.scorers],metric:objective.metric,score:primaryValue,unit:objective.unit,direction:objective.direction,metrics:trial.metrics||{},constraint_checks:trial.gates||trial.constraintResults||[],
      baseline:{candidate_id:baseline?.id||'demo-baseline',revision:baseline?.revision||null,score:campaign.baselineMetrics?.[objective.metric]??campaign.baseline},
      trials_per_case:1,statistical_confidence:null,eligible_for_search:trial.phase==='completed'&&trial.eligible===true,
      critical_regressions:trial.critical,regressions:trial.regressions,
      cost_usd:trial.cost,latency_seconds:trial.latency,input_tokens:trial.tokens,
      case_evidence:{coverage:trial.caseScores?.length?'supplied-synthetic-pairs':detailedCases.length?'representative-fixture-subset':'no-detailed-fixture',count:trial.caseScores?.length||detailedCases.length,metric:trial.caseScoreMetric||objective.metric,scale:trial.caseScoreScale||1,paired_results:structuredClone(trial.caseScores||[]),results:structuredClone(detailedCases)},replicate_aggregates:trial.replicates||[],
      holdout:trial.holdout,
      holdout_result:{
        mode:'synthetic-prototype',status:trial.holdout,
        run_id:trial.holdout==='passed'?`demo-holdout-${trial.id}`:null,
        candidate_id:trial.id,candidate_revision:trial.revision,
        dataset:contract.holdoutDataset,dataset_version:contract.holdoutVersion,split:'final-holdout',cases:campaign.holdoutCases,
        harness:contract.harness,scorers:[...contract.scorers],metric:trial.holdoutMetric||objective.metric,unit:objective.unit,
        score:trial.holdout==='passed'&&Number.isFinite(trial.holdoutScore)?trial.holdoutScore:null,
        baseline_score:trial.holdout==='passed'&&Number.isFinite(trial.holdoutBaseline)?trial.holdoutBaseline:null,
        baseline_candidate_id:baseline?.id||'demo-baseline',trials_per_case:1,statistical_confidence:null,
        evidence_note:'Illustrative holdout result. The dataset was not executed and no statistical inference is claimed.',
      },
    },
    decision:state.reviews[trial.id]||'pending',
    handoffs:{verify:'planned',open_approval:'planned',flightdeck:'planned'},
    disclaimer:'Synthetic evaluation evidence for UI review. Coordination may run on Durable Objects; no real model or evaluation dataset was executed. Fixture identifiers and short revisions are not verified content hashes.',
  };
}
