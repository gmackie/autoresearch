/** Reusable research goals and guardrails. Metrics are names, not executable expressions. */
import {REPOSITORY_GOALS,REPOSITORY_CONSTRAINTS,normalizeRepositoryPlan,validateRepositoryPlan} from './repository-recipes.js';
import {normalizeSearchPolicy,validateSearchPolicy} from './search-policy.js';
export const GOAL_PRESETS = [
  {id:'task-quality',label:'Improve task quality',metric:'task_quality',unit:'points',direction:'maximize',target:90,description:'Correct, useful answers measured against a pinned task rubric.',category:'Quality'},
  {id:'input-tokens',label:'Use less context',metric:'input_tokens',unit:'tokens',direction:'minimize',target:12000,description:'Reduce input tokens while retaining the evidence an agent needs.',category:'Efficiency'},
  {id:'cost',label:'Reduce trial cost',metric:'cost_usd',unit:'USD',direction:'minimize',target:0.6,description:'Reduce the measured execution cost for a comparable trial.',category:'Efficiency'},
  {id:'latency',label:'Reduce tail latency',metric:'p95_latency_ms',unit:'ms',direction:'minimize',target:5000,description:'Improve the 95th percentile across measured task latencies.',category:'Performance'},
  {id:'tool-calls',label:'Use fewer tool calls',metric:'tool_calls',unit:'calls',direction:'minimize',target:6,description:'Find the required information with fewer external operations.',category:'Efficiency'},
  {id:'defect-detection',label:'Catch more defects',metric:'defect_detection',unit:'points',direction:'maximize',target:98,description:'Detect seeded defects, including cross-package failures.',category:'Verification'},
  {id:'handoff-quality',label:'Improve agent handoffs',metric:'handoff_quality',unit:'points',direction:'maximize',target:92,description:'Preserve decisions, constraints, and unresolved work.',category:'Collaboration'},
  {id:'validation-loss',label:'Lower validation loss',metric:'val_bpb',unit:'bits/byte',direction:'minimize',target:1.0,description:'Optimize held-out validation bits per byte in a training run.',category:'Training'},
  ...REPOSITORY_GOALS,
];

export const CONSTRAINT_PRESETS = [
  {id:'critical-regressions',label:'No critical regressions',metric:'critical_regressions',operator:'<=',value:0,unit:'failures',severity:'hard',valueType:'number',description:'A failed required case makes the candidate ineligible.'},
  {id:'quality-floor',label:'Preserve task quality',metric:'quality_drop_pp',operator:'<=',value:0.5,unit:'pp',severity:'hard',valueType:'number',description:'Maximum drop from the pinned baseline in percentage points.'},
  {id:'latency-ceiling',label:'Keep p95 latency under a ceiling',metric:'p95_latency_ms',operator:'<=',value:5000,unit:'ms',severity:'hard',valueType:'number',description:'Do not trade an average improvement for a slower tail.'},
  {id:'cost-ceiling',label:'Limit the cost of each trial',metric:'cost_usd',operator:'<=',value:1,unit:'USD',severity:'hard',valueType:'number',description:'Cap the measured execution cost for a candidate trial.'},
  {id:'permissions',label:'Preserve access boundaries',metric:'permissions_preserved',operator:'==',value:true,unit:'',severity:'hard',valueType:'boolean',description:'The candidate must respect the caller’s existing permissions.'},
  {id:'frozen-harness',label:'Keep the evaluation harness fixed',metric:'harness_immutable',operator:'==',value:true,unit:'',severity:'hard',valueType:'boolean',description:'Dataset, scorer, and harness versions remain pinned.'},
  {id:'mutation-scope',label:'Restrict files the search may change',metric:'mutation_scope',operator:'within',value:'src/prompts/**, src/retrieval/**',unit:'glob patterns',severity:'hard',valueType:'text',description:'Limit candidate edits to an explicit set of paths.'},
  ...REPOSITORY_CONSTRAINTS,
];

export const SELECTION_STRATEGIES = [
  {id:'single',label:'Primary objective only',description:'Rank by the primary metric; other goals are observed but do not select candidates.'},
  {id:'lexicographic',label:'Ordered priorities',description:'Compare primary, secondary, tertiary, then quaternary. A later goal decides only when all earlier goals tie.'},
  {id:'pareto',label:'Pareto frontier',description:'Retain candidates that are not worse on every objective; inspect the tradeoffs.'},
];

