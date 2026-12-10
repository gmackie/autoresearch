import React,{useState} from 'react';
import {Button} from '@cloudflare/kumo/components/button';
import {Plus} from '@phosphor-icons/react/dist/csr/Plus';
import {Flask} from '@phosphor-icons/react/dist/csr/Flask';
import {CaretDown} from '@phosphor-icons/react/dist/csr/CaretDown';
import {MagnifyingGlass} from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import {CheckCircle} from '@phosphor-icons/react/dist/csr/CheckCircle';
import {WarningCircle} from '@phosphor-icons/react/dist/csr/WarningCircle';
import {primaryObjective,formatMetric,improvement,improvementLabel,isActiveTrial,isMeasuredCampaign} from './research-engine.js';
import {money,niceDecision} from './model.js';

function Action({children,onClick,primary=false}){return <Button variant={primary?'primary':'secondary'} className={`app-btn ${primary?'primary':''}`} onClick={onClick}>{children}</Button>}
function ExperimentRow({campaign:c,onOpen}){
 const goal=primaryObjective(c),gain=improvement(c,c.bestPrimary),status=c.execution?.enabled?'running':c.status;
 return <button className="experiment-row" onClick={()=>onOpen(c.id)} aria-label={`Open ${c.name}`}>
  <span className="experiment-identity"><span className={`experiment-symbol mini-${c.icon||'context'}`}><Flask size={21}/></span><span><strong>{c.name}</strong><small>{c.project||'Research'} · {goal.label}</small></span></span>
  <span className="experiment-result"><strong>{formatMetric(c.bestPrimary,goal)}</strong><small className={gain>0?'green':gain<0?'red':'muted'}>{improvementLabel(c)}</small></span>
  <span className="experiment-trials"><strong>{c.iterations??0}<small> / {c.maxTrials??'∞'}</small></strong><span className="experiment-progress" aria-hidden="true"><i style={{width:`${c.maxTrials?Math.min(100,100*(c.iterations||0)/c.maxTrials):0}%`}}/></span></span>
  <span className="experiment-spend"><strong>{money(c.spent||0)}</strong><small>{Number.isFinite(c.budget)?`of ${money(c.budget)}`:'No spend cap'}</small></span>
  <span className="experiment-state"><span className={`tag tag-${status}`}><span className={`status-dot ${status==='running'?'pulse':''}`}/>{niceDecision(status)}</span></span>
 </button>;
}
function ExperimentTable({campaigns,onOpen,empty}){return <div className="experiment-table"><div className="experiment-table-head" aria-hidden="true"><span>Experiment</span><span>Best result</span><span>Trials</span><span>Spend</span><span>Status</span></div>{campaigns.length?campaigns.map(c=><ExperimentRow key={c.id} campaign={c} onOpen={onOpen}/>):<div className="workspace-empty"><Flask size={28}/><h3>No experiments found</h3><p>{empty||'Create an experiment to start exploring.'}</p></div>}</div>}

