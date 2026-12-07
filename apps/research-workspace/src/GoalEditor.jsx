import React, {useEffect,useId,useMemo,useRef,useState} from 'react';
import {Button} from '@cloudflare/kumo/components/button';
import {Target} from '@phosphor-icons/react/dist/csr/Target';
import {ShieldCheck} from '@phosphor-icons/react/dist/csr/ShieldCheck';
import {Clock} from '@phosphor-icons/react/dist/csr/Clock';
import {UsersThree} from '@phosphor-icons/react/dist/csr/UsersThree';
import {Plus} from '@phosphor-icons/react/dist/csr/Plus';
import {X} from '@phosphor-icons/react/dist/csr/X';
import {Check} from '@phosphor-icons/react/dist/csr/Check';
import {CheckCircle} from '@phosphor-icons/react/dist/csr/CheckCircle';
import {CaretDown} from '@phosphor-icons/react/dist/csr/CaretDown';
import {Lock} from '@phosphor-icons/react/dist/csr/Lock';
import {GitBranch} from '@phosphor-icons/react/dist/csr/GitBranch';
import {Info} from '@phosphor-icons/react/dist/csr/Info';
import {Coins} from '@phosphor-icons/react/dist/csr/Coins';
import {GOAL_PRESETS,CONSTRAINT_PRESETS,SELECTION_STRATEGIES,createDefaultGoalContract,normalizeGoalContract,validateGoalContract,formatObjectiveTarget,rankGoalObjectives,goalPriorityLabel} from './goal-catalog.js';
import './goals.css';

const SECTIONS=[{id:'goals',label:'Goals',icon:Target},{id:'constraints',label:'Guardrails',icon:ShieldCheck},{id:'stops',label:'Limits',icon:Clock},{id:'swarm',label:'Agents',icon:UsersThree}];
const makeId=prefix=>`${prefix}-${typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2,7)}`;
const ruleCopy={single:'Only the primary goal selects the winner.',lexicographic:'Compare goals in order. Later goals decide exact ties.',pareto:'Keep candidates that no other eligible candidate dominates.'};
function Select({children,className='',...props}){return <span className={`ge-select ${className}`}><select {...props}>{children}</select><CaretDown size={14}/></span>}
function FieldError({children}){return children?<small className="ge-field-error">{children}</small>:null;}
function SectionIntro({title,description}){return <div className="ge-section-intro"><h3>{title}</h3>{description&&<p>{description}</p>}</div>}

function GoalFields({goal,index,count,onChange,onRemove,onRankChange,validate,duplicate}){
 const preset=GOAL_PRESETS.find(item=>item.id===goal.id);
 const [expanded,setExpanded]=useState(!preset);
 const missingName=validate&&!goal.label.trim(),missingMetric=validate&&!goal.metric.trim(),invalidTarget=validate&&goal.target!=null&&goal.target!==''&&!Number.isFinite(Number(goal.target));
 useEffect(()=>{if(missingMetric||duplicate||invalidTarget)setExpanded(true);},[missingMetric,duplicate,invalidTarget]);
 return <article className={`ge-objective ${index===0?'ge-is-primary':''}`}>
   <div className="ge-objective-heading">
     <Select className="ge-rank-select" value={index} onChange={e=>onRankChange(Number(e.target.value))} aria-label={`Priority for ${goal.label||'custom goal'}`}>{Array.from({length:count},(_,rank)=><option key={rank} value={rank}>{goalPriorityLabel(rank)}</option>)}</Select>
     <input className="ge-objective-label" aria-label={`Goal ${index+1} name`} aria-invalid={missingName||undefined} value={goal.label} placeholder="Name this goal" autoFocus={!preset&&!goal.label} onChange={e=>onChange({label:e.target.value})} maxLength={80}/>
     <Select className="ge-direction-select" value={goal.direction} onChange={e=>onChange({direction:e.target.value})} aria-label={`Direction for ${goal.label||'custom goal'}`}><option value="maximize">Maximize</option><option value="minimize">Minimize</option></Select>
     <button type="button" className="ge-icon-button" onClick={onRemove} aria-label={`Remove ${goal.label||'custom goal'}`}><X size={17}/></button>
   </div>
   {missingName&&<FieldError>Give this goal a name.</FieldError>}
   <details className="ge-goal-details" open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)}>
     <summary aria-label={`Metric settings for ${goal.label||'custom goal'}`}><span>Metric settings</span><small>{goal.target==null||goal.target===''?'No target':formatObjectiveTarget(goal)}</small><CaretDown size={14}/></summary>
     <div className="ge-objective-fields">
       <label className="ge-field ge-metric-field"><span>Scorer metric</span><input value={goal.metric} readOnly={!!preset} className={preset?'ge-readonly':''} aria-invalid={missingMetric||duplicate||undefined} onChange={e=>onChange({metric:e.target.value})} placeholder="e.g. retrieval_recall" aria-label={`Metric key for ${goal.label||'custom goal'}`}/><FieldError>{missingMetric?'Enter the metric key returned by your scorer.':duplicate?'This metric is already used by another goal.':null}</FieldError></label>
       <label className="ge-field"><span>Target <small>Optional</small></span><input type="number" step="any" value={goal.target??''} aria-invalid={invalidTarget||undefined} onChange={e=>onChange({target:e.target.value})} placeholder="No target" aria-label={`Target for ${goal.label||'custom goal'}`}/><FieldError>{invalidTarget?'Use a numeric target.':null}</FieldError></label>
       <label className="ge-field"><span>Unit</span><input value={goal.unit} readOnly={!!preset} className={preset?'ge-readonly':''} onChange={e=>onChange({unit:e.target.value})} placeholder="e.g. percent" aria-label={`Unit for ${goal.label||'custom goal'}`} maxLength={24}/></label>
     </div>
     <p className="ge-field-help">{preset?.description||'Use a metric your scorer actually returns. Adding a goal does not create a scorer.'}</p>
   </details>
 </article>;
}