export const GOAL_PRIORITY_KEYS = ['primary','secondary','tertiary','quaternary'];
/** Zero-based labels match the same objective order used by candidate selection. */
export function goalPriorityLabel(index){return ['Primary','Secondary','Tertiary','Quaternary'][index]||`Priority ${index+1}`;}
const priorityRank=goal=>{
  const named=GOAL_PRIORITY_KEYS.indexOf(String(goal?.priority||'').toLowerCase());
  if(named>=0)return named+1;
  const numbered=/^priority-(\d+)$/.exec(String(goal?.priority||''));
  if(numbered&&Number(numbered[1])>=5)return Number(numbered[1]);
  return Number.isInteger(goal?.rank)&&goal.rank>0?goal.rank:null;
};
/** Read explicit ranks; repeated legacy secondary priorities retain their order. */
export function orderGoalObjectives(objectives=[]){return objectives.map((goal,index)=>({goal,index,rank:priorityRank(goal)??index+1})).sort((a,b)=>a.rank-b.rank||a.index-b.index).map(entry=>entry.goal);}
/** Reordering controls call this after moving rows; array order is authoritative. */
export function rankGoalObjectives(objectives=[]){return objectives.map((goal,index)=>({...goal,priority:GOAL_PRIORITY_KEYS[index]||`priority-${index+1}`,rank:index+1}));}

const optionalNumber = value => value==='' || value==null ? null : Number(value);
const text = value => String(value??'').trim();
const asObjective = (preset,priority='secondary') => ({id:preset.id,label:preset.label,metric:preset.metric,unit:preset.unit,direction:preset.direction,target:preset.target??null,priority});
const asConstraint = preset => ({id:preset.id,label:preset.label,metric:preset.metric,operator:preset.operator,value:preset.value,unit:preset.unit,severity:preset.severity});

/** Upgrades legacy campaign settings without introducing an iteration cap. */
export function createDefaultGoalContract(campaign = null) {
  const c=campaign||{};
  const existing=c.optimization||c.optimizationContract||(Array.isArray(c.objectives)?c:null);
  const preferred=c.id==='verify'?'defect-detection':c.id==='handoff'?'handoff-quality':c.id==='triage'?'cost':'task-quality';
  const primary=GOAL_PRESETS.find(item=>item.id===preferred)||GOAL_PRESETS[0];
  const defaults={
    name:c.name||'',description:c.description||c.goal||'',project:c.project||'No project',scope:c.scope||'Prompts · retrieval',systemLinks:c.systemLinks??existing?.systemLinks,search:c.search??existing?.search,repository:c.repository??existing?.repository,
    objectives:[asObjective(primary,'primary')],
    constraints:CONSTRAINT_PRESETS.filter(item=>['critical-regressions','permissions','frozen-harness'].includes(item.id)).map(asConstraint),
    selectionStrategy:'single',
    stop:{maxIterations:c.maxTrials??null,budgetUsd:c.budget??25,maxMinutes:null,plateauTrials:null,stopOnTarget:false},
    swarm:{mode:'solo',agents:1,maxInFlight:1,strategy:'hill-climb'},
  };
  return normalizeGoalContract({...defaults,...existing,name:c.name||existing?.name||defaults.name,description:c.description||existing?.description||defaults.description,project:c.project||existing?.project||defaults.project,scope:c.scope||existing?.scope||defaults.scope,systemLinks:c.systemLinks??existing?.systemLinks,search:c.search??existing?.search,repository:c.repository??existing?.repository,stop:{...defaults.stop,...existing?.stop},swarm:{...defaults.swarm,...existing?.swarm}});
}

