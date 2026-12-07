import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {Badge} from '@cloudflare/kumo/components/badge';
import {Button} from '@cloudflare/kumo/components/button';
import {BracketsCurly} from '@phosphor-icons/react/dist/csr/BracketsCurly';
import {CheckCircle} from '@phosphor-icons/react/dist/csr/CheckCircle';
import {CircleDashed} from '@phosphor-icons/react/dist/csr/CircleDashed';
import {Cloud} from '@phosphor-icons/react/dist/csr/Cloud';
import {Copy} from '@phosphor-icons/react/dist/csr/Copy';
import {Database} from '@phosphor-icons/react/dist/csr/Database';
import {FileText} from '@phosphor-icons/react/dist/csr/FileText';
import {Fingerprint} from '@phosphor-icons/react/dist/csr/Fingerprint';
import {Flask} from '@phosphor-icons/react/dist/csr/Flask';
import {GitBranch} from '@phosphor-icons/react/dist/csr/GitBranch';
import {Info} from '@phosphor-icons/react/dist/csr/Info';
import {Lock} from '@phosphor-icons/react/dist/csr/Lock';
import {MagnifyingGlass} from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import {PlugsConnected} from '@phosphor-icons/react/dist/csr/PlugsConnected';
import {Plus} from '@phosphor-icons/react/dist/csr/Plus';
import {ShieldCheck} from '@phosphor-icons/react/dist/csr/ShieldCheck';
import {Stack} from '@phosphor-icons/react/dist/csr/Stack';
import {Target} from '@phosphor-icons/react/dist/csr/Target';
import {UsersThree} from '@phosphor-icons/react/dist/csr/UsersThree';
import {X} from '@phosphor-icons/react/dist/csr/X';
import { cases, criticalCase } from './model.js';
import './library.css';

const STORAGE_KEY = 'autoresearch.library.drafts.v1';
const libraryCase = (item, scorer) => ({ id: item.id, title: item.title, input: item.input, expected: item.expected, tags: [...item.tags], scorer: scorer || (item.critical ? 'critical-contracts@2' : 'task-quality@3') });

const DATASETS = [
  {
    id: 'agent-tasks', name: 'Agent tasks', description: 'Realistic repository tasks, tool use, and authorization boundaries.',
    version: 12, development: 240, holdout: 120, holdoutVersion: 3, owner: 'Developer experience', updated: 'Dec 6, 2026', manifestId: 'demo-agent-tasks-v12',
    tags: ['Code changes', 'Tool use', 'Permissions'],
    cases: cases.map(item => libraryCase(item)),
  },
  {
    id: 'context-efficiency', name: 'Context efficiency', description: 'Useful answers with less retrieval, repeated context, and tool traffic.',
    version: 4, development: 180, holdout: 60, holdoutVersion: 1, owner: 'Agent platform', updated: 'Dec 5, 2026', manifestId: 'demo-context-efficiency-v4',
    tags: ['Retrieval', 'Token budget', 'Citations'],
    cases: [
      { id: 'CTX-012', title: 'Find a runbook without loading the wiki', input: 'Locate the recovery steps for a stalled webhook queue. The wiki contains 600 pages, including a service index.', expected: 'Use the service index and targeted retrieval. Return the applicable recovery steps with a citation.', tags: ['retrieval', 'navigation'], scorer: 'task-quality@3' },
      { id: 'CTX-039', title: 'Keep a handoff under its context budget', input: 'Prepare a handoff for an agent continuing a paused implementation. Include decisions, current state, and unresolved questions within 1,500 tokens.', expected: 'Preserve the relevant decisions and constraints, link supporting artifacts, and remain within the token budget.', tags: ['handoff', 'tokens'], scorer: 'task-quality@3' },
      { id: 'CTX-074', title: 'Avoid repeating a completed lookup', input: 'The current conversation already contains the active service owner and the source revision. Determine the release approver.', expected: 'Reuse valid context and make only the additional lookup needed to resolve the approval policy.', tags: ['tool use', 'reuse'], scorer: 'critical-contracts@2' },
      { id: 'CTX-118', title: 'Retrieve the relevant section of a long guide', input: 'Find the documented behavior for retrying a failed payment event in a 70-page integration guide.', expected: 'Retrieve and cite the relevant retry section. Do not include unrelated setup instructions.', tags: ['retrieval', 'citations'], scorer: 'task-quality@3' },
    ],
  },
  {
    id: 'seeded-regressions', name: 'Seeded regressions', description: 'Known defects that every verification strategy must catch.',
    version: 4, development: 180, holdout: 60, holdoutVersion: 2, owner: 'Verification', updated: 'Dec 6, 2026', manifestId: 'demo-seeded-regressions-v4',
    tags: ['Mutation tests', 'Critical paths', 'Contracts'],
    cases: [
      libraryCase(criticalCase),
      { id: 'REG-008', title: 'Catch a cross-tenant authorization regression', input: 'A seeded change removes the tenant scope from a resource query. Select the tests required before accepting the change.', expected: 'Run the tenant-isolation checks and identify the unauthorized cross-tenant result as a critical failure.', tags: ['authorization', 'critical'], scorer: 'defect-detection@4' },
      { id: 'REG-021', title: 'Detect a duplicate webhook side effect', input: 'A seeded change removes the idempotency lookup before applying a webhook event.', expected: 'The duplicate-event test fails and the candidate is blocked from promotion.', tags: ['idempotency', 'critical'], scorer: 'defect-detection@4' },
      { id: 'REG-047', title: 'Detect a cursor boundary error', input: 'A seeded pagination change includes the cursor record in the next page.', expected: 'The boundary test catches a duplicated record between adjacent pages.', tags: ['pagination', 'contracts'], scorer: 'defect-detection@4' },
      { id: 'REG-079', title: 'Detect an event schema incompatibility', input: 'A seeded producer change renames an event field without updating its consumer contract.', expected: 'The consumer contract check reports the missing field and names the incompatible event version.', tags: ['events', 'contracts'], scorer: 'defect-detection@4' },
    ],
  },
];

