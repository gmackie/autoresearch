import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Flask} from '@phosphor-icons/react/dist/csr/Flask';
import {ArrowClockwise} from '@phosphor-icons/react/dist/csr/ArrowClockwise';
import {CaretRight} from '@phosphor-icons/react/dist/csr/CaretRight';
import {MagnifyingGlass} from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import {WarningCircle} from '@phosphor-icons/react/dist/csr/WarningCircle';
import {Clock} from '@phosphor-icons/react/dist/csr/Clock';
import {requestRuntime} from './runtime-client.js';
import {mergeRepositoryIndex,monitorRows,monitorSummary,monitorRecentActivity,monitorRelativeAge,monitorStatusLabel,monitorIsRunning,monitorNeedsAttention,monitorProgress} from './monitor-model.js';
import './monitor.css';

const EMPTY_INDEX={scope:null,runs:[],lastReadAt:null,status:'waiting',error:null};
const TERMINAL=new Set(['completed','sealed','approved','delivered','validated','stopped']);
const stages=['Inputs','Baseline','Search','Validate','Handoff'];
const currency=value=>typeof value==='number'&&Number.isFinite(value)?'$'+value.toFixed(2):'Unpriced';
const formatValue=value=>typeof value==='number'&&Number.isFinite(value)?new Intl.NumberFormat('en-US',{maximumFractionDigits:4}).format(value):'Not measured';
const short=(value,length=50)=>typeof value==='string'?(value.length>length?value.slice(0,length)+'…':value):'';
const safeTime=value=>typeof value==='number'&&Number.isFinite(value)&&value>0?new Date(value).toLocaleTimeString([],{hour:'numeric',minute:'2-digit',second:'2-digit'}):'Not reported';

/**
 * One workspace WebSocket is the global event signal. Its committed cursor
 * advances on campaign and repository projections. A bounded authorized
 * repository-index read supplies summary rows. Detailed run views keep their
 * own scoped stream and evidence retrieval.
 */
