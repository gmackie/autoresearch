import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {Button} from '@cloudflare/kumo/components/button';
import {ChartBar} from '@phosphor-icons/react/dist/csr/ChartBar';
import {ChartScatter} from '@phosphor-icons/react/dist/csr/ChartScatter';
import {CheckCircle} from '@phosphor-icons/react/dist/csr/CheckCircle';
import {Clock} from '@phosphor-icons/react/dist/csr/Clock';
import {Database} from '@phosphor-icons/react/dist/csr/Database';
import {Download} from '@phosphor-icons/react/dist/csr/Download';
import {Info} from '@phosphor-icons/react/dist/csr/Info';
import {Lock} from '@phosphor-icons/react/dist/csr/Lock';
import {WarningCircle} from '@phosphor-icons/react/dist/csr/WarningCircle';
import {Waveform} from '@phosphor-icons/react/dist/csr/Waveform';
import { METRICS, STATISTICS_SOURCES, baselineValue, bestTrial, constraintResult, eligible, finite, formatMetric, mean, matchedPairs, metricValue, pairedSummary, paretoFront, primaryObjective, stageEvidence, trialCsv, variance } from './statistics.js';
import {goalPriorityLabel,orderGoalObjectives} from './goal-catalog.js';
import {explainObjectiveComparison,isCompletedTrial} from './research-engine.js';
import './statistics.css';