/** Produces the contract consumed by the campaign runtime and evidence manifest. */
export function normalizeGoalContract(raw) {
  const systemLinks=normalizeSystemLinks(raw.systemLinks);
  const search=normalizeSearchPolicy(raw.search),repository=normalizeRepositoryPlan(raw.repository);
  const objectives=rankGoalObjectives(orderGoalObjectives(raw.objectives||[])).map((item,index)=>({
    id:text(item.id)||`goal-${index+1}`,label:text(item.label),metric:text(item.metric),unit:text(item.unit),
    direction:item.direction==='minimize'?'minimize':'maximize',target:optionalNumber(item.target),priority:item.priority,rank:item.rank,
  }));
  const constraints=(raw.constraints||[]).map((item,index)=>{
    const preset=CONSTRAINT_PRESETS.find(p=>p.id===item.id);
    let value=item.value;
    if(preset?.valueType==='boolean')value=value===true||value==='true';
    else if(preset?.valueType==='number'||(typeof value==='string'&&value.trim()!==''&&Number.isFinite(Number(value))))value=Number(value);
    else if(typeof value==='string')value=value.trim();
    return {id:text(item.id)||`constraint-${index+1}`,label:text(item.label),metric:text(item.metric),operator:item.operator||'<=',value,unit:text(item.unit),severity:item.severity==='soft'?'soft':'hard'};
  });
  const mode=['solo','parallel','islands'].includes(raw.swarm?.mode)?raw.swarm.mode:'solo';
  return {
    name:text(raw.name),description:text(raw.description),project:systemLinks.kanbanger?systemLinkLabel('kanbanger',systemLinks.kanbanger):text(raw.project)||'No project',scope:text(raw.scope),systemLinks,objectives,constraints,...(search?{search}:{}),...(repository?{repository}:{}),
    selectionStrategy:SELECTION_STRATEGIES.some(item=>item.id===raw.selectionStrategy)?raw.selectionStrategy:'single',
    stop:{maxIterations:optionalNumber(raw.stop?.maxIterations),budgetUsd:Number(raw.stop?.budgetUsd??25),maxMinutes:optionalNumber(raw.stop?.maxMinutes),plateauTrials:optionalNumber(raw.stop?.plateauTrials),stopOnTarget:!!raw.stop?.stopOnTarget},
    swarm:{mode,agents:mode==='solo'?1:Number(raw.swarm?.agents??4),maxInFlight:mode==='solo'?1:Number(raw.swarm?.maxInFlight??4),strategy:['hill-climb','evolutionary','diverse-islands'].includes(raw.swarm?.strategy)?raw.swarm.strategy:'hill-climb'},
  };
}

export function validateGoalContract(contract) {
  const errors=[...validateSystemLinks(contract.systemLinks),...validateSearchPolicy(contract.search),...validateRepositoryPlan(contract.repository)];
  const add=(section,message)=>errors.push({section,message});
  if(!contract.name)add('goals','Give the campaign a name.');
  if(!contract.description)add('goals','Describe the behavior you want to improve.');
  if(!contract.objectives.length)add('goals','Choose at least one optimization goal.');
  if(contract.objectives.length>16)add('goals','Choose at most 16 ranked optimization goals.');
  if(new Set(contract.objectives.map(item=>item.metric)).size!==contract.objectives.length)add('goals','Each objective must use a distinct metric key.');
  for(const item of contract.objectives){
    if(!item.label||!item.metric)add('goals','Every objective needs a label and a metric key.');
    if(item.target!==null&&!Number.isFinite(item.target))add('goals',`Use a valid numeric target for ${item.label||'the custom goal'}.`);
  }
  for(const item of contract.constraints){
    if(!item.label||!item.metric)add('constraints','Every constraint needs a label and a metric key.');
    if(item.value===''||item.value==null||(typeof item.value==='number'&&!Number.isFinite(item.value)))add('constraints',`Set a value for ${item.label||'the custom constraint'}.`);
  }
  if(!Number.isFinite(contract.stop.budgetUsd)||contract.stop.budgetUsd<=0)add('stops','Set a positive total spend budget.');
  for(const [key,label,integer] of [['maxIterations','Maximum iterations',true],['maxMinutes','Maximum duration',false],['plateauTrials','Plateau patience',true]]){
    const value=contract.stop[key];
    if(value!==null&&(!Number.isFinite(value)||value<=0||(integer&&!Number.isInteger(value))))add('stops',`${label} must be ${integer?'a positive whole number':'positive'}, or left unset.`);
  }
  if(contract.stop.stopOnTarget&&contract.objectives.find(item=>item.priority==='primary')?.target==null)add('stops','Set a primary objective target before enabling “stop when the target is reached”.');
  if(!Number.isInteger(contract.swarm.agents)||contract.swarm.agents<1||contract.swarm.agents>16)add('swarm','Choose between 1 and 16 search agents.');
  if(!Number.isInteger(contract.swarm.maxInFlight)||contract.swarm.maxInFlight<1||contract.swarm.maxInFlight>contract.swarm.agents)add('swarm','Concurrent trials must be between 1 and the number of search agents.');
  if(contract.swarm.mode==='islands'&&contract.swarm.agents<2)add('swarm','Use at least two agents for diverse search islands.');
  return errors;
}

export function formatObjectiveTarget(objective) {
  if(objective?.target==null||objective.target==='')return 'No target set';
  return `${objective.direction==='minimize'?'≤':'≥'} ${Number(objective.target).toLocaleString()}${objective.unit?` ${objective.unit}`:''}`;
}
import {normalizeSystemLinks,validateSystemLinks,systemLinkLabel} from './system-links.js';