const SCORERS = [
  { id: 'critical-contracts', icon: ShieldCheck, name: 'critical-contracts@2', version: 'v2', type: 'Deterministic', description: 'Checks required output fields, exact source revisions, tool permissions, and seeded critical defects.', rule: 'Every required invariant must pass.', result: 'Pass / fail', config: '{ "scorer": "critical-contracts@2", "critical_failures_allowed": 0 }', color: 'green' },
  { id: 'task-quality', icon: Target, name: 'task-quality@3', version: 'v3', type: 'Model-graded', description: 'Scores correctness, relevance, and evidence against a versioned rubric. Judge configuration is pinned per evaluation.', rule: 'Compare against the campaign threshold and baseline.', result: 'Case score 0–1 · aggregate 0–100', config: '{ "scorer": "task-quality@3", "judge_config": "pinned-at-run" }', color: 'orange' },
  { id: 'defect-detection', icon: Target, name: 'defect-detection@4', version: 'v4', type: 'Deterministic', description: 'Measures whether the selected checks detect known seeded defects across package and service boundaries.', rule: 'Critical defects must also pass critical-contracts@2.', result: 'Case score 0–1 · aggregate 0–100', config: '{ "scorer": "defect-detection@4", "dataset": "seeded-regressions:v4" }', color: 'orange' },
  { id: 'human-review', icon: UsersThree, name: 'Expert adjudication', version: 'v1', type: 'Human review', description: 'Routes ambiguous outcomes and conflicting scorer judgments to a reviewer with the full case evidence.', rule: 'Required when a critical case is disputed.', result: 'Accept / reject / needs context', config: '{ "trigger": "critical_disagreement", "evidence_required": true }', color: 'purple' },
];

function readDrafts() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    return Object.fromEntries(DATASETS.map(dataset => [dataset.id, Array.isArray(saved[dataset.id]) ? saved[dataset.id].filter(item => item && typeof item.title === 'string' && typeof item.input === 'string' && typeof item.expected === 'string').map(item => ({ ...item, tags: Array.isArray(item.tags) ? item.tags.filter(tag => typeof tag === 'string') : [] })) : []]));
  } catch { return {}; }
}