export function Dashboard({data,pending,onOpen,onNew,onReviews,onAll,onActivity,onMonitor}){
 const active=data.trials.filter(isActiveTrial).length,running=data.campaigns.filter(c=>c.execution?.enabled).length,total=data.campaigns.reduce((n,c)=>n+(c.spent||0),0);
 const hasMeasured=data.campaigns.some(isMeasuredCampaign),externalCharges=data.campaigns.filter(isMeasuredCampaign).reduce((sum,c)=>sum+(c.spent||0),0);
 const ordered=[...data.campaigns].sort((a,b)=>Number(!!b.execution?.enabled)-Number(!!a.execution?.enabled));
 return <div className="workspace-view">
  <div className="page-head"><div><h1>Dashboard</h1><p>Your experiments, progress, and next decisions.</p></div><div className="page-actions">{onMonitor&&<Action onClick={onMonitor}>Watch live</Action>}<Action primary onClick={onNew}><Plus size={18}/> New experiment</Action></div></div>
  <div className="workspace-metrics">
   <button onClick={onAll}><span>Experiments</span><strong>{data.campaigns.length}</strong><small>{running} running</small></button>
   <div><span>Active trials</span><strong>{active}</strong><small>{active?'Agents at work':'Ready when you are'}</small></div>
   <button onClick={()=>onReviews()}><span>Needs review</span><strong className={pending.length?'workspace-orange':''}>{pending.length}</strong><small>{pending.length?'Inspect candidates':'All caught up'}</small></button>
   <div><span>{hasMeasured?'External charges':'Estimated spend'}</span><strong>{money(hasMeasured?externalCharges:total)}</strong><small>{hasMeasured?'Cloudflare compute unpriced':'Simulated trial costs'}</small></div>
  </div>
  <div className="dashboard-grid">
   <section className="panel dashboard-experiments"><div className="workspace-section-head"><div><h2>Experiments</h2><p>Open one to monitor the search.</p></div><button className="text-btn" onClick={onAll}>View all </button></div><ExperimentTable campaigns={ordered.slice(0,6)} onOpen={onOpen}/></section>
   <section className="panel dashboard-attention"><div className="workspace-section-head"><h2>Needs attention <span>{pending.length}</span></h2></div>{pending.length?pending.slice(0,3).map(t=><button className="dashboard-review" key={t.id} onClick={()=>onReviews(t.id)}><span className={`dashboard-review-kind ${t.critical?'red':''}`}>{t.critical?<WarningCircle size={16}/>:<CheckCircle size={16}/>} {t.critical?'Regression to inspect':t.holdout==='passed'?'Ready for review':'Holdout check needed'}</span><strong>{t.label}</strong><small>{data.campaigns.find(c=>c.id===t.campaign)?.name} · #{String(t.seq).padStart(3,'0')}</small><span className="dashboard-review-action">Review candidate </span></button>):<div className="workspace-empty"><CheckCircle size={28}/><h3>All caught up</h3><p>Candidates needing a decision appear here.</p></div>}</section>
  </div>
  <section className="panel dashboard-activity"><div className="workspace-section-head"><h2>Latest activity</h2><button className="text-btn" onClick={onActivity}>View activity </button></div>{data.events.slice(0,3).map(e=><button key={e.id} className="dashboard-event" onClick={()=>onOpen(e.campaign,e.trial)}><span className={`activity-icon ${e.type}`}>{['blocked','rejected'].includes(e.type)?<WarningCircle size={17}/>:<CheckCircle size={17}/>}</span><span><strong>{e.text}</strong><small>{e.detail}</small></span><time>{e.time}</time></button>)}</section>
 </div>;
}

export function ExperimentList({data,onOpen,onNew}){
 const [filter,setFilter]=useState('all'),[search,setSearch]=useState('');
 const rows=data.campaigns.filter(c=>(filter==='all'||c.status===filter)&&`${c.name} ${c.project} ${c.description}`.toLowerCase().includes(search.toLowerCase()));
 return <div className="workspace-view"><div className="page-head"><div><h1>Experiments</h1><p>Set a goal, explore changes, and keep what improves.</p></div><Action primary onClick={onNew}><Plus size={18}/> New experiment</Action></div>
  <div className="experiment-list-toolbar"><div className="segmented" aria-label="Filter experiments">{[['all','All'],['running','Running'],['paused','Paused'],['review','In review'],['completed','Completed']].map(([id,label])=><button key={id} aria-pressed={filter===id} className={filter===id?'active':''} onClick={()=>setFilter(id)}>{label}<span>{id==='all'?data.campaigns.length:data.campaigns.filter(c=>c.status===id).length}</span></button>)}</div><label className="search-field"><MagnifyingGlass size={18}/><input aria-label="Search experiments" placeholder="Search experiments…" value={search} onChange={e=>setSearch(e.target.value)}/></label></div>
  <section className="panel"><ExperimentTable campaigns={rows} onOpen={onOpen} empty="Try another search or filter."/>{!rows.length&&<div className="workspace-clear"><Action onClick={()=>{setFilter('all');setSearch('');}}>Clear filters</Action></div>}</section>
 </div>;
}

export function ExperimentNavigation({campaign,campaigns,view,onNavigate,onChange}){
 const active=view==='evaluations'?'campaigns':view;
 return <section className="experiment-navigation" aria-label="Experiment workspace">
  <label className="experiment-picker"><span>Experiment</span><select aria-label="Selected experiment" value={campaign.id} onChange={e=>onChange(e.target.value)}>{campaigns.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><CaretDown size={16} aria-hidden="true"/></label>
  <nav aria-label="Experiment views">{[['live','Monitor'],['statistics','Results'],['campaigns','Candidates']].map(([id,label])=><a href={`#${id}/${campaign.id}`} key={id} aria-current={active===id?'page':undefined} className={active===id?'active':''} onClick={e=>{e.preventDefault();onNavigate(id,campaign.id);}}>{label}</a>)}</nav>
 </section>;
}