function useChartWidth() {
  const ref = useRef(null), [width, setWidth] = useState(540);
  useEffect(() => {
    if (!ref.current) return;
    const measure = () => setWidth(Math.max(260, ref.current?.getBoundingClientRect().width || 540));
    measure();
    const observer = new ResizeObserver(measure); observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}
function Pill({ children, kind = 'neutral' }) { return <span className={`stat-pill stat-pill-${kind}`}>{children}</span>; }
function Header({ icon: Icon, title, description, action }) { return <div className="stat-panel-head"><div><h2>{Icon && <Icon size={18}/>} {title}</h2>{description && <p>{description}</p>}</div>{action}</div>; }
function NoEvidence({ title, children }) { return <div className="stat-empty"><ChartBar size={29}/><h3>{title}</h3><p>{children}</p></div>; }
function bounds(values, { zero = false } = {}) {
  const min = Math.min(...values, ...(zero ? [0] : [])), max = Math.max(...values, ...(zero ? [0] : []));
  const padding = Math.max((max - min) * .12, Math.abs(max) * .025, .01);
  return [min - padding, max + padding];
}
const shortTick = number => Math.abs(number) >= 1000 ? `${(number / 1000).toFixed(1)}k` : Math.abs(number) >= 10 ? number.toFixed(0) : number.toFixed(Math.abs(number) < 1 ? 2 : 1);

function PairedDistribution({ summary, objective }) {
  const [ref, width] = useChartWidth();
  const height = 215, left = 31, right = 16, top = 22, bottom = height - 38;
  const data = summary.distribution;
  const [lo, hi] = bounds([...(data.length ? data : [0]), ...(summary.interval || [])], { zero: true });
  const x = value => left + (value - lo) / (hi - lo) * (width - left - right);
  const count = width < 360 ? 14 : 22;
  const bins = Array.from({ length: count }, (_, index) => ({ min: lo + index / count * (hi - lo), max: lo + (index + 1) / count * (hi - lo), n: 0 }));
  data.forEach(value => { bins[Math.min(count - 1, Math.max(0, Math.floor((value - lo) / (hi - lo) * count)))].n++; });
  const maxCount = Math.max(1, ...bins.map(bin => bin.n));
  const ticks = Array.from({ length: 5 }, (_, index) => lo + index / 4 * (hi - lo));
  return <div ref={ref} className="stat-plot-wrap"><svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} role="img" aria-label={`Bootstrap distribution of the mean paired ${objective.label} change. ${summary.n} matched cases, mean ${formatMetric(summary.mean, objective)}, exploratory 95 percent interval ${summary.interval?.map(value => formatMetric(value, objective)).join(' to ')}.`}>
    {[.5, 1].map(fraction => <line key={fraction} x1={left} x2={width-right} y1={bottom - fraction * (bottom-top)} y2={bottom - fraction * (bottom-top)} className="stat-grid-line"/>)}
    {bins.map((bin,index) => <rect key={index} x={x(bin.min)+1} y={bottom-bin.n/maxCount*(bottom-top-25)} width={Math.max(1,x(bin.max)-x(bin.min)-2)} height={bin.n/maxCount*(bottom-top-25)} rx="2" className="stat-hist-bar"><title>{`${shortTick(bin.min)} to ${shortTick(bin.max)}: ${bin.n} resamples`}</title></rect>)}
    <line x1={x(0)} x2={x(0)} y1={top} y2={bottom} className="stat-zero-line"/>
    <text x={Math.min(width-40,Math.max(40,x(0)))} y={top-6} className="stat-axis" textAnchor="middle">No change</text>
    <line x1={x(summary.mean)} x2={x(summary.mean)} y1={top+18} y2={bottom} className="stat-estimate-line"/>
    {summary.interval && <g><line x1={x(summary.interval[0])} x2={x(summary.interval[1])} y1={top+15} y2={top+15} className="stat-interval-line"/><line x1={x(summary.interval[0])} x2={x(summary.interval[0])} y1={top+10} y2={top+20} className="stat-interval-line"/><line x1={x(summary.interval[1])} x2={x(summary.interval[1])} y1={top+10} y2={top+20} className="stat-interval-line"/><circle cx={x(summary.mean)} cy={top+15} r="4" fill="var(--orange,#ed7625)"/></g>}
    <line x1={left} x2={width-right} y1={bottom} y2={bottom} className="stat-grid-line"/>
    {ticks.map((tick,index) => <text key={index} x={x(tick)} y={bottom+18} className="stat-axis" textAnchor="middle">{shortTick(tick)}</text>)}
    <text x={(left+width-right)/2} y={height-3} className="stat-axis-title" textAnchor="middle">Candidate − baseline · {objective.unit}</text>
  </svg><div className="stat-chart-caption"><span><i className="stat-legend-orange"/> Bootstrap mean differences</span><span>{summary.resamples.toLocaleString()} resamples</span></div></div>;
}

function ParetoPlot({ trials, xObjective, yObjective, onSelect, selectedId }) {
  const [ref,width] = useChartWidth(), id = useId();
  const xMetric=xObjective.metric;
  const dimensions = [xObjective,yObjective];
  const points = trials.filter(trial => finite(metricValue(trial,xMetric)) && finite(metricValue(trial,yObjective.metric)));
  const frontier = paretoFront(points, dimensions).sort((a,b)=>metricValue(a,xMetric)-metricValue(b,xMetric));
  const frontierIds = new Set(frontier.map(trial=>trial.id));
  const height = 240, left = 44, right = 22, top = 20, bottom = height-48;
  const [xMin,xMax] = bounds(points.length ? points.map(trial=>metricValue(trial,xMetric)) : [0,1]);
  const [yMin,yMax] = bounds(points.length ? points.map(trial=>metricValue(trial,yObjective.metric)) : [0,1]);
  const x = value=>left+(value-xMin)/(xMax-xMin)*(width-left-right), y=value=>bottom-(value-yMin)/(yMax-yMin)*(bottom-top);
  const xTicks=Array.from({length:4},(_,i)=>xMin+i/3*(xMax-xMin)), yTicks=Array.from({length:4},(_,i)=>yMin+i/3*(yMax-yMin));
  if(!points.length) return <NoEvidence title="This trade-off is not measured yet">Provide both {xObjective.label.toLowerCase()} and {yObjective.label.toLowerCase()} for a completed candidate to populate this chart.</NoEvidence>;
  return <div ref={ref} className="stat-plot-wrap"><svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-labelledby={`pareto-${id}`}><title id={`pareto-${id}`}>{`${yObjective.label} versus ${xObjective.label}. Eligible non-dominated candidates are orange. Blocked candidates do not enter the frontier.`}</title>
    {yTicks.map((tick,i)=><g key={i}><line x1={left} x2={width-right} y1={y(tick)} y2={y(tick)} className="stat-grid-line"/><text x={left-9} y={y(tick)+4} textAnchor="end" className="stat-axis">{shortTick(tick)}</text></g>)}
    <text x={left} y={12} className="stat-axis-title">{yObjective.label} · {yObjective.direction === 'minimize'?'lower':'higher'} is better</text>
    {frontier.length>1&&<polyline points={frontier.map(trial=>`${x(metricValue(trial,xMetric))},${y(metricValue(trial,yObjective.metric))}`).join(' ')} className="stat-frontier-line"/>}
    {points.map(trial=>{const active=selectedId===trial.id, blocked=!eligible(trial), front=frontierIds.has(trial.id);const cx=x(metricValue(trial,xMetric)),cy=y(metricValue(trial,yObjective.metric));return <g key={trial.id} role="button" tabIndex={0} className="stat-point" aria-label={`Candidate ${trial.seq}: ${xObjective.label} ${formatMetric(metricValue(trial,xMetric),xObjective)}, ${yObjective.label} ${formatMetric(metricValue(trial,yObjective.metric),yObjective)}${blocked?', blocked':front?', on Pareto frontier':''}`} onClick={()=>onSelect(trial.id)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onSelect(trial.id);}}}><title>{`${trial.label} · ${blocked?'Blocked':front?'Pareto frontier':'Dominated'}`}</title><circle cx={cx} cy={cy} r="10" fill="transparent"/>{active&&<circle cx={cx} cy={cy} r="8" className="stat-point-ring"/>}<circle cx={cx} cy={cy} r={front?4.8:4} className={blocked?'stat-point-blocked':front?'stat-point-front':'stat-point-dominated'}/>{blocked&&<path d={`M${cx-2},${cy-2}l4,4m0,-4l-4,4`} stroke="#a75c57" strokeWidth="1.2"/>}</g>;})}
    {xTicks.map((tick,i)=><text key={i} x={x(tick)} y={bottom+19} textAnchor="middle" className="stat-axis">{xMetric==='cost_usd'?'$':''}{shortTick(tick)}</text>)}
    <text x={(left+width-right)/2} y={height-7} textAnchor="middle" className="stat-axis-title">{xObjective.label} ({xObjective.unit}) · {xObjective.direction==='minimize'?'lower':'higher'} is better</text>
  </svg><div className="stat-chart-caption"><span><i className="stat-legend-orange"/>{frontier.length} on frontier</span><span><i className="stat-legend-gray"/>Other candidates</span><span><i className="stat-legend-red"/>Blocked</span></div></div>;
}