export function useRepositoryMonitorIndex(workspace){
  const scope=workspace?.workspace?.id||null;
  const selection=workspace?.selection||null;
  const available=workspace?.available===true;
  const [value,setValue]=useState(EMPTY_INDEX);
  const refreshRef=useRef(null),wakeRef=useRef(null),lastWake=useRef(0);
  useEffect(()=>{
    let active=true,inFlight=false,dirty=false,controller=null;
    const refresh=async()=>{
      if(!active||!available||!scope)return;
      if(inFlight){dirty=true;return;}
      inFlight=true;controller=new AbortController();
      setValue(v=>v.scope===scope?{...v,status:v.lastReadAt?'refreshing':'loading'}:v);
      try{
        const result=await requestRuntime('/repository/runs',null,controller.signal,selection);
        if(!active)return;
        if(!Array.isArray(result?.runs))throw new Error('Repository index is missing its run list.');
        setValue(v=>({scope,runs:mergeRepositoryIndex(v.scope===scope?v.runs:[],result.runs),lastReadAt:Date.now(),status:'ready',error:null}));
      }catch(error){
        if(active&&error.name!=='AbortError')setValue(v=>v.scope===scope?{...v,status:'stale',error:error.message}:v);
      }finally{
        inFlight=false;controller=null;
        if(active&&dirty){dirty=false;Promise.resolve().then(refresh);}
      }
    };
    refreshRef.current=refresh;
    setValue({...EMPTY_INDEX,scope});
    if(available&&scope)void refresh();
    const timer=setInterval(()=>{if(typeof document==='undefined'||document.visibilityState!=='hidden')void refresh();},15000);
    const onVisible=()=>{if(document.visibilityState==='visible')void refresh();};
    if(typeof document!=='undefined')document.addEventListener('visibilitychange',onVisible);
    return()=>{
      active=false;controller?.abort();clearInterval(timer);
      if(typeof document!=='undefined')document.removeEventListener('visibilitychange',onVisible);
      if(refreshRef.current===refresh)refreshRef.current=null;
    };
  },[scope,selection,available]);
  useEffect(()=>{
    if(!scope||!available||!workspace?.cursor||wakeRef.current)return;
    const delay=Math.max(350,1500-(Date.now()-lastWake.current));
    wakeRef.current=setTimeout(()=>{
      wakeRef.current=null;lastWake.current=Date.now();void refreshRef.current?.();
    },delay);
  },[scope,available,workspace?.cursor]);
  useEffect(()=>{if(workspace?.status==='connected'&&scope&&available)void refreshRef.current?.();},[workspace?.status,scope,available]);
  useEffect(()=>()=>{if(wakeRef.current)clearTimeout(wakeRef.current);},[scope]);
  return {...(value.scope===scope?value:{...EMPTY_INDEX,scope}),refresh:()=>refreshRef.current?.()};
}
function SourceLabel({row}){
  const label=row.sourceKind==='simulation'?'Simulation':row.kind==='repository'?'Measured code':'Measured retrieval';
  return <span className={'monitor-source '+(row.sourceKind==='simulation'?'is-demo':'is-measured')}>{label}</span>;
}
function Status({row}){
  const state=monitorNeedsAttention(row)?'is-alert':monitorIsRunning(row)?'is-running':TERMINAL.has(row.status)?'is-done':'is-idle';
  return <span className={'monitor-status '+state}><i/>{monitorStatusLabel(row.status)}</span>;
}
function StageTrack({row}){
  const phases=row.kind==='repository'?stages:['Propose','Run','Score','Compare','Decide'];
  const last=row.activeTrials?.[0]?.phase||row.latestTrial?.phase||null;
  const current=row.kind==='repository'?({prepared:0,'baseline-failed':1,running:2,paused:2,completed:2,validating:3,'validation-failed':3,validated:3,approved:4,'handoff-pending':4,delivered:4,attention:4})[row.status]:({proposing:0,running:1,scoring:2,completed:4,failed:4,cancelled:4})[last];
  return <div className="monitor-segments" role="img" aria-label={current===undefined?'Phase not reported':'Latest stage: '+phases[current]}>{phases.map((label,index)=><i key={label} title={label} className={current===index?'is-current':current>index?'is-past':''}/>)}</div>;
}
function ScopeBadge({workspace,index,now}){
  const live=workspace?.available&&workspace?.status==='connected',unavailable=workspace?.checked&&!workspace?.available;
  const title=live?'Workspace stream connected':unavailable?'Workspace unavailable':workspace?.available?'Stream reconnecting':'Connecting workspace';
  const detail=workspace?.available&&index.lastReadAt?'Repository index '+monitorRelativeAge(index.lastReadAt,now):unavailable?'Live measurements unavailable':index.status==='loading'?'Loading repository index…':'Checking authorized updates';
  return <div className={'monitor-connection '+(live?'is-live':unavailable?'is-down':'is-waiting')} aria-live="polite">
    <span className="monitor-connection-main"><i/>{title}</span><span className="monitor-connection-detail">{detail}</span>
    {workspace?.available&&Number.isFinite(workspace?.cursor)&&<span className="monitor-sequence">workspace #{workspace.cursor}</span>}
  </div>;
}
function MonitorRow({row,selected,onSelect,now}){
  const count=row.cap===null?row.admitted+' admitted':row.admitted+' / '+row.cap+' admitted';
  const progress=monitorProgress(row);
  return <button type="button" className={'monitor-run '+(selected?'is-selected':'')} aria-pressed={selected} onClick={()=>onSelect(row.key)} aria-label={'Inspect '+row.name}>
    <span className="monitor-run-top"><span className="monitor-run-name"><span className={'monitor-run-symbol '+(row.kind==='repository'?'is-repo':'is-retrieval')}><Flask size={17}/></span><span><strong>{row.name}</strong><small>{row.kind==='repository'?'Repository search':row.project}</small></span></span><Status row={row}/></span>
    <span className="monitor-run-metrics"><span><small>Trials</small><strong>{count}</strong></span><span><small>Active</small><strong>{row.active}</strong></span><span><small>{row.kind==='campaign'?row.goal:'Completed'}</small><strong>{row.kind==='campaign'?formatValue(row.best)+(row.unit?' '+row.unit:''):row.completed}</strong></span></span>
    <StageTrack row={row}/>
    {progress!==null&&<span className="monitor-iteration-track" role="img" aria-label={progress+'% of declared iteration cap admitted'}><i style={{width:progress+'%'}}/></span>}
    <span className="monitor-run-bottom"><SourceLabel row={row}/><span>{monitorRelativeAge(row.updatedAt,now)}</span><CaretRight size={15}/></span>
  </button>;
}
function SelectedRun({row,data,now,onCampaign,onRepository}){
  const related=row.kind==='campaign'?(Array.isArray(data?.trials)?data.trials:[]).filter(t=>t.campaign===row.id):[];
  const active=related.filter(t=>['proposing','running','scoring'].includes(t.phase));
  const events=row.kind==='campaign'?(Array.isArray(data?.events)?data.events:[]).filter(e=>e.campaign===row.id).slice(0,5):[];
  return <section className="monitor-inspector" aria-label="Selected experiment">
    <div className="monitor-panel-heading"><div><h2>Inspect experiment</h2><p>Latest authorized snapshot</p></div><Status row={row}/></div>
    <h3 className="monitor-inspector-name">{row.name}</h3>
    <div className="monitor-inspector-meta"><SourceLabel row={row}/><span>Updated {monitorRelativeAge(row.updatedAt,now)}</span>{row.sequence!=null&&<span>Seq #{row.sequence}</span>}</div>
    <StageTrack row={row}/>
    <dl className="monitor-inspector-facts"><div><dt>Admitted trials</dt><dd>{row.admitted}{row.cap!==null?' / '+row.cap:' · no user cap reported'}</dd></div><div><dt>Active trials</dt><dd>{row.active}</dd></div><div><dt>Completed</dt><dd>{row.completed}</dd></div>
      {row.kind==='campaign'?<><div><dt>Primary goal</dt><dd>{row.goal}</dd></div><div><dt>Best recorded</dt><dd>{formatValue(row.best)} {row.best!==null?row.unit:''}</dd></div><div><dt>{row.sourceKind==='simulation'?'Estimated spend':'External charges'}</dt><dd>{currency(row.spent)}{row.budget!==null?' / '+currency(row.budget):''}</dd></div></>:<><div><dt>Source</dt><dd>Immutable repository snapshot</dd></div><div><dt>Evidence</dt><dd>Open for candidates and receipts</dd></div>{row.raw.summary&&<div><dt>Last outcome</dt><dd>{short(row.raw.summary,120)}</dd></div>}</>}
    </dl>
    {row.kind==='campaign'&&<><h4>In-flight trials</h4>{active.length?<div className="monitor-inspector-trials">{active.slice(0,8).map(t=><div key={t.id}><strong>{t.label||t.id}</strong><span>{t.phase}{typeof t.percent==='number'?' · '+Math.round(t.percent)+'%':''}</span></div>)}</div>:<p className="monitor-none">No active trials in this snapshot.</p>}</>}
    {events.length>0&&<><h4>Recent experiment events</h4><div className="monitor-inspector-events">{events.map(e=><div key={e.eventId||e.id}><strong>{e.text||e.type}</strong><small>{e.detail||monitorRelativeAge(e.at,now)}</small></div>)}</div></>}
    <button type="button" className="monitor-open-button" onClick={()=>row.kind==='repository'?onRepository(row.id):onCampaign(row.id)}>{row.kind==='repository'?'Open repository run':'Open live experiment'}<CaretRight size={17}/></button>
    <p className="monitor-inspector-note">Full evidence and run controls are in the dedicated view. Research approval does not authorize deployment.</p>
  </section>;
}
function RecentActivity({activity,rows,onSelect,now}){
  return <section className="monitor-activity" aria-label="Recent research activity"><div className="monitor-panel-heading"><div><h2>Recent activity</h2><p>Committed events and observed repository snapshots</p></div></div>
    {activity.length?<div className="monitor-activity-items">{activity.map(item=>{
      const key=item.kind+':'+item.id,exists=rows.some(row=>row.key===key);
      return <button key={item.key} type="button" disabled={!exists} onClick={()=>onSelect(key)}>
        <span className={'monitor-activity-icon '+(item.kind==='repository'?'is-repo':'')}><Clock size={16}/></span><span><strong>{short(item.title,78)}</strong><small>{short(item.detail,130)}{item.snapshot?' · snapshot':''}</small></span><time>{monitorRelativeAge(item.at,now)}</time>
      </button>;
    })}</div>:<p className="monitor-none">Research activity appears here when experiments execute. No sample activity is substituted.</p>}
  </section>;
}
export default function LiveMonitor({data={},workspace={},onCampaign=()=>{},onRepository=()=>{},onNew=()=>{},onNewRepository=()=>{},onToast=()=>{}}){
  const index=useRepositoryMonitorIndex(workspace);
  const [filter,setFilter]=useState('all'),[kind,setKind]=useState('all'),[search,setSearch]=useState(''),[selectedKey,setSelectedKey]=useState(null),[refreshing,setRefreshing]=useState(false),[now,setNow]=useState(()=>Date.now());
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),10000);return()=>clearInterval(timer);},[]);
  const rows=useMemo(()=>workspace.available?monitorRows(data,index.runs):[],[workspace.available,data,index.runs]),summary=monitorSummary(rows);
  const visible=useMemo(()=>rows.filter(row=>(kind==='all'||row.kind===kind)&&(filter==='all'||filter==='running'&&monitorIsRunning(row)||filter==='attention'&&monitorNeedsAttention(row)||filter==='finished'&&TERMINAL.has(row.status))&&(row.name+' '+row.project+' '+row.goal).toLowerCase().includes(search.trim().toLowerCase())),[rows,filter,kind,search]);
  const selected=visible.find(row=>row.key===selectedKey)||visible[0]||null;
  const activity=useMemo(()=>monitorRecentActivity(data,index.runs,9),[data,index.runs]);
  async function refresh(){
    if(refreshing)return;setRefreshing(true);
    try{await Promise.all([workspace.available?workspace.refresh():Promise.resolve(),index.refresh()]);}
    catch(error){onToast(error.message);}
    finally{setRefreshing(false);}
  }
  return <div className="monitor-root">
    <header className="monitor-head"><div><div className="monitor-eyebrow">RESEARCH CONTROL ROOM</div><h1>Live experiments</h1><p>Follow active candidates and outcomes across your workspace. Open any run for full evidence and controls.</p></div><div className="monitor-head-actions"><button className="monitor-refresh" type="button" disabled={refreshing} onClick={refresh}><ArrowClockwise size={16}/>{refreshing?'Refreshing…':'Refresh'}</button><button className="monitor-create" type="button" disabled={!workspace.available} onClick={onNew}>New experiment</button></div></header>
    <ScopeBadge workspace={workspace} index={index} now={now}/>
    {index.error&&workspace.available&&<div className="monitor-error" role="status"><WarningCircle size={17}/><span>Repository updates are delayed: {index.error}. The last successful snapshot remains labeled by its time.</span></div>}
    <div className="monitor-summary" aria-label="Research workspace totals">
      <div><span>Experiments</span><strong>{summary.total}</strong><small>{summary.measured} measured</small></div>
      <div><span>Running</span><strong>{summary.running}</strong><small>Active search or validation</small></div>
      <div><span>Trials in flight</span><strong>{summary.activeTrials}</strong><small>Across authorized runs</small></div>
      <div><span>Needs attention</span><strong className={summary.needsAttention?'monitor-emphasis':''}>{summary.needsAttention}</strong><small>Failed or blocked states</small></div>
    </div>
    <div className="monitor-controls">
      <div className="monitor-selections"><div className="monitor-tabs" role="group" aria-label="Filter experiment status">{[['all','All'],['running','Running'],['attention','Attention'],['finished','Finished']].map(([id,label])=><button key={id} type="button" aria-pressed={filter===id} className={filter===id?'is-active':''} onClick={()=>{setFilter(id);setSelectedKey(null);}}>{label}</button>)}</div>
      <label className="monitor-type">Type<select aria-label="Experiment type" value={kind} onChange={e=>{setKind(e.target.value);setSelectedKey(null);}}><option value="all">All types</option><option value="campaign">Retrieval &amp; agent</option><option value="repository">Repositories</option></select></label></div>
      <label className="monitor-search"><MagnifyingGlass size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} aria-label="Search monitored experiments" placeholder="Search experiments…" /></label>
    </div>
    {rows.length===0&&workspace.available&&index.status==='loading'?<section className="monitor-empty"><Flask size={28}/><h2>Loading experiments</h2><p>Reading your authorized workspace and repository index…</p></section>:rows.length===0&&!workspace.available?<section className="monitor-empty"><Flask size={28}/><h2>Connect to your workspace</h2><p>Once access is available, this view reads real experiments and their committed progress. It never substitutes sample activity.</p></section>:rows.length===0?<section className="monitor-empty"><Flask size={28}/><h2>No experiments in this workspace</h2><p>Start a measured retrieval experiment or prepare a repository search. New runs appear automatically.</p><div><button type="button" onClick={onNew}>Create experiment</button><button type="button" onClick={onNewRepository}>Prepare repository search</button></div></section>:<>
      <div className="monitor-columns">
        <section className="monitor-run-list" aria-label="Monitored experiments"><div className="monitor-panel-heading"><div><h2>Experiments <small>{visible.length} / {rows.length}</small></h2><p>Active work first, then recent updates</p></div></div><div className="monitor-run-items">{visible.map(row=><MonitorRow key={row.key} row={row} now={now} selected={selected?.key===row.key} onSelect={setSelectedKey}/>)}</div>{visible.length===0&&<div className="monitor-empty-filter"><p>No experiments match these filters.</p><button type="button" onClick={()=>{setFilter('all');setKind('all');setSearch('');}}>Clear filters</button></div>}</section>
        <div className="monitor-side">{selected&&<SelectedRun row={selected} data={data} now={now} onCampaign={onCampaign} onRepository={onRepository}/>}<RecentActivity activity={activity} rows={rows} now={now} onSelect={key=>{setFilter('all');setKind('all');setSearch('');setSelectedKey(key);}}/></div>
      </div>
      <div className="monitor-footer"><span>Repository updates: {index.status==='stale'?'stale':index.status==='ready'?'current at last check':index.status}</span><span>Index checked: {safeTime(index.lastReadAt)}</span><span>Platform billing and experimental scores remain separate.</span></div>
    </>}
  </div>;
}