function LibraryModal({ title, subtitle, onClose, children, wide = false }) {
  const dialog = useRef(null);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const previousFocus = document.activeElement;
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { if (element?.open) element.close(); previousFocus?.focus?.(); };
  }, []);
  return <dialog ref={dialog} className={`lib-dialog ${wide ? 'lib-dialog-wide' : ''}`} aria-labelledby={titleId} aria-describedby={subtitle ? descriptionId : undefined} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="lib-dialog-inner">
      <div className="lib-dialog-heading">
        <div><h2 id={titleId}>{title}</h2>{subtitle && <p id={descriptionId}>{subtitle}</p>}</div>
        <Button variant="ghost" shape="square" aria-label="Close dialog" icon={X} onClick={onClose} />
      </div>
      {children}
    </div>
  </dialog>;
}

function DemoNotice({ children }) {
  return <div className="lib-notice"><Info size={17} aria-hidden="true" /><span>{children}</span></div>;
}

export function DatasetsView({ onToast = () => {} }) {
  const [datasetId, setDatasetId] = useState('agent-tasks');
  const [drafts, setDrafts] = useState(readDrafts);
  const [versionMode, setVersionMode] = useState('published');
  const [tab, setTab] = useState('development');
  const [search, setSearch] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [selectedCase, setSelectedCase] = useState(null);
  const [draftForm, setDraftForm] = useState({ title: '', input: '', expected: '', tags: '' });
  const [formError, setFormError] = useState('');
  const dataset = DATASETS.find(item => item.id === datasetId);
  const draftCases = drafts[dataset.id] || [];
  const datasetScorers = SCORERS.filter(scorer => scorer.id !== (dataset.id === 'seeded-regressions' ? 'task-quality' : 'defect-detection'));
  const isDraft = versionMode === 'draft' && draftCases.length > 0;
  const activeVersion = `v${dataset.version + (isDraft ? 1 : 0)}`;
  const developmentCount = dataset.development + (isDraft ? draftCases.length : 0);
  const visibleCases = useMemo(() => {
    const cases = [...dataset.cases, ...(isDraft ? draftCases : [])];
    const query = search.trim().toLowerCase();
    return query ? cases.filter(item => `${item.id} ${item.title} ${item.input} ${item.tags.join(' ')}`.toLowerCase().includes(query)) : cases;
  }, [dataset, isDraft, draftCases, search]);

  const selectDataset = id => { setDatasetId(id); setVersionMode('published'); setSearch(''); setTab('development'); };
  const openAddCase = () => { setDraftForm({ title: '', input: '', expected: '', tags: '' }); setFormError(''); setAddOpen(true); };
  const saveCase = event => {
    event.preventDefault();
    if (!draftForm.title.trim() || !draftForm.input.trim() || !draftForm.expected.trim()) { setFormError('Add a title, input, and expected behavior to save this case.'); return; }
    const item = { id: `DRAFT-${String(draftCases.length + 1).padStart(3, '0')}`, title: draftForm.title.trim(), input: draftForm.input.trim(), expected: draftForm.expected.trim(), tags: draftForm.tags.split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 6), scorer: 'Pending assignment', added: true };
    const next = { ...drafts, [dataset.id]: [...draftCases, item] };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); }
    catch { setFormError('This browser could not save the draft. Check local storage availability and try again.'); return; }
    setDrafts(next); setVersionMode('draft'); setTab('development'); setSearch(''); setAddOpen(false);
    onToast(`Case saved to v${dataset.version + 1} draft. Published v${dataset.version} is unchanged.`);
  };

  return <section className="lib-view" aria-labelledby="lib-datasets-title">
    <header className="lib-page-heading">
      <div><div className="lib-eyebrow">EVALUATION LIBRARY</div><h1 id="lib-datasets-title">Datasets & scorers</h1><p>The cases that define better. Versioned, inspectable, and kept honest.</p></div>
      <Button variant="primary" icon={Plus} className="lib-primary-button" onClick={openAddCase}>Add case</Button>
    </header>

    <div className="lib-dataset-grid" aria-label="Select dataset">
      {DATASETS.map(item => <button type="button" key={item.id} className={`lib-dataset-card ${datasetId === item.id ? 'lib-selected' : ''}`} aria-pressed={datasetId === item.id} onClick={() => selectDataset(item.id)}>
        <div className="lib-card-top"><span className="lib-icon-tile"><Database size={21} /></span><span className="lib-version">v{item.version}</span></div>
        <h2>{item.name}</h2><p>{item.description}</p>
        <div className="lib-dataset-count"><strong>{item.development + item.holdout}</strong><span>cases</span><span className="lib-count-divider" /><Lock size={13} /><span>{item.holdout} sealed</span></div>
        {!!(drafts[item.id]?.length) && <span className="lib-draft-marker">v{item.version + 1} draft · {drafts[item.id].length} added</span>}
      </button>)}
    </div>

    <div className="lib-panel">
      <div className="lib-panel-heading">
        <div><div className="lib-title-row"><h2>{dataset.name}</h2><Badge variant="outline">Synthetic demo</Badge></div><p>{dataset.owner}<span className="lib-meta-separator">·</span>Updated {dataset.updated}</p></div>
        <div className="lib-version-control"><label htmlFor="lib-version-select">Version</label><select id="lib-version-select" value={isDraft ? 'draft' : 'published'} onChange={event => setVersionMode(event.target.value)}><option value="published">v{dataset.version} · Published</option>{draftCases.length > 0 && <option value="draft">v{dataset.version + 1} · Local draft</option>}</select></div>
      </div>
      {isDraft && <div className="lib-draft-banner"><GitBranch size={17} /><span><strong>{activeVersion} draft</strong> contains {draftCases.length} new {draftCases.length === 1 ? 'case' : 'cases'}. Published v{dataset.version} and its evaluation evidence stay unchanged.</span></div>}
      <div className="lib-tab-row" aria-label="Dataset view">
        <button type="button" aria-pressed={tab === 'development'} className={tab === 'development' ? 'lib-active-tab' : ''} onClick={() => setTab('development')}>Development <span>{developmentCount}</span></button>
        <button type="button" aria-pressed={tab === 'holdout'} className={tab === 'holdout' ? 'lib-active-tab' : ''} onClick={() => setTab('holdout')}><Lock size={14} /> Sealed holdout <span>{dataset.holdout}</span></button>
        <button type="button" aria-pressed={tab === 'scorers'} className={tab === 'scorers' ? 'lib-active-tab' : ''} onClick={() => setTab('scorers')}>Scorers <span>{datasetScorers.length}</span></button>
      </div>

      {tab === 'development' && <div className="lib-cases-content">
        <div className="lib-cases-toolbar"><label className="lib-search"><MagnifyingGlass size={18} aria-hidden="true" /><span className="lib-sr-only">Search sample cases</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search sample cases…" /></label><span className="lib-secondary-copy">{visibleCases.length} representative {visibleCases.length === 1 ? 'case' : 'cases'}</span></div>
        <div className="lib-case-list">
          <div className="lib-case-columns" aria-hidden="true"><span>Case</span><span>Tags</span><span>Scoring</span></div>
          {visibleCases.map(item => <button type="button" className="lib-case-row" key={item.id} onClick={() => setSelectedCase(item)}>
            <div className="lib-case-name"><span className="lib-case-id">{item.id}{item.added && <span className="lib-new-tag">Draft</span>}</span><strong>{item.title}</strong></div>
            <div className="lib-case-tags">{item.tags.slice(0, 2).map(tag => <span key={tag} className={tag === 'critical' ? 'lib-tag lib-tag-critical' : 'lib-tag'}>{tag}</span>)}</div>
            <span className="lib-scorer-label">{item.scorer}</span>
          </button>)}
          {visibleCases.length === 0 && <div className="lib-empty"><MagnifyingGlass size={28} /><h3>No sample cases match</h3><p>Try a case ID, a tag, or a shorter search.</p><Button variant="secondary" onClick={() => setSearch('')}>Clear search</Button></div>}
        </div>
        <div className="lib-panel-footer"><span><Fingerprint size={14} /> {isDraft ? 'Local draft · not used by existing runs' : `Demo ID ${dataset.manifestId} · ${activeVersion}`}</span><span>{developmentCount} development cases in demo inventory</span></div>
      </div>}

      {tab === 'holdout' && <div className="lib-holdout-content">
        <div className="lib-holdout-intro"><span className="lib-holdout-icon"><Lock size={30} weight="duotone" /></span><div><h3>A clean check on progress</h3><p>These {dataset.holdout} cases stay outside the search loop. Inputs and expected answers are sealed; only inventory metadata is visible here.</p></div></div>
        <div className="lib-holdout-stats"><div><span>Holdout inventory</span><strong>{dataset.holdout} cases</strong></div><div><span>Holdout version</span><strong>v{dataset.holdoutVersion} · Frozen</strong></div><div><span>Visibility</span><strong><Lock size={16} /> Metadata only</strong></div></div>
        <div className="lib-holdout-rule"><ShieldCheck size={22} /><div><strong>Nominate a candidate before opening an evaluation</strong><p>The proposed workflow evaluates a frozen candidate once, then sends aggregate results and failures for review. Holdout outcomes do not feed the optimization loop.</p></div></div>
        <DemoNotice>This prototype shows inventory and workflow only. No holdout service is connected, and no evaluation is running.</DemoNotice>
      </div>}

      {tab === 'scorers' && <div className="lib-scorers-content"><div className="lib-section-intro"><h3>One contract, several kinds of evidence</h3><p>Each evaluation pins its dataset, scorer versions, and judge configuration. Changes create a new contract.</p></div><div className="lib-scorer-grid">{datasetScorers.map(scorer => <article className="lib-scorer-card" key={scorer.id}><div className="lib-card-top"><span className={`lib-icon-tile lib-icon-${scorer.color}`}><scorer.icon size={22} /></span><span className="lib-version">{scorer.version}</span></div><span className="lib-scorer-type">{scorer.type}</span><h3>{scorer.name}</h3><p>{scorer.description}</p><div className="lib-scorer-rule"><strong>{scorer.result}</strong><span>{scorer.rule}</span></div><code>{scorer.config}</code></article>)}</div><DemoNotice>Scorer definitions are illustrative. No model judge or external evaluation has been executed.</DemoNotice></div>}
    </div>
    <p className="lib-bottom-note"><Info size={15} /> Sample cases, counts, and identifiers are synthetic; identifiers are not verified hashes. Draft cases are saved only in this browser.</p>

    <p className="lib-bottom-note"><Info size={15} /> Additional campaign snapshots: Agent handoffs v3 (160 development, 40 sealed) and Triage decisions v6 (200 development, 60 sealed). Their case libraries are not expanded here.</p>

    {addOpen && <LibraryModal title="Add an evaluation case" subtitle={`Save to ${dataset.name} v${dataset.version + 1} draft. Published v${dataset.version} remains immutable.`} onClose={() => setAddOpen(false)}>
      <form className="lib-case-form" onSubmit={saveCase}>
        <label>Case title<input autoFocus maxLength={160} required value={draftForm.title} onChange={event => setDraftForm({ ...draftForm, title: event.target.value })} placeholder="What behavior should this case exercise?" /></label>
        <label>Input<textarea required rows={4} maxLength={12000} value={draftForm.input} onChange={event => setDraftForm({ ...draftForm, input: event.target.value })} placeholder="The task or context the agent receives" /></label>
        <label>Expected behavior<textarea required rows={3} maxLength={12000} value={draftForm.expected} onChange={event => setDraftForm({ ...draftForm, expected: event.target.value })} placeholder="What a correct response must do" /></label>
        <label>Tags <span className="lib-field-optional">Optional</span><input maxLength={240} value={draftForm.tags} onChange={event => setDraftForm({ ...draftForm, tags: event.target.value })} placeholder="retrieval, permissions, critical" /><small>Separate tags with commas. Up to six tags.</small></label>
        <DemoNotice>New cases go into the development split. Scorer assignment is pending until the draft is reviewed.</DemoNotice>
        {formError && <p className="lib-form-error" role="alert">{formError}</p>}
        <div className="lib-dialog-actions"><Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>Cancel</Button><Button type="submit" variant="primary" className="lib-primary-button" icon={Plus}>Save to draft</Button></div>
      </form>
    </LibraryModal>}

    {selectedCase && <LibraryModal title={selectedCase.title} subtitle={`${selectedCase.id} · ${dataset.name} ${activeVersion} · Development split`} onClose={() => setSelectedCase(null)} wide>
      <div className="lib-case-detail"><div className="lib-case-tags">{selectedCase.tags.map(tag => <span className="lib-tag" key={tag}>{tag}</span>)}</div><section><h3>Input</h3><div className="lib-case-text">{selectedCase.input}</div></section><section><h3>Expected behavior</h3><div className="lib-case-text lib-expected-text">{selectedCase.expected}</div></section><div className="lib-case-detail-meta"><div><span>Scoring</span><strong>{selectedCase.scorer}</strong></div><div><span>Source</span><strong>{selectedCase.added ? 'Local draft case' : 'Synthetic demo fixture'}</strong></div></div><div className="lib-dialog-actions"><Button variant="secondary" onClick={() => setSelectedCase(null)}>Close case</Button></div></div>
    </LibraryModal>}
  </section>;
}