function ReplicateSummary({ replicates, objective }) {
  const center=mean(replicates), spread=variance(replicates);
  return <div className="stat-replicate-summary"><div><span>Recorded reruns</span><strong>{replicates.length || '—'}</strong></div><div><span>Mean</span><strong>{formatMetric(center,objective)}</strong></div><div><span>Std. deviation</span><strong>{formatMetric(spread==null?null:Math.sqrt(spread),objective)}</strong></div><p>{replicates.length>1?'Variation across recorded run aggregates. These are not additional independent test cases.':'Repeated execution measurements have not been provided for this candidate.'}</p></div>;
}

function rankedValue(value,goal){
  if(!finite(value))return '—';
  const number=new Intl.NumberFormat('en-US',{maximumSignificantDigits:17}).format(value);
  return goal.unit==='USD'?`$${number}`:goal.unit==='ms'?`${number} ms`:number;
}

function comparisonFor(campaign,objectives,selected,trials){
  const recorded=selected?.selectionDecision;
  const referenceId=recorded?.referenceId||selected?.parent||'baseline';
  const reference=referenceId==='baseline'?{id:'baseline',metrics:Object.fromEntries(objectives.map(goal=>[goal.metric,baselineValue(campaign,trials,goal)]))}:trials.find(trial=>trial.id===referenceId);
  const comparison=recorded||(selected&&reference?explainObjectiveComparison(campaign,selected,reference):null);
  const completed=!!selected&&isCompletedTrial(selected),ended=['failed','cancelled'].includes(selected?.phase);
  const referenceLabel=referenceId==='baseline'?'baseline':reference?`trial #${String(reference.seq).padStart(3,'0')}`:referenceId;
  const reason=!selected?'Run a trial from Monitor to compare its results.':ended?'This trial ended without a completed evaluation.':!completed?'Evaluation is in progress. The result will appear when scoring finishes.':comparison?.reason||'The reference is unavailable. A selection decision cannot be reconstructed.';
  const decisive=completed&&comparison?.decisiveRank;
  const label=!selected?'No result yet':ended?(selected.phase==='cancelled'?'Cancelled':'Failed'):!completed?'In progress':comparison?.outcome==='blocked'?'Blocked by guardrails':comparison?.outcome==='missing'?'Missing measurements':selected.decision==='approved'?'Review approved':selected.decision==='review'?'Awaiting review':selected.decision==='rejected'?'Review rejected':selected.decision==='kept'?'Kept':selected.decision==='discarded'?'Discarded':decisive?`${goalPriorityLabel(decisive-1)} decides`:'Evaluated';
  const tone=completed&&['kept','approved'].includes(selected?.decision)?'green':ended||completed&&['blocked','worse'].includes(comparison?.outcome)||selected?.decision==='rejected'?'red':'neutral';
  return{recorded,reference,referenceId,referenceLabel,comparison,completed,ended,reason,decisive,label,tone};
}