function ConstraintFields({constraint,onChange,onRemove,validate}){
 const preset=CONSTRAINT_PRESETS.find(item=>item.id===constraint.id),boolean=preset?.valueType==='boolean';
 const [expanded,setExpanded]=useState(!preset);
 const missingName=validate&&!constraint.label.trim(),missingMetric=validate&&!constraint.metric.trim(),missingValue=validate&&(constraint.value===''||constraint.value==null||(preset?.valueType==='number'&&!Number.isFinite(Number(constraint.value))));
 useEffect(()=>{if(missingMetric||missingValue)setExpanded(true);},[missingMetric,missingValue]);
 const condition=boolean?`Must be ${String(constraint.value)}`:`${constraint.operator} ${constraint.value??'Set a value'}${constraint.unit?` ${constraint.unit}`:''}`;
 return <article className="ge-constraint">
   <div className="ge-constraint-heading"><ShieldCheck size={18}/><input aria-label="Guardrail name" className="ge-objective-label" placeholder="Name this guardrail" value={constraint.label} aria-invalid={missingName||undefined} autoFocus={!preset&&!constraint.label} onChange={e=>onChange({label:e.target.value})} maxLength={90}/><Select value={constraint.severity} className="ge-severity-select" onChange={e=>onChange({severity:e.target.value})} aria-label={`Severity for ${constraint.label||'custom guardrail'}`}><option value="hard">Must pass</option><option value="soft">Track only</option></Select><button type="button" className="ge-icon-button" onClick={onRemove} aria-label={`Remove ${constraint.label||'custom guardrail'}`}><X size={17}/></button></div>
   {missingName&&<FieldError>Give this guardrail a name.</FieldError>}
   <details className="ge-goal-details" open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)}><summary aria-label={`Rule settings for ${constraint.label||'custom guardrail'}`}><span>Rule settings</span><small>{condition}</small><CaretDown size={14}/></summary>
     <div className="ge-constraint-fields">
       <label className="ge-field"><span>Scorer metric</span><input value={constraint.metric} readOnly={!!preset} className={preset?'ge-readonly':''} aria-invalid={missingMetric||undefined} onChange={e=>onChange({metric:e.target.value})} placeholder="e.g. memory_mb" aria-label={`Metric for ${constraint.label||'custom guardrail'}`}/><FieldError>{missingMetric?'Enter a metric key.':null}</FieldError></label>
       <label className="ge-field"><span>Condition</span><Select value={constraint.operator} onChange={e=>onChange({operator:e.target.value})} aria-label={`Operator for ${constraint.label||'custom guardrail'}`}><option value="<=">≤ at most</option><option value=">=">≥ at least</option><option value="<">&lt; below</option><option value=">">&gt; above</option><option value="==">= equals</option><option value="!=">≠ differs</option><option value="within">within scope</option></Select></label>
       <label className="ge-field ge-constraint-value"><span>Value{constraint.unit&&<small>{constraint.unit}</small>}</span>{boolean?<Select value={String(constraint.value)} onChange={e=>onChange({value:e.target.value==='true'})} aria-label={`Value for ${constraint.label}`}><option value="true">True</option><option value="false">False</option></Select>:<input type={preset?.valueType==='number'?'number':'text'} step="any" value={constraint.value??''} aria-invalid={missingValue||undefined} onChange={e=>onChange({value:e.target.value})} placeholder={preset?.valueType==='text'?'Allowed paths':'Threshold'} aria-label={`Value for ${constraint.label||'custom guardrail'}`}/>}<FieldError>{missingValue?'Set the required value.':null}</FieldError></label>
     </div>
     {!preset&&<label className="ge-field ge-custom-unit"><span>Unit <small>Optional</small></span><input value={constraint.unit} onChange={e=>onChange({unit:e.target.value})} placeholder="e.g. MB" aria-label={`Unit for ${constraint.label||'custom guardrail'}`}/></label>}
     <p className="ge-field-help">{constraint.severity==='soft'?'Recorded for inspection; does not decide eligibility or rank.':preset?.description||'Candidates must satisfy this rule before they can win.'}</p>
   </details>
 </article>;
}