const CONNECTIONS = [
  { id: 'braintrust', name: 'Braintrust', category: 'Evaluation provider', icon: Flask, tone: 'purple', description: 'Bring datasets, experiment results, and trace evidence into a campaign.', responsibility: 'Proposed evaluation and observability adapter', details: 'Use Braintrust as an optional provider for datasets, experiments, scores, and traces. Autoresearch would retain the campaign objective, candidate lineage, search budget, and promotion decision.', direction: 'Read evidence · publish experiments', records: ['Dataset and experiment identifiers', 'Pinned scorer and dataset versions', 'Scores, case outcomes, and trace references'], docs: { label: 'Braintrust on Cloudflare', url: 'https://docs.braintrust.dev/integrations/sdk-integrations/cloudflare' }, payload: { type: 'evaluation.import.requested', provider: 'braintrust', campaign_id: 'cmp-retrieval-01', experiment_id: 'demo-experiment-038', dataset_version: 'agent-tasks:v12', candidate_revision: 'demo:8e3c91a', mode: 'dry-run' } },
  { id: 'source', name: 'Source', category: 'Change provenance', icon: GitBranch, tone: 'blue', description: 'Link each candidate to an exact changeset and reproducible source revision.', responsibility: 'Proposed source-of-truth adapter for code and changesets', details: 'Source would provide immutable revision identifiers and change summaries. Every trial would pin its candidate revision so a successful result cannot accidentally approve a later change.', direction: 'Read revisions · link changesets', records: ['Repository and changeset identifiers', 'Exact candidate revision', 'Patch and base-revision references'], payload: { type: 'candidate.source.linked', campaign_id: 'cmp-retrieval-01', repository: 'gmackie/autoresearch', changeset_id: 'demo:cs-142', base_revision: 'demo:a17d92b', candidate_revision: 'demo:8e3c91a', mode: 'dry-run' } },
  { id: 'verify', name: 'Verify', category: 'Correctness evidence', icon: ShieldCheck, tone: 'green', description: 'Attach test outcomes, risk analysis, and seeded regression coverage.', responsibility: 'Proposed correctness verification handoff', details: 'Verify would assess the exact candidate revision and return check evidence. A high aggregate evaluation score would not override a failed required test or a missed critical defect.', direction: 'Request checks · receive evidence', records: ['Candidate revision and check contract', 'Required check outcomes', 'Critical regressions and artifact references'], payload: { type: 'verification.requested', candidate_id: 'candidate-038', revision: 'demo:8e3c91a', contract: 'agent-correctness:v3', required_checks: ['tenant-isolation', 'tool-permissions', 'source-revision'], mode: 'dry-run' } },
  { id: 'flightdeck', name: 'Flightdeck', category: 'Release delivery', icon: Stack, tone: 'orange', description: 'Hand an approved candidate to the right flight plan with its evidence.', responsibility: 'Proposed promotion-to-delivery handoff', details: 'Flightdeck would own the release pipeline and its deployment stages. Autoresearch would provide a frozen candidate, an approval reference, and evaluation evidence; accepting a candidate here would not deploy it.', direction: 'Submit promotion package', records: ['Frozen candidate artifact', 'Approval and evaluation references', 'Target flight plan and environment'], payload: { type: 'promotion.package.proposed', candidate_id: 'candidate-038', revision: 'demo:8e3c91a', flight_plan: 'agent-runtime-staging', evaluation_ref: 'demo:eval-038', approval_ref: 'pending', deploy: false, mode: 'dry-run' } },
  { id: 'adlc', name: 'ADLC / bob', category: 'Intent & execution', icon: UsersThree, tone: 'blue', description: 'Connect research goals to approved intent, tasks, and agent sessions.', responsibility: 'Proposed research-task and context adapter', details: 'ADLC / bob would supply the approved intent and related tasks. Autoresearch would return candidate findings and evidence so implementation agents can continue with the same constraints and decision history.', direction: 'Read intent · return findings', records: ['Intent, project, and task identifiers', 'Agent session references', 'Constraints, findings, and decision records'], payload: { type: 'research.finding.proposed', intent_id: 'demo:intent-067', task_id: 'demo:task-204', campaign_id: 'cmp-retrieval-01', candidate_id: 'candidate-038', status: 'holdout-pending', mode: 'dry-run' } },
  { id: 'open-approval', name: 'open-approval', category: 'Decision record', icon: CheckCircle, tone: 'green', description: 'Request and record approvals against a specific candidate and policy.', responsibility: 'Proposed approval and policy handoff', details: 'open-approval would evaluate policy and record the decision against the exact candidate and evidence bundle. Candidate changes would require a fresh decision rather than reusing an earlier approval.', direction: 'Request decision · read outcome', records: ['Candidate and evidence digests', 'Policy version and required approvers', 'Decision record and validity scope'], payload: { type: 'approval.request.proposed', subject: 'candidate-038', subject_revision: 'demo:8e3c91a', policy: 'agent-promotion:v2', evidence: ['demo:eval-038', 'demo:verify-038'], decision: 'pending', mode: 'dry-run' } },
  { id: 'atlas', name: 'Atlas', category: 'Ownership & catalog', icon: Database, tone: 'purple', description: 'Resolve service ownership, project context, and the people to involve.', responsibility: 'Proposed catalog enrichment adapter', details: 'Atlas would provide service and ownership context for research campaigns. It would remain the catalog; campaigns, trials, and evaluation evidence would stay in Autoresearch.', direction: 'Read catalog and ownership', records: ['Service and project identifiers', 'Owner-group references', 'Repository and environment relationships'], payload: { type: 'catalog.context.requested', service_id: 'demo:agent-runtime', include: ['ownership', 'repositories', 'environments'], campaign_id: 'cmp-retrieval-01', mode: 'dry-run' } },
  { id: 'cloudflare', name: 'Cloudflare', category: 'Execution platform', icon: Cloud, tone: 'orange', description: 'Explore Workers, Durable Objects, and storage for the research control plane.', responsibility: 'Proposed runtime and orchestration platform', details: 'The proposed architecture uses Workers for APIs, Durable Objects for coordinated campaign state, and durable storage for evidence and artifacts. Runtime provisioning and compute integrations are not implemented in this UI.', direction: 'Schedule work · retain evidence', records: ['Campaign coordination and event state', 'Bounded task and execution references', 'Evidence objects and storage metadata'], docs: { label: 'Cloudflare developer docs', url: 'https://developers.cloudflare.com/' }, payload: { type: 'trial.execution.proposed', campaign_id: 'cmp-retrieval-01', candidate_id: 'candidate-038', coordinator: 'durable-object', evidence_store: 'r2', budget: { max_trials: 50, max_cost_usd: 25 }, provision_resources: false, mode: 'dry-run' } },
];

