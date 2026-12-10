import {goalPriorityLabel,orderGoalObjectives,rankGoalObjectives,SELECTION_STRATEGIES} from './goal-catalog.js';
import {validateSearchPolicy} from './search-policy.js';

// Display metadata only. The evaluator and its private fixtures stay server-side.
export const REPOSITORY_GOAL_PRESETS=Object.freeze([
  {metric:'test_failures',label:'Test failures',unit:'failures',direction:'minimize',target:null,aggregation:'sum'},
  {metric:'initial_js_gzip_bytes',label:'Module gzip size',unit:'bytes',direction:'minimize',target:null,aggregation:'sum'},
  {metric:'build_duration_ms',label:'Module build time',unit:'ms',direction:'minimize',target:null,aggregation:'median'},
  {metric:'test_duration_ms',label:'Test execution time',unit:'ms',direction:'minimize',target:null,aggregation:'median'},
  {metric:'flake_rate',label:'Test flake rate',unit:'percent',direction:'minimize',target:null,aggregation:'ratio'},
].map(Object.freeze));

const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const string=value=>typeof value==='string'?value:'';
const fields={stop:['maxIterations','budgetUsd','maxMinutes','plateauTrials','stopOnTarget'],swarm:['mode','agents','maxInFlight','strategy'],search:['schema','method','batchSize','beamWidth','restartAfter','seed']};
const goalFields=['label','metric','unit','direction','target'];
const requireValue=(condition,message)=>{if(!condition)throw new Error(message);};
const definitionOf=input=>plain(input?.definition)?input.definition:{};

export function orderedRepositoryGoals(input){
  const goals=definitionOf(input).objectives;
  return orderGoalObjectives(Array.isArray(goals)?goals.filter(plain):[]);
}

/** Change only editable settings. Source, workload, variants and provider pins stay exact. */
export function updateRepositorySettings(input,patch){
  requireValue(plain(input)&&plain(input.definition),'Load an experiment bundle before editing its settings.');
  requireValue(plain(patch),'Repository settings must be an object.');
  const definition={...input.definition};
  for(const [field,value] of Object.entries(patch)){
    requireValue(['objectives','selectionStrategy',...Object.keys(fields)].includes(field),`Unsupported repository setting: ${field}.`);
    if(field==='objectives'){
      const existingCount=Array.isArray(input.definition.objectives)?input.definition.objectives.length:0;
      requireValue(Array.isArray(value)&&value.length<=Math.max(16,existingCount)&&value.every(plain),'Provide at most 16 ranked goal objects.');
      definition.objectives=rankGoalObjectives(value);
    }else if(fields[field]){
      requireValue(plain(value),`${field} settings must be an object.`);
      for(const name of Object.keys(value))requireValue(fields[field].includes(name),`Unsupported ${field} setting: ${name}.`);
      definition[field]={...(plain(definition[field])?definition[field]:{}),...value};
    }else definition[field]=value;
  }
  return {...input,definition};
}

export function updateRepositoryGoal(input,index,patch){
  const goals=orderedRepositoryGoals(input);
  requireValue(Number.isInteger(index)&&index>=0&&index<goals.length,'Choose an existing repository goal.');
  requireValue(plain(patch)&&Object.keys(patch).every(field=>goalFields.includes(field)),'Only goal labels, metrics, units, directions and targets can be edited.');
  const next={...goals[index],...patch};
  if(patch.metric!==undefined&&patch.metric!==goals[index].metric)delete next.measurement;
  return updateRepositorySettings(input,{objectives:goals.map((goal,position)=>position===index?next:goal)});
}

export function moveRepositoryGoal(input,index,delta){
  const goals=orderedRepositoryGoals(input),destination=index+delta;
  if(!Number.isInteger(index)||![-1,1].includes(delta)||index<0||index>=goals.length||destination<0||destination>=goals.length)return input;
  const next=[...goals],[goal]=next.splice(index,1);next.splice(destination,0,goal);
  return updateRepositorySettings(input,{objectives:next});
}

export function addRepositoryGoal(input,presetMetric){
  const goals=orderedRepositoryGoals(input);
  requireValue(goals.length<16,'Choose at most 16 ranked goals.');
  const preset=presetMetric?REPOSITORY_GOAL_PRESETS.find(item=>item.metric===presetMetric):REPOSITORY_GOAL_PRESETS.find(item=>!goals.some(goal=>goal.metric===item.metric));
  if(presetMetric&&presetMetric!=='custom')requireValue(!!preset,'Choose an installed metric or a custom goal.');
  let index=goals.length+1;while(goals.some(goal=>goal.id===`repository-goal-${index}`))index++;
  const goal=preset?{label:preset.label,metric:preset.metric,unit:preset.unit,direction:preset.direction,target:preset.target}:{label:'Custom goal',metric:'',unit:'',direction:'minimize',target:null};
  return updateRepositorySettings(input,{objectives:[...goals,{id:`repository-goal-${index}`,...goal}]});
}

