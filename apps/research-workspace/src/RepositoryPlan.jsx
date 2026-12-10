import React,{useState} from 'react';
import {CaretDown} from '@phosphor-icons/react/dist/csr/CaretDown';
import {Check} from '@phosphor-icons/react/dist/csr/Check';
import {Info} from '@phosphor-icons/react/dist/csr/Info';
import {REPOSITORY_KINDS,REPOSITORY_RECIPES,REPOSITORY_STACKS,recipeById,createRepositoryRecipeDefinition,repositoryReadiness} from './repository-recipes.js';
import {SEARCH_METHODS,effectiveSearchPolicy,validateSearchPolicy} from './search-policy.js';
import './repository-plan.css';

const kindLabel=kind=>REPOSITORY_KINDS.find(item=>item.id===kind)?.label||kind;
const recipeLabel=id=>recipeById(id)?.label||'Custom repository plan';
const sectionError=error=>error?.message||String(error);
function Select({children,...props}){return <span className="repo-select"><select {...props}>{children}</select><CaretDown size={14}/></span>;}
function Field({label,help,children}){return <label className="ge-field"><span>{label}</span>{children}{help&&<small className="ge-field-help">{help}</small>}</label>;}

/** Recipe changes are explicit: inspecting a plan never replaces saved goals. */
export function RepositoryRecipePicker({value,onChange,disabled=false}){
  const recipe=value?.repository?recipeById(value.repository.recipeId):null;
  return <div className="repo-recipe-picker"><Field label="Optimization recipe"><Select aria-label="Optimization recipe" value={recipe?.id||(['benchmark','service'].includes(value?.runner?.kind)?'retrieval':'current')} disabled={disabled} onChange={e=>onChange(e.target.value)}><option value="current">Current goals</option><option value="retrieval">Retrieval benchmark</option>{REPOSITORY_KINDS.map(kind=><optgroup key={kind.id} label={kind.label}>{REPOSITORY_RECIPES.filter(item=>item.kind===kind.id).map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</optgroup>)}</Select></Field><p>{recipe?.description||'Start with a repo recipe, or keep the current goals.'}{!disabled&&' Selecting a recipe loads its goals and guardrails.'}</p></div>;
}

export function RepositoryRecipeLibrary({onSelect,initialKind='frontend'}){
  const [kind,setKind]=useState(initialKind);
  const recipes=REPOSITORY_RECIPES.filter(item=>item.kind===kind);
  return <section className="panel production-panel repo-library"><div className="repo-library-heading"><div><span className="tag tag-neutral">Repository plans</span><h2>Start with your repo</h2><p>Choose a measured outcome. Each recipe includes ranked goals, required checks, and an evaluation plan.</p></div><label className="production-field">Repository type<Select aria-label="Repository type" value={kind} onChange={e=>setKind(e.target.value)}>{REPOSITORY_KINDS.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</Select></label></div><div className="repo-recipe-grid">{recipes.map(recipe=><article key={recipe.id} className="repo-recipe-card"><h3>{recipe.label}</h3><p>{recipe.description}</p><div><span>{recipe.objectives?.[0]?.label||'Custom goals'}</span><button type="button" className="text-btn" onClick={()=>onSelect(createRepositoryRecipeDefinition(recipe.id))} aria-label={`Use ${recipe.label} recipe`}>Use recipe</button></div></article>)}</div><p className="repo-status-note"><Info size={16}/>Plans can be saved now. Repository execution requires a compatible evaluator. See Repositories for the installed execution profiles.</p></section>;
}

export function RepositoryPlanEditor({value,onChange,definition={},validate=false}){
  const [open,setOpen]=useState(false);
  if(!value)return null;
  const update=patch=>onChange({...value,...patch});
  const evaluation=value.evaluation||{};
  const updateEvaluation=patch=>update({evaluation:{...evaluation,...patch}});
  const updateCommand=(index,patch)=>update({commands:(Array.isArray(value.commands)?value.commands:[]).map((item,i)=>i===index?{...item,...patch}:item)});
  let readiness;
  try{readiness=repositoryReadiness({...definition,repository:value});}catch(error){readiness={requirements:[],error:sectionError(error)};}
  function applyStack(){const next=createRepositoryRecipeDefinition(value.recipeId,{stack:value.stack});update({commands:next.repository.commands.map(command=>({...command,cwd:value.root||'.'}))});}
  return <details className="repo-plan-editor" open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary><span>Repository &amp; evaluation</span><small>{kindLabel(value.kind)} · evaluator required</small><CaretDown size={15}/></summary><div className="repo-plan-fields"><div className="ge-two-fields"><Field label="Stack"><Select aria-label="Repository stack" value={value.stack} onChange={e=>update({stack:e.target.value})}>{REPOSITORY_STACKS.map(stack=><option key={stack.id} value={stack.id}>{stack.label}</option>)}</Select></Field><Field label="Repository root" help="Relative to the pinned Source checkout."><input aria-label="Repository root" value={value.root??'.'} maxLength={256} spellCheck={false} onChange={e=>update({root:e.target.value})}/></Field></div><div className="ge-two-fields"><Field label="Allowed changes" help="One repository-relative path or glob per line."><textarea aria-label="Allowed repository paths" rows={3} value={(Array.isArray(value.allowedPaths)?value.allowedPaths:[]).join('\n')} spellCheck={false} onChange={e=>update({allowedPaths:e.target.value.split('\n')})}/></Field><Field label="Protected paths" help="Keep the evaluation harness and required tests fixed."><textarea aria-label="Protected repository paths" rows={3} value={(Array.isArray(value.protectedPaths)?value.protectedPaths:[]).join('\n')} spellCheck={false} onChange={e=>update({protectedPaths:e.target.value.split('\n')})}/></Field></div><div className="repo-command-heading"><h4>Evaluation commands</h4><button type="button" className="text-btn" onClick={applyStack}>Use stack defaults</button></div><p className="ge-field-help">Commands are saved as a plan. Use an executable followed by separate arguments in a JSON array.</p><div className="repo-command-list">{(Array.isArray(value.commands)?value.commands:[]).map((command,index)=><div className="repo-command" key={command.id||index}><Field label={command.id||`Command ${index+1}`}><input aria-label={`${command.id||`Command ${index+1}`} command arguments`} className="repo-code-input" value={Array.isArray(command.argv)?JSON.stringify(command.argv):command.argv??''} aria-invalid={validate&&!Array.isArray(command.argv)||undefined} spellCheck={false} onChange={e=>{let argv;try{argv=JSON.parse(e.target.value);}catch{argv=e.target.value;}updateCommand(index,{argv});}}/></Field><Field label="Working directory"><input aria-label={`${command.id||`Command ${index+1}`} working directory`} value={command.cwd??'.'} maxLength={256} onChange={e=>updateCommand(index,{cwd:e.target.value})}/></Field></div>)}</div><div className="ge-two-fields"><Field label="Measured repetitions"><input type="number" min="1" max="30" step="1" aria-label="Measured repetitions" value={evaluation.repetitions??5} onChange={e=>updateEvaluation({repetitions:e.target.value===''?'':Number(e.target.value)})}/></Field><Field label="Warmup runs"><input type="number" min="0" max="10" step="1" aria-label="Warmup runs" value={evaluation.warmupRuns??1} onChange={e=>updateEvaluation({warmupRuns:e.target.value===''?'':Number(e.target.value)})}/></Field></div><details className="repo-evaluation-pins"><summary><span>Pin the evaluation inputs</span><CaretDown size={14}/></summary><p className="ge-field-help">Supply content digests from the evaluator. A supplied pin is a reference, not verified evidence.</p>{[['harnessDigest','Harness digest'],['environmentDigest','Environment digest'],['datasetDigest','Workload / dataset digest']].map(([key,label])=><Field key={key} label={label}><input aria-label={label} className="repo-code-input" value={evaluation[key]??''} placeholder="sha256:…" maxLength={128} spellCheck={false} onChange={e=>updateEvaluation({[key]:e.target.value||null})}/></Field>)}</details><RepositoryReadiness readiness={readiness}/></div></details>;
}

export function RepositoryReadiness({definition,readiness:provided}){
  let readiness=provided;
  if(!readiness){try{readiness=repositoryReadiness(definition);}catch(error){readiness={requirements:[],error:sectionError(error)};}}
  return <div className="repo-readiness"><strong>Execution readiness</strong><p>Repository evaluator required. Saving this plan does not run code or deploy a change.</p>{readiness.error&&<p role="status">{readiness.error}</p>}<ul>{(readiness.requirements||[]).map(item=><li key={item.id}><span className={item.met?'repo-requirement-provided':''}>{item.met?<Check size={15}/>:<span className="repo-requirement-ring"/>}</span><span>{item.label}<small>{item.detail|| (item.met?'Provided':'Needed before execution')}</small></span><small>{item.met?'Provided':'Needed'}</small></li>)}</ul></div>;
}

export function RepositoryPlanSummary({campaign,definition,compact=false}){
  const current=definition||campaign,repository=current?.repository;
  if(!repository)return null;
  return <div className={`repo-plan-summary ${compact?'compact':''}`}><span>{kindLabel(repository.kind)}</span><strong>{recipeLabel(repository.recipeId)}</strong><small>{current.runner?.kind==='synthetic'?'Simulation · no repository execution':'Plan · evaluator required'}</small>{!compact&&<p>{Array.isArray(repository.allowedPaths)&&repository.allowedPaths.length?`Allowed changes: ${repository.allowedPaths.join(', ')}`:'Define the allowed paths before execution.'}</p>}</div>;
}

/** Raw values remain editable; strict canonicalization happens at save time. */
export function SearchMethodEditor({value,onChange,validate=false}){
  const search={...effectiveSearchPolicy(null),...value};
  const method=SEARCH_METHODS.find(item=>item.id===search.method)||SEARCH_METHODS[0];
  let errors=[];if(validate){try{errors=validateSearchPolicy(value)||[];}catch(error){errors=[{message:sectionError(error)}];}}
  return <div className="repo-search-editor"><Field label="Search method"><Select aria-label="Search method" value={search.method} onChange={e=>onChange({...search,method:e.target.value})}>{SEARCH_METHODS.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</Select></Field><p>{method.description}</p>{search.method==='best-of-n'&&<Field label="Candidates per comparison" help="Compare a cohort from the same parent before moving on."><input aria-label="Candidates per comparison" type="number" min="2" max="16" step="1" value={search.batchSize} onChange={e=>onChange({...search,batchSize:e.target.value===''?'':Number(e.target.value)})}/></Field>}{search.method==='beam'&&<Field label="Candidates to retain" help="Keep a bounded set of promising parents for the next proposals."><input aria-label="Beam width" type="number" min="2" max="16" step="1" value={search.beamWidth} onChange={e=>onChange({...search,beamWidth:e.target.value===''?'':Number(e.target.value)})}/></Field>}{search.method==='random-restart'&&<Field label="Restart after" help="Start another trajectory after this many trials without improvement in its lane. The global best stays retained."><div className="repo-unit-input"><input aria-label="Non-improving trials before restart" type="number" min="1" max="1000" step="1" value={search.restartAfter} onChange={e=>onChange({...search,restartAfter:e.target.value===''?'':Number(e.target.value)})}/><span>trials</span></div></Field>}<details className="repo-search-advanced"><summary><span>Reproducibility</span><CaretDown size={14}/></summary><Field label="Search seed" help="The same policy, history, and seed produce the same bounded proposals."><input aria-label="Search seed" type="number" min="0" max="4294967295" step="1" value={search.seed} onChange={e=>onChange({...search,seed:e.target.value===''?'':Number(e.target.value)})}/></Field></details>{errors.length>0&&<div className="ge-field-error" role="status">{errors.map(item=><p key={item.message}>{item.message}</p>)}</div>}</div>;
}

export function SearchPolicySummary({campaign,compact=false}){
  const search={...effectiveSearchPolicy(null),...campaign?.search},method=SEARCH_METHODS.find(item=>item.id===search.method)||SEARCH_METHODS[0];
  const detail=search.method==='best-of-n'?`${search.batchSize} candidates per comparison`:search.method==='beam'?`${search.beamWidth} retained parents`:search.method==='random-restart'?`Restart after ${search.restartAfter} non-improving trials`:null;
  return <div className={`repo-search-summary ${compact?'compact':''}`} aria-label="Search policy"><span>Search</span><strong>{method.label}</strong>{detail&&<small>{detail}</small>}{!compact&&<p>{method.description}</p>}</div>;
}

/** Explain the admitted search step without inferring unrecorded ancestry. */
export function SearchStepSummary({trial}){
  const step=trial?.search;if(!step)return null;
  const method=SEARCH_METHODS.find(item=>item.id===step.method);
  return <div className="repo-step-summary"><strong>{method?.label||'Recorded search step'}</strong><dl><div><dt>Admitted parent</dt><dd>{step.parentTrialId==='baseline'?'Pinned baseline':step.parentTrialId||'Not recorded'}</dd></div>{step.cohortId&&<div><dt>Comparison group</dt><dd>{Number.isInteger(step.cohortIndex)?step.cohortIndex+1:'—'} of {step.cohortSize}</dd></div>}{step.coordinate&&<div><dt>Parameter</dt><dd>{step.coordinate} · {String(step.operator?.value??'Not recorded')}</dd></div>}{step.trajectoryId&&<div><dt>Search trajectory</dt><dd>{step.restarted?'Seeded restart':`Step ${step.trajectoryStep+1}`}</dd></div>}{Number.isInteger(step.beamParentRank)&&<div><dt>Beam parent</dt><dd>{step.beamParentRank+1} of {step.beamParents?.length||'—'}</dd></div>}</dl>{trial.selectionPending&&<p role="status">Waiting for the remaining candidates in this comparison group before selection.</p>}{trial.searchResolution?.truncated&&<p>Partial comparison: {trial.searchResolution.admitted} of {trial.searchResolution.requested} planned candidates were admitted. Selection used eligible completed results.</p>}</div>;
}