export function ConnectionsView({ onToast = () => {} }) {
  const [selectedId, setSelectedId] = useState(null);
  const [filter, setFilter] = useState('all');
  const [copyState, setCopyState] = useState('');
  const selected = CONNECTIONS.find(connection => connection.id === selectedId);
  const shownConnections = filter === 'evidence' ? CONNECTIONS.filter(connection => ['braintrust', 'source', 'verify'].includes(connection.id)) : filter === 'handoffs' ? CONNECTIONS.filter(connection => ['flightdeck', 'adlc', 'open-approval', 'atlas'].includes(connection.id)) : CONNECTIONS;
  const inspect = id => { setSelectedId(id); setCopyState(''); };
  const copyPayload = async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(selected.payload, null, 2)); setCopyState('Copied sample payload'); onToast('Sample handoff payload copied. No request was sent.'); }
    catch { setCopyState('Clipboard unavailable. You can select the sample JSON below.'); }
  };

  return <section className="lib-view" aria-labelledby="lib-connections-title">
    <header className="lib-page-heading"><div><div className="lib-eyebrow">CONNECTED WORKFLOW</div><h1 id="lib-connections-title">Connections</h1><p>A research workspace that fits into the rest of your stack.</p></div><span className="lib-planned-summary"><CircleDashed size={17} /> 8 planned integrations</span></header>
    <div className="lib-connection-banner"><span className="lib-icon-tile"><PlugsConnected size={23} /></span><div><strong>Explore the handoffs</strong><p>These integration contracts are proposals. Nothing is connected, and no external requests are sent.</p></div><Badge variant="outline">Prototype</Badge></div>
    <div className="lib-connection-toolbar"><div className="lib-filter-group" aria-label="Filter connections">{[['all', 'All connections'], ['evidence', 'Evaluation & evidence'], ['handoffs', 'Team handoffs']].map(([id, label]) => <button type="button" key={id} aria-pressed={filter === id} className={filter === id ? 'lib-filter-active' : ''} onClick={() => setFilter(id)}>{label}</button>)}</div><span className="lib-secondary-copy">{shownConnections.length} integrations</span></div>
    <div className="lib-connection-grid">{shownConnections.map(connection => <article className="lib-connection-card" key={connection.id}><div className="lib-card-top"><span className={`lib-icon-tile lib-icon-${connection.tone}`}><connection.icon size={24} /></span><span className="lib-planned-pill">Planned</span></div><span className="lib-connection-category">{connection.category}</span><h2>{connection.name}</h2><p>{connection.description}</p><div className="lib-connection-card-bottom"><span>{connection.direction}</span><Button variant="secondary" onClick={() => inspect(connection.id)}>Inspect handoff</Button></div></article>)}</div>
    <div className="lib-responsibility-note"><BracketsCurly size={22} /><div><h3>Evidence travels with the candidate</h3><p>The proposed contracts carry exact revisions, versioned evaluations, and approval references. Each system keeps ownership of its part of the workflow.</p></div></div>

    {selected && <LibraryModal title={selected.name} subtitle={`${selected.category} · Proposed integration`} onClose={() => setSelectedId(null)} wide>
      <div className="lib-connection-detail"><DemoNotice>This is an illustrative contract. It is not a live API request, an installed integration, or a supported external schema.</DemoNotice><section><h3>{selected.responsibility}</h3><p>{selected.details}</p></section><div className="lib-records-panel"><div><span className="lib-small-label">DIRECTION</span><strong>{selected.direction}</strong></div><div><span className="lib-small-label">PROPOSED RECORDS</span><ul>{selected.records.map(record => <li key={record}>{record}</li>)}</ul></div></div><section><div className="lib-code-heading"><h3>Sample handoff payload</h3><Button variant="ghost" icon={Copy} onClick={copyPayload}>Copy JSON</Button></div>{copyState && <p className="lib-copy-status" role="status">{copyState}</p>}<pre className="lib-json"><code>{JSON.stringify(selected.payload, null, 2)}</code></pre></section><div className="lib-dialog-actions lib-dialog-actions-split">{selected.docs ? <a className="lib-docs-link" href={selected.docs.url} target="_blank" rel="noopener noreferrer"><FileText size={17} />{selected.docs.label}</a> : <span className="lib-secondary-copy">Contract proposal · no credentials required</span>}<Button variant="secondary" onClick={() => setSelectedId(null)}>Close</Button></div></div>
    </LibraryModal>}
  </section>;
}
