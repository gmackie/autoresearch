import React,{useEffect,useId,useState} from 'react';
import {CaretDown} from '@phosphor-icons/react/dist/csr/CaretDown';
import {emptySystemLinks,normalizeSystemLinks,validateSystemLinks,systemLinkLabel,systemLinkUrl} from './system-links.js';
import './system-links.css';

const PROVIDERS=[
  {id:'kanbanger',name:'KanBanger',kind:'Project',description:'Connect the work this experiment supports.'},
  {id:'source',name:'Source',kind:'Code',description:'Pin the repository and exact revision being researched.'},
  {id:'runway',name:'Runway',kind:'Deployment',description:'Reference the deployment or versioned plan this research supports.'},
];
const hasValues=record=>record&&Object.values(record).some(value=>typeof value==='string'&&value.trim());
const compactId=value=>value&&value.length>22?`${value.slice(0,12)}…${value.slice(-7)}`:value;
const cleanLinks=value=>{try{return normalizeSystemLinks(value);}catch{return emptySystemLinks();}};

function LinkField({provider,field,label,record,onChange,issues,id,optional=false,placeholder='',maxLength=256,mono=false,help}){
  const error=issues.find(issue=>issue.field===`systemLinks.${provider}.${field}`);
  const fieldId=`${id}-${provider}-${field}`;
  return <label className="ge-field sl-field" htmlFor={fieldId}><span>{label}{optional&&<small>Optional</small>}</span><input id={fieldId} className={mono?'sl-monospace':''} value={record?.[field]||''} onChange={event=>onChange(field,event.target.value)} aria-invalid={!!error||undefined} aria-describedby={error?`${fieldId}-error`:help?`${fieldId}-help`:undefined} placeholder={placeholder} maxLength={maxLength} autoComplete="off" spellCheck={false}/>{error&&<small id={`${fieldId}-error`} className="ge-field-error">{error.message}</small>}{help&&<small id={`${fieldId}-help`} className="sl-field-help">{help}</small>}</label>;
}

function ProviderEditor({provider,record,onChange,onRemove,issues,id,locked}){
  const hasError=issues.some(issue=>issue.field?.startsWith(`systemLinks.${provider.id}.`));
  const [open,setOpen]=useState(!!hasValues(record));
  useEffect(()=>{if(hasError)setOpen(true);},[hasError]);
  const fields={provider:provider.id,record,onChange,issues,id};
  const hasIssue=fields=>issues.some(issue=>fields.some(field=>issue.field===`systemLinks.${provider.id}.${field}`));
  const title=hasValues(record)?systemLinkLabel(provider.id,record):'Not linked';
  return <details className="sl-provider-editor" open={open} onToggle={event=>setOpen(event.currentTarget.open)}><summary><span className="sl-provider-kind">{provider.kind}</span><strong>{provider.name}</strong><small>{title}</small><CaretDown size={14}/></summary><fieldset disabled={locked} aria-label={`${provider.name} ${provider.kind.toLowerCase()} reference`}>
    <p className="sl-provider-description">{provider.description}</p>
    {provider.id==='kanbanger'&&<><div className="sl-fields"><LinkField {...fields} field="workspaceId" label="KanBanger workspace ID" mono/><LinkField {...fields} field="projectId" label="Project ID" mono/></div><LinkField {...fields} field="name" label="Project name" optional maxLength={160}/><details className="sl-more" open={hasIssue(['key','workspaceSlug','url'])||undefined}><summary>Project details <span>Optional</span></summary><div className="sl-fields"><LinkField {...fields} field="key" label="Project key" optional maxLength={80}/><LinkField {...fields} field="workspaceSlug" label="Workspace slug" optional maxLength={160}/></div><LinkField {...fields} field="url" label="KanBanger project URL" optional maxLength={2048} placeholder="https://tasks.gmac.io/…"/></details></>}
    {provider.id==='source'&&<><div className="sl-fields"><LinkField {...fields} field="repositoryId" label="Source repository ID" mono/><LinkField {...fields} field="revision" label="Pinned revision" mono maxLength={128} placeholder="Full commit revision" help="Use the immutable revision returned by Source, rather than a branch name."/></div><LinkField {...fields} field="repositoryName" label="Repository name" optional maxLength={160}/><details className="sl-more" open={hasIssue(['treeOid','manifestDigest','url'])||undefined}><summary>Source provenance <span>Optional</span></summary><LinkField {...fields} field="treeOid" label="Git tree OID" optional mono maxLength={128} placeholder="40-character Git tree SHA"/><LinkField {...fields} field="manifestDigest" label="Manifest digest" optional mono maxLength={128} placeholder="sha256:…"/><LinkField {...fields} field="url" label="Source repository URL" optional maxLength={2048} placeholder="https://source-scm-console.comfygait128.chatgpt.site/…"/></details></>}
    {provider.id==='runway'&&<><p className="sl-field-help">Add a deployment, a versioned plan, or both.</p><div className="sl-fields"><LinkField {...fields} field="deploymentId" label="Deployment ID" optional mono/><LinkField {...fields} field="workspaceId" label="Runway workspace ID" mono/></div><details className="sl-more" open={!!record?.planId||!!record?.planRevision||hasIssue(['planId','planRevision'])||undefined}><summary>Versioned plan <span>Optional</span></summary><div className="sl-fields"><LinkField {...fields} field="planId" label="Plan ID" mono/><LinkField {...fields} field="planRevision" label="Plan revision" mono maxLength={128} placeholder="sha256:…"/></div></details><details className="sl-more" open={hasIssue(['environment','url'])||undefined}><summary>Deployment details <span>Optional</span></summary><LinkField {...fields} field="environment" label="Environment" optional maxLength={80}/><LinkField {...fields} field="url" label="Runway URL" optional maxLength={2048} placeholder="https://runway.comfygait128.chatgpt.site/…"/></details></>}
    {hasValues(record)&&<button className="sl-remove" type="button" onClick={onRemove}>Remove {provider.kind.toLowerCase()} link</button>}
  </fieldset></details>;
}