function RankedObjectiveComparison({campaign,objectives,selected,decision}){
  const [exact,setExact]=useState(false);
  const {comparison,completed,ended,decisive,reference,referenceLabel,recorded}=decision;
  const strategy=campaign.selectionStrategy||'single';
  const rule=strategy==='lexicographic'?'Compare in order. A later goal decides only when every earlier value ties exactly.':strategy==='pareto'?'All goals define dominance. Keep tradeoffs that no eligible alternative dominates.':'Only the primary goal selects candidates; additional goals are tracked.';
  return <section className="stat-panel stat-priorities-panel" aria-label="Ranked objective comparison">
    <Header title="Goal comparison" description={`Compared with ${referenceLabel}`} action={<button type="button" className="stat-text-action" aria-pressed={exact} onClick={()=>setExact(value=>!value)}>{exact?'Rounded values':'Exact values'}</button>}/>
    <div className="stat-priority-table"><table><thead><tr><th scope="col">Goal</th><th scope="col">Reference</th><th scope="col">Candidate</th><th scope="col">Role</th></tr></thead><tbody>{objectives.map((goal,index)=>{
      const row=comparison?.comparisons?.find(item=>item.metric===goal.metric);
      const candidateValue=row?row.candidateValue:metricValue(selected,goal.metric),referenceValue=row?row.referenceValue:metricValue(reference,goal.metric);
      const missing=!finite(candidateValue)||!finite(referenceValue),active=decisive===index+1;
      const role=ended?'Not evaluated':!completed?'Pending':strategy==='single'&&index>0?'Tracked':missing?'Missing':active?'Decisive':strategy==='lexicographic'&&decisive?(index+1<decisive?'Tied':'Not consulted'):row?.outcome==='better'?'Improved':row?.outcome==='worse'?'Worse':row?.outcome==='equal'?'Tied':'Measured';
      const distinguish=active&&candidateValue!==referenceValue&&formatMetric(candidateValue,goal)===formatMetric(referenceValue,goal);
      const display=value=>exact||distinguish?rankedValue(value,goal):formatMetric(value,goal);
      return <tr key={goal.metric} className={active?'stat-priority-decisive':''}><th scope="row"><span className="stat-priority-name">{goalPriorityLabel(index)}<small>{goal.direction==='minimize'?'↓ Minimize':'↑ Maximize'}</small></span><strong>{goal.label}<span className="stat-goal-unit"> · {goal.unit||'units'}</span></strong></th><td data-label="Reference" title={finite(referenceValue)?String(referenceValue):undefined}>{display(referenceValue)}</td><td data-label="Candidate" title={finite(candidateValue)?String(candidateValue):undefined}>{display(candidateValue)}</td><td><Pill kind={active?(comparison.outcome==='better'?'green':'red'):'neutral'}>{role}</Pill></td></tr>;
    })}</tbody></table></div>
    <details className="stat-inline-details"><summary>Comparison rule <span>{strategy==='lexicographic'?'Ordered priorities':strategy==='pareto'?'Pareto frontier':'Primary only'}</span></summary><p>{rule} Hard guardrails apply first. {recorded?'The values and deciding goal were saved when this trial settled.':'This is a current comparison with the stored parent, not a recorded historical verdict.'} Rounded display values do not change the selection.</p></details>
  </section>;
}