export function removeRepositoryGoal(input,index){
  const goals=orderedRepositoryGoals(input);
  if(goals.length<=1||!Number.isInteger(index)||index<0||index>=goals.length)return input;
  return updateRepositorySettings(input,{objectives:goals.filter((_,position)=>position!==index)});
}

export function repositoryConcurrencyLimit(limits={}){
  return Number.isInteger(limits.maxInFlight)&&limits.maxInFlight>0?Math.min(16,limits.maxInFlight):8;
}

/** Switching topology deliberately establishes its minimum viable worker counts. */
export function repositorySwarmForMode(current={},mode,limits={}){
  requireValue(['solo','parallel','islands'].includes(mode),'Choose a supported swarm topology.');
  if(mode==='solo')return {mode,agents:1,maxInFlight:1,strategy:'hill-climb'};
  const agents=Number.isInteger(current.agents)&&current.agents>=2&&current.agents<=16?current.agents:2;
  const concurrency=Number.isInteger(current.maxInFlight)&&current.maxInFlight>0?current.maxInFlight:2;
  return {mode,agents,maxInFlight:Math.min(concurrency,agents,repositoryConcurrencyLimit(limits)),strategy:mode==='islands'?'diverse-islands':'hill-climb'};
}

/** Report invalid edits without repairing or silently normalizing their values. */
export function validateRepositorySettings(input,{limits={}}={}){
  if(!plain(input?.definition))return [{field:'definition',message:'Load an experiment bundle before editing its settings.'}];
  const definition=input.definition,goals=orderedRepositoryGoals(input),issues=[];
  const add=(field,message)=>issues.push({field,message});
  if(!Array.isArray(definition.objectives)||goals.length!==definition.objectives.length)add('objectives','Every goal must be a goal object.');
  if(goals.length<1||definition.objectives?.length>16)add('objectives','Choose between 1 and 16 ranked goals.');
  if(new Set(goals.map(goal=>goal.metric)).size!==goals.length)add('objectives','Each goal must use a distinct metric.');
  goals.forEach((goal,index)=>{
    const rank=goalPriorityLabel(index);
    if(!string(goal.label).trim())add(`objectives.${index}.label`,`${rank} goal needs a label.`);
    if(!string(goal.metric).trim())add(`objectives.${index}.metric`,`${rank} goal needs a metric key.`);
    else if(!REPOSITORY_GOAL_PRESETS.some(item=>item.metric===goal.metric))add(`objectives.${index}.metric`,`${rank} metric “${goal.metric}” needs a compatible installed evaluator. The current module profile measures the five listed metrics.`);
    if(!['minimize','maximize'].includes(goal.direction))add(`objectives.${index}.direction`,`${rank} goal needs a direction.`);
    if(goal.target!=null&&(typeof goal.target!=='number'||!Number.isFinite(goal.target)))add(`objectives.${index}.target`,`${rank} target must be a number or left unset.`);
  });
  const strategy=definition.selectionStrategy??'single';
  if(!SELECTION_STRATEGIES.some(item=>item.id===strategy))add('selectionStrategy','Choose a supported goal selection rule.');
  const iterations=definition.stop?.maxIterations;
  if(iterations!=null&&(!Number.isSafeInteger(iterations)||iterations<1))add('stop.maxIterations','Maximum iterations must be a positive whole number, or turn the limit off.');
  if(definition.stop?.stopOnTarget&&goals[0]?.target==null)add('stop.stopOnTarget','Set a primary target before stopping when it is reached.');
  for(const issue of validateSearchPolicy(definition.search))add('search',issue.message);
  const mode=definition.swarm?.mode??'solo',agents=mode==='solo'?1:definition.swarm?.agents??4,concurrency=mode==='solo'?1:definition.swarm?.maxInFlight??4;
  if(!['solo','parallel','islands'].includes(mode))add('swarm.mode','Choose solo, shared swarm, or independent islands.');
  if(!Number.isInteger(agents)||agents<(mode==='islands'?2:1)||agents>16)add('swarm.agents',`Choose between ${mode==='islands'?2:1} and 16 search agents.`);
  const maximum=repositoryConcurrencyLimit(limits);
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>agents||concurrency>maximum)add('swarm.maxInFlight',`Concurrent trials must be between 1 and ${maximum}, and cannot exceed the number of agents.`);
  return issues;
}