export function SystemLinksEditor({value,onChange,validate=false,locked=false,legacyProject=null}){
  const id=useId(),links=value||emptySystemLinks();
  const issues=validate?validateSystemLinks(links):[];
  const linked=PROVIDERS.filter(provider=>hasValues(links[provider.id]));
  const [open,setOpen]=useState(linked.length>0);
  useEffect(()=>{if(issues.length)setOpen(true);},[issues.length]);
  return <details className="sl-editor" open={open} onToggle={event=>setOpen(event.currentTarget.open)}><summary><span>Project, code & deployment</span><small>{linked.length?`${linked.length} linked`:'Optional'}</small><CaretDown size={14}/></summary><div className="sl-editor-body"><p className="sl-intro">Use KanBanger for the project, Source for the code, and Runway for deployment context. Enter references from those services; live catalogs are not connected.</p>{legacyProject&&!links.kanbanger&&<p className="sl-legacy">Existing project label: <strong>{legacyProject}</strong>. Add its KanBanger ID to link it.</p>}<div className="sl-provider-editors">{PROVIDERS.map(provider=><ProviderEditor key={provider.id} provider={provider} record={links[provider.id]} onChange={(field,next)=>onChange({...links,[provider.id]:{...(links[provider.id]||{}),[field]:next}})} onRemove={()=>onChange({...links,[provider.id]:null})} issues={issues} id={id} locked={locked}/>)}</div><p className="sl-footnote">References are unverified until their providers can be checked. They are pinned with the experiment; changing them starts a new version.</p></div></details>;
}

export function SystemLinksSummary({campaign,links:input,compact=false,className=''}){
  const links=cleanLinks(input??campaign?.systemLinks),linked=PROVIDERS.filter(provider=>links[provider.id]);
  if(compact)return linked.length?<dl className={`sl-compact ${className}`}>{linked.map(provider=><div key={provider.id}><dt>{provider.name}</dt><dd title={systemLinkLabel(provider.id,links[provider.id])}>{systemLinkLabel(provider.id,links[provider.id])}{provider.id==='source'&&<small title={links.source.revision}>{compactId(links.source.revision)}</small>}</dd></div>)}</dl>:null;
  return <section className={`panel sl-summary ${className}`} aria-label="Project, code and deployment"><div className="sl-summary-heading"><h2>Project, code & deployment</h2>{linked.length>0&&<span className="tag tag-neutral">Unverified references</span>}</div><div className="sl-summary-grid">{PROVIDERS.map(provider=>{const record=links[provider.id],url=record?systemLinkUrl(provider.id,record):null;return <article key={provider.id}><span className="sl-summary-kind">{provider.kind} · {provider.name}</span><strong>{record?systemLinkLabel(provider.id,record):'Not linked'}</strong>{record&&<><dl>{provider.id==='kanbanger'&&<><div><dt>Workspace</dt><dd>{record.workspaceId}</dd></div><div><dt>Project</dt><dd>{record.projectId}</dd></div></>}{provider.id==='source'&&<><div><dt>Repository</dt><dd>{record.repositoryId}</dd></div><div><dt>Revision</dt><dd title={record.revision}>{compactId(record.revision)}</dd></div></>}{provider.id==='runway'&&<>{record.workspaceId&&<div><dt>Workspace</dt><dd>{record.workspaceId}</dd></div>}{record.deploymentId&&<div><dt>Deployment</dt><dd>{record.deploymentId}</dd></div>}{record.planId&&<div><dt>Plan</dt><dd>{record.planId}</dd></div>}{record.planRevision&&<div><dt>Revision</dt><dd title={record.planRevision}>{compactId(record.planRevision)}</dd></div>}{record.environment&&<div><dt>Environment</dt><dd>{record.environment}</dd></div>}</>}</dl>{url&&<a href={url} target="_blank" rel="noreferrer">Open {provider.name}</a>}</>}{!record&&provider.id==='kanbanger'&&campaign?.project&&campaign.project!=='No project'&&<small>Existing label: {campaign.project}</small>}</article>;})}</div>{linked.length>0&&<p className="sl-footnote">Saved context stays with this experiment’s evidence. A linked deployment does not mean this candidate has been deployed.</p>}</section>;
}

export function SystemConnectionStatus({capabilities,loading=false,error=null}){
  return <section className="panel production-panel"><h2>Projects, repositories & deployments</h2><p>Save provider references in experiment setup. Catalog access and delivery readiness are checked separately.</p>{PROVIDERS.map(provider=>{const capability=capabilities?.[provider.id],configured=capability?.configured===true&&capability?.catalogAvailable===true;return <div className="production-record" key={provider.id}><span><strong>{provider.name}</strong><small>{capability?.reason||capability?.message||(loading?'Checking catalog access…':error?'Catalog status could not be checked.':'Manual references available; live catalog is not connected.')}</small></span><span className={`tag tag-${configured?'kept':'neutral'}`}>{loading?'Checking…':error?'Unavailable':configured?'Catalog connected':'References only'}</span></div>;})}<p className="meta">Saved links do not grant access to the provider or authorize a deployment.</p></section>;
}

export default SystemLinksSummary;