function PairedEvidence({summary,evidence,evidenceObjective,objective,stage}){
  return <section className="stat-panel"><Header icon={ChartBar} title="Case-level change" description="Candidate and baseline on the same cases." action={<Pill kind="orange">Exploratory</Pill>}/>{summary.n?<><div className="stat-paired-values"><div><span>Baseline</span><strong>{formatMetric(summary.baseline,evidenceObjective)}</strong></div><div><span>Candidate</span><strong>{formatMetric(summary.candidate,evidenceObjective)}</strong></div><div><span>Mean change</span><strong>{formatMetric(summary.mean,evidenceObjective,{signed:true})}</strong></div></div>{summary.interval?<><PairedDistribution summary={summary} objective={evidenceObjective}/><div className="stat-interval-caption"><span>95% bootstrap range</span><strong>{formatMetric(summary.interval[0],evidenceObjective,{signed:true})} to {formatMetric(summary.interval[1],evidenceObjective,{signed:true})}</strong></div></>:<div className="stat-inline-note"><Info size={17}/><p>An interval needs at least two distinct matched cases.</p></div>}<div className="stat-outcome-bar" aria-label={`${summary.improved} improved, ${summary.unchanged} unchanged, ${summary.regressed} regressed`}>{summary.improved>0&&<span className="improved" style={{flex:summary.improved}}/>}{summary.unchanged>0&&<span className="unchanged" style={{flex:summary.unchanged}}/>}{summary.regressed>0&&<span className="regressed" style={{flex:summary.regressed}}/>}</div><div className="stat-outcome-legend"><span><i className="stat-legend-green"/>{summary.improved} improved</span><span><i className="stat-legend-gray"/>{summary.unchanged} unchanged</span><span><i className="stat-legend-red"/>{summary.regressed} regressed</span></div></>:<NoEvidence title={finite(evidence.score)?'Case pairs unavailable':'No evidence for this split'}>{finite(evidence.score)?`Recorded ${objective.label.toLowerCase()}: ${formatMetric(evidence.score,objective)}. Add case-level data to inspect paired differences.`:stage==='development'?'This trial has not supplied matched case measurements.':'This evaluation split has not supplied measurements. Development results are kept separate.'}</NoEvidence>}<details className="stat-inline-details"><summary>How to read this range</summary><p>Calculated from supplied cases only. {summary.excluded||summary.duplicates?`${summary.excluded} invalid rows and ${summary.duplicates} duplicate IDs were excluded. `:''}{summary.n>1&&summary.variance===0?'Identical differences produce a zero-width range, which does not prove certainty. ':''}Adaptive selection and representative fixtures do not establish population-level confidence. This interval is not a significance gate.</p></details></section>;
}

function ResultTabs({value,onChange,id}){
  const tabs=[['summary','Summary'],['evidence','Evidence'],['history','Trial history']],refs=useRef([]);
  function keyDown(event,index){let next;if(event.key==='ArrowRight')next=(index+1)%tabs.length;else if(event.key==='ArrowLeft')next=(index+tabs.length-1)%tabs.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else return;event.preventDefault();onChange(tabs[next][0]);refs.current[next]?.focus();}
  return <div className="stat-view-tabs" role="tablist" aria-label="Result details">{tabs.map(([key,label],index)=><button key={key} ref={node=>{refs.current[index]=node;}} id={`${id}-tab-${key}`} type="button" role="tab" aria-controls={`${id}-panel-${key}`} aria-selected={value===key} tabIndex={value===key?0:-1} className={value===key?'active':''} onKeyDown={event=>keyDown(event,index)} onClick={()=>onChange(key)}>{label}</button>)}</div>;
}

