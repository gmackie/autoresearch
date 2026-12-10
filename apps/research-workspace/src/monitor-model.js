/**
 * Authorized workspace monitor projections.
 * A repository index is a compact observation, never a candidate evidence receipt.
 * No sample or synthetic values are manufactured when live data is absent.
 */
const ACTIVE_TRIAL_PHASES = new Set(['proposing','running','scoring']);
const TERMINAL_TRIAL_PHASES = new Set(['completed','failed','cancelled']);
const ACTIVE_STATUSES = new Set(['running','draining','validating','stopping']);
const ATTENTION_STATUSES = new Set(['failed','baseline-failed','validation-failed','attention','blocked']);
const RECENT_LIMIT = 120;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const stamp = value => finite(value) && value > 0 ? value : 0;
const asRows = value => Array.isArray(value) ? value : [];
const positiveCap = value => Number.isSafeInteger(value) && value > 0 ? value : null;

export function monitorStatusLabel(status) {
  const names = {
    ready:'Ready', prepared:'Prepared', review:'In review', running:'Running', draining:'Finishing trials',
    paused:'Paused', completed:'Completed', stopped:'Stopped', stopping:'Stopping',
    sealed:'Holdout sealed', validating:'Validating', validated:'Validated',
    approved:'Approved', 'handoff-pending':'Handoff pending', delivered:'Delivered',
    attention:'Needs attention', blocked:'Blocked', failed:'Failed',
    'baseline-failed':'Baseline failed', 'validation-failed':'Validation failed'
  };
  return Object.hasOwn(names,status) ? names[status] : 'Status not reported';
}
export const monitorIsRunning = row => ACTIVE_STATUSES.has(row?.status);
export const monitorNeedsAttention = row => ATTENTION_STATUSES.has(row?.status);

export function mergeRepositoryIndex(previous,incoming) {
  const before = new Map(asRows(previous).filter(item=>typeof item?.id==='string').map(item=>[item.id,item]));
  // Only IDs in the authoritative incoming index survive: revoked/deleted runs
  // must not linger as entries from the last successful response.
  return asRows(incoming).filter(item=>typeof item?.id==='string').map(item=>{
    const old=before.get(item.id);
    if(old && finite(old.sequence) && finite(item.sequence) && old.sequence>item.sequence)return old;
    return item;
  });
}

