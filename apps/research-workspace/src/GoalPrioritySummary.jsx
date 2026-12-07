import React from 'react';
import {goalPriorityLabel,orderGoalObjectives} from './goal-catalog.js';
import {baselineValue,formatMetric,metricValue} from './research-engine.js';
import './goal-priorities.css';

const policyLabel={lexicographic:'In priority order',single:'Primary goal selects',pareto:'Pareto tradeoffs'};
const policyDescription={
  lexicographic:'A lower-priority goal decides only when every higher-priority metric ties.',
  single:'The primary goal selects candidates. Other goals are measured for context.',
  pareto:'A candidate joins the frontier when no eligible alternative is at least as good on every goal and better on one.',
};

export default function GoalPrioritySummary({campaign,trial,onConfigure,showSingle=false}){
  const goals=orderGoalObjectives(campaign?.objectives||[]);
  if(goals.length<(showSingle?1:2))return null;
  const policy=campaign.selectionStrategy||'single';
  const valueLabel=trial?'Trial result':campaign.bestTrialId?'Current best':'Baseline';
  return <section className="goal-priority-summary" aria-label={trial?'Trial goal results':'Ranked goals'}>
    <header>
      <h2>{trial?'Goal results':'Ranked goals'}</h2>
      <div className="goal-priority-actions"><span>{policyLabel[policy]||policyLabel.single}</span>{onConfigure&&<button type="button" onClick={onConfigure}>Edit goals</button>}</div>
    </header>
    <div className="goal-priority-column-labels" aria-hidden="true"><span>Priority</span><span>Goal</span><span>{valueLabel}</span></div>
    <ol className="goal-priority-grid">{goals.map((goal,index)=>{
      const value=trial?metricValue(trial,goal.metric):campaign.bestTrialId?campaign.bestMetrics?.[goal.metric]:baselineValue(campaign,goal.metric);
      return <li key={goal.id||goal.metric} className={`goal-priority-item goal-priority-${Math.min(index,3)}`}>
        <div className="goal-priority-rank"><span>{index+1}</span><strong>{goalPriorityLabel(index)}</strong></div>
        <div className="goal-priority-name"><h3>{goal.label}</h3><span aria-label={goal.direction==='minimize'?'Minimize':'Maximize'}>{goal.direction==='minimize'?'↓ Minimize':'↑ Maximize'}</span></div>
        <div className="goal-priority-value"><span>{valueLabel}</span><strong>{formatMetric(value,goal)}</strong></div>
      </li>;
    })}</ol>
    <details className="goal-priority-details"><summary>How goals are compared</summary><p>{policyDescription[policy]||policyDescription.single}</p><dl>{goals.map((goal,index)=><div key={goal.id||goal.metric}><dt>{goalPriorityLabel(index)} · {goal.label}</dt><dd><code>{goal.metric}</code><span>{goal.target!=null?`Target ${goal.direction==='minimize'?'≤':'≥'} ${formatMetric(Number(goal.target),goal)}`:'No target set'}</span></dd></div>)}</dl></details>
  </section>;
}

export function SelectionDecisionNote({trial}){
  const decision=trial?.selectionDecision;
  if(!decision?.reason)return null;
  return <div className={`goal-selection-note goal-selection-${decision.outcome||'equal'}`}>
    <strong>{decision.decisiveRank?`${goalPriorityLabel(decision.decisiveRank-1)} goal decided`:'Selection result'}</strong>
    <p>{decision.reason}</p>
  </div>;
}