export function GoalEditor({campaign=null,onClose,onSave}) {
 const [form,setForm]=useState(()=>createDefaultGoalContract(campaign));
 const [section,setSection]=useState('goals'),[errors,setErrors]=useState([]),[attempted,setAttempted]=useState(false),[summaryOpen,setSummaryOpen]=useState(false),[saving,setSaving]=useState(false);
 const dialog=useRef(null),errorBanner=useRef(null),id=useId();
 const strategyChosen=useRef(!!campaign&&form.objectives.length>1);
 const normalized=useMemo(()=>normalizeGoalContract(form),[form]);
 const validation=useMemo(()=>{
   const next=validateGoalContract(normalized);
   for(const [key,label] of [['maxIterations','iteration limit'],['maxMinutes','time limit'],['plateauTrials','plateau limit']])if(form.stop[key]==='')next.push({section:'stops',message:`Enter a ${label}, or turn it off.`});
   for(const item of form.constraints)if(item.value===''&&CONSTRAINT_PRESETS.find(preset=>preset.id===item.id)?.valueType==='number')next.push({section:'constraints',message:`Set a value for ${item.label||'the custom guardrail'}.`});
   return next;
 },[normalized,form]);
 const issues=[...(attempted?validation:[]),...errors].filter((item,index,self)=>self.findIndex(x=>x.message===item.message)===index);
 const primary=normalized.objectives.find(item=>item.priority==='primary');
 const hardCount=normalized.constraints.filter(item=>item.severity==='hard').length;
 useEffect(()=>{const previous=document.activeElement;dialog.current?.showModal();return()=>{dialog.current?.close();previous?.focus?.();};},[]);
 function update(patch){setForm(f=>({...f,...patch}));setErrors([]);}
 function updateStop(patch){setForm(f=>({...f,stop:{...f.stop,...patch}}));setErrors([]);}
 function updateSwarm(patch){setForm(f=>({...f,swarm:{...f.swarm,...patch}}));setErrors([]);}
 function updateGoal(goalId,patch){setForm(f=>({...f,objectives:f.objectives.map(item=>item.id===goalId?{...item,...patch}:item)}));setErrors([]);}
 function updateGoals(transform){setForm(f=>{const objectives=rankGoalObjectives(transform(f.objectives));const useOrdered=objectives.length>1&&f.objectives.length<2&&f.selectionStrategy==='single'&&!strategyChosen.current;return {...f,objectives,selectionStrategy:useOrdered?'lexicographic':f.selectionStrategy};});setErrors([]);}
 function toggleGoal(preset){updateGoals(objectives=>objectives.some(item=>item.id===preset.id)?objectives.filter(item=>item.id!==preset.id):[...objectives,{id:preset.id,label:preset.label,metric:preset.metric,unit:preset.unit,direction:preset.direction,target:preset.target}]);}
 function removeGoal(goalId){updateGoals(objectives=>objectives.filter(item=>item.id!==goalId));}
 function changePriority(goalId,rank){updateGoals(objectives=>{const next=[...objectives],index=next.findIndex(item=>item.id===goalId);if(index<0)return next;const [moved]=next.splice(index,1);next.splice(Math.max(0,Math.min(rank,next.length)),0,moved);return next;});}
 function addCustomGoal(){updateGoals(objectives=>[...objectives,{id:makeId('custom-goal'),label:'',metric:'',unit:'',direction:'maximize',target:null}]);}
 function changeSelectionStrategy(strategy){strategyChosen.current=true;update({selectionStrategy:strategy});}
 function toggleConstraint(preset){setForm(f=>({...f,constraints:f.constraints.some(item=>item.id===preset.id)?f.constraints.filter(item=>item.id!==preset.id):[...f.constraints,{id:preset.id,label:preset.label,metric:preset.metric,operator:preset.operator,value:preset.value,unit:preset.unit,severity:preset.severity}]}));setErrors([]);}
 function updateConstraint(constraintId,patch){setForm(f=>({...f,constraints:f.constraints.map(item=>item.id===constraintId?{...item,...patch}:item)}));setErrors([]);}
 function addCustomConstraint(){setForm(f=>({...f,constraints:[...f.constraints,{id:makeId('custom-constraint'),label:'',metric:'',operator:'<=',value:'',unit:'',severity:'hard'}]}));setErrors([]);}
 function changeMode(mode){updateSwarm(mode==='solo'?{mode,agents:1,maxInFlight:1,strategy:'hill-climb'}:mode==='islands'?{mode,agents:Math.max(4,Number(form.swarm.agents)),maxInFlight:Math.max(2,Math.min(4,Number(form.swarm.agents))),strategy:'diverse-islands'}:{mode,agents:Math.max(4,Number(form.swarm.agents)),maxInFlight:Math.max(2,Math.min(4,Number(form.swarm.agents))),strategy:'hill-climb'});}
 async function save(event){event.preventDefault();if(saving)return;setAttempted(true);if(validation.length){setSection(validation[0].section);requestAnimationFrame(()=>errorBanner.current?.focus());return;}setSaving(true);try{await onSave(normalized);}catch(error){setErrors([{section,message:error?.message||'The experiment could not be saved. Try again.'}]);}finally{setSaving(false);}}
 const stopSummary=[normalized.stop.maxIterations!=null?`${normalized.stop.maxIterations} trial${normalized.stop.maxIterations===1?'':'s'} max`:'No trial cap',normalized.stop.maxMinutes?`${normalized.stop.maxMinutes} min max`:null,normalized.stop.plateauTrials?`${normalized.stop.plateauTrials} without improvement`:null,normalized.stop.stopOnTarget?'Primary target reached':null].filter(Boolean);
 const rule=SELECTION_STRATEGIES.find(item=>item.id===normalized.selectionStrategy);
 const nameInvalid=attempted&&!form.name.trim(),briefInvalid=attempted&&!form.description.trim();
 const budgetInvalid=attempted&&(!Number.isFinite(normalized.stop.budgetUsd)||normalized.stop.budgetUsd<=0);
 const agentsInvalid=attempted&&(!Number.isInteger(normalized.swarm.agents)||normalized.swarm.agents<(form.swarm.mode==='islands'?2:1)||normalized.swarm.agents>16);
 const concurrencyInvalid=attempted&&(!Number.isInteger(normalized.swarm.maxInFlight)||normalized.swarm.maxInFlight<1||normalized.swarm.maxInFlight>normalized.swarm.agents);

 return <dialog ref={dialog} className="ge-dialog" aria-labelledby={`${id}-title`} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
   <form noValidate onSubmit={save} className="ge-shell">
     <header className="ge-header"><div><h2 id={`${id}-title`}>{campaign?'Edit experiment':'New experiment'}</h2><p>{campaign?'Goal changes keep earlier results in a separate version.':'Choose a goal, then adjust the defaults you need.'}</p></div><Button type="button" variant="ghost" shape="square" aria-label="Close experiment editor" icon={X} onClick={onClose}/></header>
     <div className="ge-tabs" role="tablist" aria-label="Experiment settings">{SECTIONS.map((item,index)=>{const Icon=item.icon;const hasError=issues.some(issue=>issue.section===item.id);const count=item.id==='goals'?form.objectives.length:item.id==='constraints'?form.constraints.length:null;return <button key={item.id} id={`${id}-${item.id}-tab`} type="button" role="tab" aria-selected={section===item.id} aria-controls={`${id}-panel`} tabIndex={section===item.id?0:-1} className={`${section===item.id?'active':''} ${hasError?'has-error':''}`} onClick={()=>setSection(item.id)} onKeyDown={e=>{if(['ArrowRight','ArrowLeft','Home','End'].includes(e.key)){e.preventDefault();const next=SECTIONS[e.key==='Home'?0:e.key==='End'?SECTIONS.length-1:(index+(e.key==='ArrowRight'?1:SECTIONS.length-1))%SECTIONS.length];setSection(next.id);requestAnimationFrame(()=>document.getElementById(`${id}-${next.id}-tab`)?.focus());}}}><Icon size={17}/><span>{item.label}</span>{hasError?<small aria-label="Needs attention">!</small>:count!=null?<small>{count}</small>:null}</button>;})}</div>
     <div className="ge-workspace">
       <div className="ge-main"><div className="ge-panel" id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${section}-tab`}>
         {issues.length>0&&<div className="ge-errors" role="alert" tabIndex={-1} ref={errorBanner}><strong>A few details need attention</strong><ul>{issues.map(item=><li key={item.message}><button type="button" onClick={()=>setSection(item.section)}>{item.message.replaceAll('campaign','experiment').replaceAll('Campaign','Experiment')}</button></li>)}</ul></div>}
         {section==='goals'&&<>
           <div className="ge-experiment-details"><label className="ge-field"><span>Experiment name</span><input autoFocus maxLength={90} value={form.name} aria-invalid={nameInvalid||undefined} onChange={e=>update({name:e.target.value})} placeholder="e.g. Better retrieval, fewer tokens"/><FieldError>{nameInvalid?'Name the experiment.':null}</FieldError></label><label className="ge-field"><span>What should improve?</span><textarea rows={2} maxLength={600} value={form.description} aria-invalid={briefInvalid||undefined} onChange={e=>update({description:e.target.value})} placeholder="Describe the outcome you want."/><FieldError>{briefInvalid?'Describe the outcome you want.':null}</FieldError></label></div>
           <details className="ge-scope-details"><summary><span>Project & search scope</span><small>{form.project}</small><CaretDown size={14}/></summary><div className="ge-two-fields"><label className="ge-field"><span>Project</span><Select value={form.project} onChange={e=>update({project:e.target.value})}>{[...new Set(['ADLC / Bob','Verify','Commons','Autoresearch','No project',form.project])].map(value=><option key={value}>{value}</option>)}</Select></label><label className="ge-field"><span>What can agents change?</span><input maxLength={160} value={form.scope} onChange={e=>update({scope:e.target.value})} placeholder="Prompts, retrieval policy, code paths…"/></label></div></details>
           <div className="ge-subsection-head"><div><h3>Goals in priority order</h3><p>Highest priority first.</p></div><Button type="button" variant="ghost" icon={Plus} className="ge-compact-button" disabled={form.objectives.length>=16} onClick={addCustomGoal}>Custom goal</Button></div>
           <div className="ge-selected-goals">{form.objectives.map((goal,index)=><GoalFields key={goal.id} goal={goal} index={index} count={form.objectives.length} validate={attempted} duplicate={attempted&&!!goal.metric&&form.objectives.filter(item=>item.metric.trim()===goal.metric.trim()).length>1} onChange={patch=>updateGoal(goal.id,patch)} onRemove={()=>removeGoal(goal.id)} onRankChange={rank=>changePriority(goal.id,rank)}/>)}{!form.objectives.length&&<div className="ge-empty"><Target size={24}/><p>Add a goal to define success.</p></div>}</div>
           <details className="ge-goal-picker"><summary><Plus size={16}/><span>Add goals</span><small>Browse presets</small><CaretDown size={14}/></summary><div className="ge-preset-grid">{GOAL_PRESETS.map(preset=>{const chosen=form.objectives.some(item=>item.id===preset.id);return <button key={preset.id} type="button" className={`ge-goal-preset ${chosen?'selected':''}`} aria-pressed={chosen} disabled={!chosen&&form.objectives.length>=16} onClick={()=>toggleGoal(preset)}><span className="ge-preset-check">{chosen?<Check size={14}/>:<Plus size={14}/>}</span><span><strong>{preset.label}</strong><small>{preset.direction==='maximize'?'Maximize':'Minimize'} · {preset.unit}</small></span></button>;})}</div></details>
           <div className="ge-selection-rule"><label className="ge-field"><span>Select winners by</span><Select value={form.selectionStrategy} onChange={e=>changeSelectionStrategy(e.target.value)} aria-label="Select winners by">{SELECTION_STRATEGIES.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</Select></label><p>{ruleCopy[form.selectionStrategy]}</p></div>
           <details className="ge-help-details"><summary><Info size={15}/><span>How selection works</span><CaretDown size={14}/></summary><p>{form.selectionStrategy==='lexicographic'?'Primary, secondary, tertiary, then quaternary. The first unequal metric decides; later goals only break exact ties. Every selection goal must be measured.':form.selectionStrategy==='single'?'Additional goals are measured for inspection. Switch to Ordered priorities to use them as tie-breakers.':'Pareto selection compares all goals. It keeps non-dominated tradeoffs rather than imposing the listed priority order.'} Required guardrails apply first. Targets are desired outcomes, not weights or permitted regressions.</p></details>
         </>}
         {section==='constraints'&&<>
           <SectionIntro title="What must stay true?" description="Required guardrails block candidates that fail. Track-only rules record a tradeoff."/>
           <div className="ge-selected-constraints">{form.constraints.map(constraint=><ConstraintFields key={constraint.id} constraint={constraint} validate={attempted} onChange={patch=>updateConstraint(constraint.id,patch)} onRemove={()=>update({constraints:form.constraints.filter(item=>item.id!==constraint.id)})}/>)}{!form.constraints.length&&<div className="ge-empty"><ShieldCheck size={24}/><p>No guardrails selected.</p></div>}</div>
           <div className="ge-subsection-head"><details className="ge-guardrail-picker"><summary><Plus size={16}/><span>Add guardrails</span><CaretDown size={14}/></summary><div className="ge-constraint-presets">{CONSTRAINT_PRESETS.map(preset=>{const chosen=form.constraints.some(item=>item.id===preset.id);return <button type="button" key={preset.id} className={chosen?'selected':''} aria-pressed={chosen} onClick={()=>toggleConstraint(preset)}>{chosen?<Check size={14}/>:<Plus size={14}/>}<span>{preset.label}</span></button>;})}</div></details><Button type="button" variant="ghost" icon={Plus} className="ge-compact-button" onClick={addCustomConstraint}>Custom rule</Button></div>
           <p className="ge-inline-note"><Lock size={16}/>Rules stay fixed for comparable results.</p>
         </>}
         {section==='stops'&&<>
           <SectionIntro title="Keep the search bounded" description="Any enabled limit stops new trials. Existing trials can finish."/>
           <div className="ge-budget-card"><Coins size={22}/><div><h4>Experiment budget</h4><p>Shared across all agents.</p></div><label className="ge-budget-input"><span>$</span><input type="number" min="0.01" step="0.01" value={form.stop.budgetUsd} aria-label="Experiment budget in USD" aria-invalid={budgetInvalid||undefined} onChange={e=>updateStop({budgetUsd:e.target.value})}/></label></div><FieldError>{budgetInvalid?'Set a budget greater than $0.':null}</FieldError>
           <div className="ge-stop-options">
             <OptionalLimit validate={attempted} title="Iteration limit" inputLabel="Maximum iterations" description="Total trials across all agents." enabled={form.stop.maxIterations!=null} onToggle={enabled=>updateStop({maxIterations:enabled?32:null})} value={form.stop.maxIterations} onChange={value=>updateStop({maxIterations:value})} suffix="trials" defaultPlaceholder="32"/>
             <OptionalLimit validate={attempted} title="Time limit" inputLabel="Maximum duration" description="Time since the search started." enabled={form.stop.maxMinutes!=null} onToggle={enabled=>updateStop({maxMinutes:enabled?60:null})} value={form.stop.maxMinutes} onChange={value=>updateStop({maxMinutes:value})} suffix="minutes" step="any" defaultPlaceholder="60"/>
             <OptionalLimit validate={attempted} title="Plateau limit" inputLabel="Stop on a plateau" description="Completed trials without improvement." enabled={form.stop.plateauTrials!=null} onToggle={enabled=>updateStop({plateauTrials:enabled?10:null})} value={form.stop.plateauTrials} onChange={value=>updateStop({plateauTrials:value})} suffix="trials" defaultPlaceholder="10"/>
             <div className={`ge-stop-row ${form.stop.stopOnTarget?'enabled':''}`}><label className="ge-toggle-label"><input type="checkbox" aria-label="Stop at primary target" checked={form.stop.stopOnTarget} onChange={e=>updateStop({stopOnTarget:e.target.checked})}/><span><strong>Primary target reached</strong><small>Stop when an eligible result meets the target.</small></span></label><span className="ge-target-summary">{primary?formatObjectiveTarget(primary):'Choose a primary goal'}</span>{attempted&&form.stop.stopOnTarget&&primary?.target==null&&<FieldError>Add a primary target in Goals, or turn this limit off.</FieldError>}</div>
           </div>
           <p className="ge-inline-note"><Info size={16}/>{normalized.stop.maxIterations==null?'The iteration cap is optional. Your budget still applies.':'Each admitted trial counts once. Retries share its slot.'}</p>
         </>}
         {section==='swarm'&&<>
           <SectionIntro title="Choose how agents explore" description="Every agent shares the same goals, guardrails, and budget."/>
           <div className="ge-swarm-modes">{[{id:'solo',icon:Target,title:'Single agent',description:'One trial at a time.'},{id:'parallel',icon:UsersThree,title:'Parallel explorers',description:'Compete against a shared best result.'},{id:'islands',icon:GitBranch,title:'Diverse islands',description:'Explore separate branches.'}].map(mode=>{const Icon=mode.icon;return <button key={mode.id} type="button" className={form.swarm.mode===mode.id?'selected':''} aria-pressed={form.swarm.mode===mode.id} onClick={()=>changeMode(mode.id)}><Icon size={22}/><div><strong>{mode.title}</strong><p>{mode.description}</p></div><span>{form.swarm.mode===mode.id?<CheckCircle size={17} weight="fill"/>:<span className="ge-radio-ring"/>}</span></button>;})}</div>
           <div className="ge-two-fields ge-swarm-counts"><label className="ge-field"><span>Agents</span><input type="number" aria-label="Number of agents" aria-invalid={agentsInvalid||undefined} min={form.swarm.mode==='islands'?2:1} max="16" step="1" disabled={form.swarm.mode==='solo'} value={form.swarm.agents} onChange={e=>{const agents=e.target.value;updateSwarm({agents,maxInFlight:agents!==''?Math.min(Number(form.swarm.maxInFlight),Number(agents)):form.swarm.maxInFlight});}}/><FieldError>{agentsInvalid?`Choose ${form.swarm.mode==='islands'?'2':'1'}–16 agents.`:null}</FieldError></label><label className="ge-field"><span>Concurrent trials</span><input type="number" aria-label="Maximum concurrent trials" aria-invalid={concurrencyInvalid||undefined} min="1" max={form.swarm.agents} step="1" disabled={form.swarm.mode==='solo'} value={form.swarm.maxInFlight} onChange={e=>updateSwarm({maxInFlight:e.target.value})}/><FieldError>{concurrencyInvalid?'Use 1 to the number of agents.':null}</FieldError></label></div>
           <label className="ge-field"><span>Search strategy</span><Select value={form.swarm.strategy} onChange={e=>updateSwarm({strategy:e.target.value})}><option value="hill-climb">Hill climbing</option><option value="evolutionary">Evolutionary search</option><option value="diverse-islands">Diverse islands</option></Select></label>
           <details className="ge-help-details"><summary><UsersThree size={16}/><span>Agent roles & evaluation</span><CaretDown size={14}/></summary><dl className="ge-role-map"><div><dt>Propose & implement</dt><dd>Create candidate changes within the allowed scope.</dd></div><div><dt>Evaluate & check</dt><dd>Run the fixed evaluation and required guardrails.</dd></div><div><dt>Critique</dt><dd>Explain results and suggest the next experiment.</dd></div></dl><p>Search agents cannot rewrite scoring rules or inspect the sealed holdout. This prototype simulates agent execution and results.</p></details>
         </>}
       </div></div>
       <aside className={`ge-summary ${summaryOpen?'expanded':''}`}><button type="button" className="ge-mobile-summary-toggle" onClick={()=>setSummaryOpen(value=>!value)} aria-expanded={summaryOpen} aria-controls={`${id}-summary`}><span>Review setup <small>{form.objectives.length} goal{form.objectives.length===1?'':'s'} · ${Number.isFinite(normalized.stop.budgetUsd)?normalized.stop.budgetUsd.toFixed(2):'—'}</small></span><CaretDown size={16}/></button><div className="ge-summary-inner" id={`${id}-summary`}><span className="ge-summary-label">AT A GLANCE</span><h3>{form.name||'New experiment'}</h3><ol className="ge-summary-goals" aria-label="Goal priority order">{normalized.objectives.length?normalized.objectives.map((goal,index)=><li key={goal.id}><span className="ge-summary-rank">{goalPriorityLabel(index)}</span><strong>{goal.label||'Custom goal'}</strong><small>{goal.direction==='maximize'?'Maximize':'Minimize'}{goal.target!=null?` · ${formatObjectiveTarget(goal)}`:''}</small></li>):<li className="ge-summary-empty">No goal selected</li>}</ol><dl className="ge-summary-facts"><div><dt>Selection</dt><dd>{rule?.label}</dd></div><div><dt>Required guardrails</dt><dd>{hardCount}</dd></div>{normalized.constraints.length>hardCount&&<div><dt>Tracked rules</dt><dd>{normalized.constraints.length-hardCount}</dd></div>}<div><dt>Agents / concurrent</dt><dd>{normalized.swarm.agents||'—'} / {normalized.swarm.maxInFlight||'—'}</dd></div><div><dt>Budget</dt><dd>${Number.isFinite(normalized.stop.budgetUsd)?normalized.stop.budgetUsd.toFixed(2):'—'}</dd></div></dl><div className="ge-summary-stops"><strong>Limits</strong>{stopSummary.map(text=><span key={text}>{text}</span>)}</div>{campaign&&<p className="ge-summary-note"><Lock size={14}/>Earlier evidence stays preserved.</p>}</div></aside>
     </div>
     <footer className="ge-footer"><span className="ge-footer-context">{form.objectives.length} goal{form.objectives.length===1?'':'s'} · {hardCount} required check{hardCount===1?'':'s'}</span><div><Button type="button" variant="secondary" className="ge-button" disabled={saving} onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" className="ge-button ge-primary" loading={saving} icon={campaign?Check:Plus}>{campaign?'Save changes':'Create experiment'}</Button></div></footer>
   </form>
 </dialog>;
}

function OptionalLimit({title,inputLabel,description,enabled,onToggle,value,onChange,suffix,step='1',defaultPlaceholder,validate}){
 const invalid=validate&&enabled&&(value===''||!Number.isFinite(Number(value))||Number(value)<=0||(step!=='any'&&!Number.isInteger(Number(value))));
 return <div className={`ge-stop-row ${enabled?'enabled':''}`}><label className="ge-toggle-label"><input type="checkbox" aria-label={`Enable ${title.toLowerCase()}`} checked={enabled} onChange={e=>onToggle(e.target.checked)}/><span><strong>{title}</strong><small>{description}</small></span></label><label className="ge-limit-input"><input type="number" aria-label={inputLabel} aria-invalid={invalid||undefined} disabled={!enabled} min={step==='any'?'0.01':'1'} step={step} value={value??''} onChange={e=>onChange(e.target.value)} placeholder={enabled?defaultPlaceholder:'No limit'}/><span>{suffix}</span><FieldError>{invalid?`Use a positive ${step==='any'?'number':'whole number'}.`:null}</FieldError></label></div>;
}

export default GoalEditor;