export default function StatisticsWorkspace({ campaign, trials = [], live = {}, onTrial, onToast }) {
  const scopedTrials=useMemo(()=>trials.filter(trial=>!campaign?.id||!trial.campaign||trial.campaign===campaign.id),[trials,campaign?.id]);
  const objective=useMemo(()=>primaryObjective(campaign||{}),[campaign]);
  const objectives=useMemo(()=>orderGoalObjectives(campaign?.objectives?.length?campaign.objectives:[objective]),[campaign,objective]);
  const incumbent=useMemo(()=>campaign?bestTrial(scopedTrials,campaign):null,[scopedTrials,campaign]);
  const metricOptions=useMemo(()=>[...new Map([...objectives,...Object.entries(METRICS).map(([metric,detail])=>({...detail,metric}))].map(goal=>[goal.metric,goal])).values()].map(goal=>objectives.find(item=>item.metric===goal.metric)||goal),[objectives]);
  const [selectedId,setSelectedId]=useState(''),[stage,setStage]=useState('development'),[panel,setPanel]=useState('summary'),[xMetric,setXMetric]=useState('cost_usd'),[yMetric,setYMetric]=useState(objective.metric),[tableFilter,setTableFilter]=useState('all'),[methodsOpen,setMethodsOpen]=useState(false);
  const methodsRef=useRef(null),id=useId().replace(/:/g,'');
  const selected=scopedTrials.find(trial=>trial.id===selectedId)||incumbent||scopedTrials.at(-1);
  useEffect(()=>{setSelectedId('');setStage('development');setPanel('summary');setTableFilter('all');setXMetric(objectives[1]?.metric||(objective.metric==='cost_usd'?'p95_latency_ms':'cost_usd'));setYMetric(objective.metric);},[campaign?.id]);
  const yObjective=metricOptions.find(goal=>goal.metric===yMetric)||objective;
  const xObjective=metricOptions.find(goal=>goal.metric===xMetric&&goal.metric!==yObjective.metric)||metricOptions.find(goal=>goal.metric!==yObjective.metric);
  const baseline=baselineValue(campaign||{},scopedTrials,objective);
  const evidence=useMemo(()=>stageEvidence(selected,stage,objective),[selected,stage,objective]);
  const evidenceObjective=evidence.metric===objective.metric?objective:{...METRICS[evidence.metric],metric:evidence.metric,label:METRICS[evidence.metric]?.label||evidence.metric,unit:METRICS[evidence.metric]?.unit||'units',direction:METRICS[evidence.metric]?.direction||'maximize'};
  const summary=useMemo(()=>pairedSummary(evidence.rows,{scale:evidence.scale,direction:evidenceObjective.direction,seed:`${selected?.id||'none'}:${stage}`}),[evidence.rows,evidence.scale,evidenceObjective.direction,selected?.id,stage]);
  const totalSpend=finite(campaign?.spent)?campaign.spent:scopedTrials.reduce((total,trial)=>total+(metricValue(trial,'cost_usd')||0),0);
  const constraints=campaign?.constraints?.length?campaign.constraints:[{id:'critical',label:'No critical regressions',metric:'critical_regressions',operator:'=',value:0,severity:'hard'}];
  const constraintResults=constraints.map(constraint=>({...constraint,...constraintResult(selected,constraint)}));
  const tableRows=[...scopedTrials].reverse().filter(trial=>tableFilter==='all'||tableFilter==='eligible'&&eligible(trial)||tableFilter==='blocked'&&!eligible(trial));
  const decision=comparisonFor(campaign||{},objectives,selected,scopedTrials);
  const isRemote=live.mode==='live'||live.mode==='connected',connected=isRemote&&live.connected!==false;
  const choose=id=>setSelectedId(id);
  function exportCsv(){const blob=new Blob([trialCsv(campaign,scopedTrials,objective)],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=url;anchor.download=`autoresearch-${campaign.id}-statistics.csv`;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);onToast?.('Trial results exported.');}
  function openMethods(){setMethodsOpen(true);requestAnimationFrame(()=>methodsRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'}));}
  if(!campaign)return <NoEvidence title="Choose an experiment">Select an experiment to inspect its results.</NoEvidence>;
  return <div className="stat-workspace">
    <div className="stat-page-head"><div><h1>Results</h1><p>{campaign.name}</p></div><div className="stat-page-actions"><Button variant="secondary" onClick={openMethods} icon={Info}>Methods</Button><Button variant="secondary" onClick={exportCsv} icon={Download}>Export CSV</Button></div></div>
    <div className="stat-status-line"><span className={`stat-stream-state ${connected?'live':''}`}><Waveform size={16}/>{isRemote?connected?'Live':'Reconnecting':'Local demo'}</span><span>Simulated results</span><span>{scopedTrials.length} trial{scopedTrials.length===1?'':'s'} · {formatMetric(totalSpend,'cost_usd')} spent</span></div>
    <div className="stat-candidate-controls"><label htmlFor={`${id}-candidate`}>Candidate<select id={`${id}-candidate`} value={selected?.id||''} onChange={event=>choose(event.target.value)} aria-label="Statistics candidate">{!scopedTrials.length&&<option value="">No trials yet</option>}{[...scopedTrials].reverse().map(trial=><option key={trial.id} value={trial.id}>#{String(trial.seq).padStart(3,'0')} · {trial.label}{trial.id===incumbent?.id?' · Current best':''}</option>)}</select></label>{selected&&onTrial&&<Button variant="secondary" onClick={()=>onTrial(selected.id)}>Inspect candidate</Button>}</div>
    <section className={`stat-result-summary stat-result-${decision.tone}`} aria-label="Selected trial result"><div className="stat-result-reason"><div className="stat-result-labels"><Pill kind={decision.tone}>{decision.label}</Pill>{selected&&selected.id===incumbent?.id&&<span>Current best</span>}<span>{decision.recorded?'Recorded decision':selected?'Current comparison':'No completed evaluation'}</span></div><h2>{decision.reason}</h2>{selected&&<p>{decision.recorded?'At selection':'Compared now'} · vs. {decision.referenceLabel} · development results</p>}</div><div className="stat-result-value"><span>{objective.label}</span><strong>{formatMetric(metricValue(selected,objective.metric),objective)}</strong><small>Baseline {formatMetric(baseline,objective)}</small></div></section>
    <ResultTabs value={panel} onChange={setPanel} id={id}/>
    <div id={`${id}-panel-${panel}`} role="tabpanel" aria-labelledby={`${id}-tab-${panel}`} tabIndex={0} className="stat-tab-content">
    {panel==='summary'&&<div className="stat-summary-grid"><RankedObjectiveComparison campaign={campaign} objectives={objectives} selected={selected} decision={decision}/><section className="stat-panel"><Header icon={ChartScatter} title="Tradeoffs" description={objectives.length>2?'Two-metric projection of all candidates.':'Compare two measured goals.'}/><div className="stat-axis-controls"><label>Horizontal<select value={xObjective.metric} onChange={event=>setXMetric(event.target.value)} aria-label="Pareto horizontal metric">{metricOptions.filter(goal=>goal.metric!==yObjective.metric).map(goal=><option key={goal.metric} value={goal.metric}>{goal.label}</option>)}</select></label><label>Vertical<select value={yObjective.metric} onChange={event=>setYMetric(event.target.value)} aria-label="Pareto vertical metric">{metricOptions.map(goal=><option key={goal.metric} value={goal.metric}>{goal.label}</option>)}</select></label></div><ParetoPlot trials={scopedTrials} xObjective={xObjective} yObjective={yObjective} onSelect={choose} selectedId={selected?.id}/><details className="stat-inline-details"><summary>How to read the frontier</summary><p>Orange candidates are not beaten on both visible metrics. Failed or ineligible candidates cannot enter the frontier. {objectives.length>2?`The full ${objectives.length}-goal selection can differ from this projection. `:''}This chart does not change the experiment’s selection policy.</p></details></section></div>}
    {panel==='evidence'&&<><div className="stat-evidence-toolbar"><div className="stat-stage-tabs" role="group" aria-label="Evidence split">{[['development','Development'],['selection','Selection'],['holdout','Final holdout']].map(([value,label])=><button key={value} type="button" aria-pressed={stage===value} className={stage===value?'active':''} onClick={()=>setStage(value)}>{value==='holdout'&&<Lock size={13}/>} {label}</button>)}</div><span>{summary.n} matched case{summary.n===1?'':'s'}</span></div><div className="stat-evidence-context"><Database size={16}/><span>{stage==='development'?campaign.dataset:stage==='holdout'?[campaign.holdoutDataset||'Final holdout',campaign.holdoutVersion].filter(Boolean).join(' · '):'Independent selection evaluation'}</span></div><div className="stat-evidence-grid"><PairedEvidence summary={summary} evidence={evidence} evidenceObjective={evidenceObjective} objective={objective} stage={stage}/><div className="stat-evidence-side"><section className="stat-panel"><Header icon={CheckCircle} title="Guardrails" description="Fixed acceptance rules for this trial."/><div className="stat-constraints">{constraintResults.map(result=><div key={result.id}><span className={`stat-gate-symbol ${result.status}`}>{result.status==='met'?<CheckCircle size={18}/>:result.status==='violated'?<WarningCircle size={18}/>:<Clock size={18}/>}</span><span><strong>{result.label}</strong><small>{result.severity==='soft'?'Preference':'Required'}{finite(result.value)?` · measured ${result.value}`:''}</small></span><Pill kind={result.status==='met'?'green':result.status==='violated'?'red':'neutral'}>{result.status==='met'?'Passed':result.status==='violated'?'Failed':'Unmeasured'}</Pill></div>)}</div></section><section className="stat-panel"><Header icon={Waveform} title="Repeatability"/><ReplicateSummary replicates={evidence.replicates} objective={objective}/></section></div></div></>}
    {panel==='history'&&<section className="stat-panel stat-trials-panel"><Header title="Trial history" description="Choose a trial to inspect its decision." action={<div className="stat-table-filters" aria-label="Filter trial history">{[['all','All'],['eligible','Eligible'],['blocked','Excluded']].map(([value,label])=><button key={value} type="button" aria-pressed={tableFilter===value} className={tableFilter===value?'active':''} onClick={()=>setTableFilter(value)}>{label}</button>)}</div>}/><div className="stat-table-scroll"><table><thead><tr><th>Candidate</th>{objectives.map((goal,index)=><th key={goal.metric}><span className="stat-ledger-rank">{goalPriorityLabel(index)}</span>{goal.label}</th>)}{!objectives.some(goal=>goal.metric==='cost_usd')&&<th>Cost</th>}<th>Agent / island</th><th>Outcome</th><th>Case pairs</th></tr></thead><tbody>{tableRows.map(trial=><tr key={trial.id} className={trial.id===selected?.id?'stat-selected-row':''}><td><button type="button" className="stat-trial-link" onClick={()=>{choose(trial.id);setPanel('summary');}}><span>#{String(trial.seq).padStart(3,'0')}</span><strong>{trial.label}</strong></button></td>{objectives.map(goal=><td key={goal.metric} title={finite(metricValue(trial,goal.metric))?String(metricValue(trial,goal.metric)):undefined}>{formatMetric(metricValue(trial,goal.metric),goal)}</td>)}{!objectives.some(goal=>goal.metric==='cost_usd')&&<td>{formatMetric(metricValue(trial,'cost_usd'),'cost_usd')}</td>}<td>{trial.agentId||'Unassigned'}<small>{trial.islandId||'No island recorded'}</small></td><td><Pill kind={!eligible(trial)?(['running','queued','proposing','scoring','evaluating'].includes(trial.phase||trial.status)?'neutral':'red'):['kept','approved'].includes(trial.decision)?'green':'neutral'}>{['running','queued','proposing','scoring','evaluating'].includes(trial.phase||trial.status)?trial.phase||trial.status:trial.decision||'unscored'}</Pill>{trial.selectionDecision?.decisiveRank&&<small>{goalPriorityLabel(trial.selectionDecision.decisiveRank-1)} decided</small>}</td><td>{stageEvidence(trial,stage,objective).rows.length?matchedPairs(stageEvidence(trial,stage,objective).rows).pairs.length:'—'}</td></tr>)}</tbody></table>{!tableRows.length&&<NoEvidence title="No matching trials">{scopedTrials.length?'Try another outcome filter.':'Trials appear here when the experiment starts.'}</NoEvidence>}</div><div className="stat-table-footnote">Development metrics · case pairs use the {stage==='holdout'?'final holdout':stage} split.</div></section>}
    </div>
    <section className="stat-methods" ref={methodsRef}><button type="button" className="stat-methods-toggle" aria-expanded={methodsOpen} onClick={()=>setMethodsOpen(value=>!value)}><span><Info size={18}/><strong>Methods & sources</strong></span><span>{methodsOpen?'Hide':'Show'}</span></button>{methodsOpen&&<div className="stat-methods-body"><div className="stat-assumptions"><div><h3>Paired estimates</h3><p>Cases are joined by ID; each ID contributes once. The UI resamples paired differences with replacement and displays the 2.5th and 97.5th percentiles of 2,000 seeded resamples. Rerun variation is reported separately.</p></div><div><h3>Limits of the interval</h3><p>The interval does not adjust for adaptive selection, multiple comparisons, repeated peeking, task dependence, or a curated sample. More resamples do not create more observations. Independent units, clustering, stopping and multiplicity need a predefined confirmation plan.</p></div><div><h3>Search versus confirmation</h3><p>Development, selection and final holdout measurements remain separate. Sealed holdout results should not feed every search attempt. A budget or iteration stop does not establish that a selected candidate generalizes.</p></div></div><div className="stat-source-grid">{STATISTICS_SOURCES.map(source=><a href={source.url} target="_blank" rel="noreferrer" key={source.url}><span>{source.publisher}</span><h3>{source.label}</h3><p>{source.note}</p></a>)}</div></div>}</section>
  </div>;
}