export function monitorRows(data={},repositoryIndex=[]) {
  const trials=asRows(data?.trials),campaigns=asRows(data?.campaigns);
  const campaignRows=campaigns.filter(c=>typeof c?.id==='string').map(c=>{
    const related=trials.filter(t=>t?.campaign===c.id);
    const active=related.filter(t=>ACTIVE_TRIAL_PHASES.has(t.phase));
    const completed=related.filter(t=>TERMINAL_TRIAL_PHASES.has(t.phase));
    const admitted=Math.max(related.length,Number.isSafeInteger(c.iterations)?c.iterations:0);
    const ranked=Array.isArray(c.objectives)?c.objectives:[],goal=ranked[0]||null;
    const lastTrial=[...related].sort((a,b)=>Math.max(stamp(b.heartbeat),stamp(b.finishedAt),stamp(b.receivedAt),stamp(b.startedAt))-Math.max(stamp(a.heartbeat),stamp(a.finishedAt),stamp(a.receivedAt),stamp(a.startedAt)))[0];
    const updatedAt=Math.max(stamp(c.updatedAt),stamp(c.lastEventAt),stamp(lastTrial?.heartbeat),stamp(lastTrial?.finishedAt),stamp(lastTrial?.receivedAt),stamp(lastTrial?.startedAt))||null;
    const status=c.execution?.enabled===true?'running':active.length?'draining':c.holdoutTrialId?'sealed':typeof c.status==='string'&&Object.hasOwn({ready:1,paused:1,completed:1,failed:1,stopped:1,review:1},c.status)?c.status:completed.length?'paused':'ready';
    const sourceKind=c.runner?.kind==='synthetic'||c.runtime!=='durable-objects'?'simulation':'measured';
    const best=finite(c.bestPrimary)?c.bestPrimary:goal&&finite(c.baselineMetrics?.[goal.metric])?c.baselineMetrics[goal.metric]:null;
    return {
      key:'campaign:'+c.id,kind:'campaign',id:c.id,name:c.name||c.id,project:c.project||'Research',
      sourceKind,status,active:active.length,completed:completed.length,admitted,
      cap:positiveCap(c.stop?.maxIterations??c.maxTrials),goal:goal?.label||c.metric||'Primary goal',
      unit:goal?.unit||'',metric:goal?.metric||null,best,
      spent:finite(c.spent)?c.spent:null,budget:finite(c.stop?.budgetUsd)?c.stop.budgetUsd:finite(c.budget)?c.budget:null,
      updatedAt,sequence:finite(c.sequence)?c.sequence:null,latestTrial:lastTrial||null,
      activeTrials:active,trialCount:related.length,raw:c
    };
  });
  const repositoryRows=asRows(repositoryIndex).filter(r=>typeof r?.id==='string').map(r=>{
    const stats=r.statistics||{},status=typeof r.status==='string'?r.status:'unknown';
    return {
      key:'repository:'+r.id,kind:'repository',id:r.id,name:r.name||r.id,
      project:'Source repository',sourceKind:'measured',status,
      active:Number.isSafeInteger(stats.active)?stats.active:0,
      completed:Number.isSafeInteger(stats.completed)?stats.completed:0,
      admitted:Number.isSafeInteger(stats.admitted)?stats.admitted:0,
      cap:positiveCap(r.definition?.stop?.maxIterations),
      goal:r.definition?.objectives?.[0]?.label||'Repository goals',unit:'',metric:null,best:null,
      spent:finite(stats.externalChargeUsd)?stats.externalChargeUsd:null,budget:null,
      updatedAt:stamp(r.updatedAt)||null,sequence:finite(r.sequence)?r.sequence:null,
      summary:r.summary||'',raw:r
    };
  });
  return [...campaignRows,...repositoryRows].sort((a,b)=>
    Number(monitorIsRunning(b))-Number(monitorIsRunning(a)) ||
    Number(monitorNeedsAttention(b))-Number(monitorNeedsAttention(a)) ||
    (b.updatedAt||0)-(a.updatedAt||0) || a.name.localeCompare(b.name)
  );
}

export function monitorSummary(rows) {
  return {
    total:rows.length,
    running:rows.filter(monitorIsRunning).length,
    activeTrials:rows.reduce((total,row)=>total+row.active,0),
    needsAttention:rows.filter(monitorNeedsAttention).length,
    repository:rows.filter(row=>row.kind==='repository').length,
    measured:rows.filter(row=>row.sourceKind==='measured').length
  };
}

export function monitorRecentActivity(data={},repositoryIndex=[],limit=8) {
  const events=asRows(data.events).map(event=>({
    key:'campaign-event:'+String(event.eventId||event.id||event.sequence),
    kind:'campaign',id:event.campaign||null,title:event.text||event.type||'Experiment event',
    detail:event.detail||'',at:stamp(event.at)||null,sequence:event.sequence||null
  }));
  // Repository list entries are explicitly snapshots, not claimed domain events.
  const repos=asRows(repositoryIndex).filter(r=>stamp(r.updatedAt)).map(r=>({
    key:'repository-snapshot:'+r.id,kind:'repository',id:r.id,
    title:r.name||r.id,detail:'Latest observed state: '+monitorStatusLabel(r.status),
    at:r.updatedAt,snapshot:true,sequence:r.sequence||null
  }));
  return [...events,...repos].sort((a,b)=>(b.at||0)-(a.at||0)).slice(0,Math.max(0,Math.min(RECENT_LIMIT,limit)));
}
export function monitorRelativeAge(timestamp,now=Date.now()) {
  if(!finite(timestamp)||timestamp<=0)return 'Update time not reported';
  const seconds=Math.max(0,Math.floor((now-timestamp)/1000));
  if(seconds<10)return 'Just updated';
  if(seconds<60)return seconds+'s ago';
  if(seconds<3600)return Math.floor(seconds/60)+'m ago';
  if(seconds<86400)return Math.floor(seconds/3600)+'h ago';
  return Math.floor(seconds/86400)+'d ago';
}
export function monitorProgress(row) {
  if(row.cap===null)return null;
  return Math.max(0,Math.min(100,Math.round(100*(row.admitted/row.cap))));
}
