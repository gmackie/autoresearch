# Autoresearch — Experiment workspace

A standalone Kumo interface for research campaigns: **optimization contract → swarm search → candidate evidence → statistics → holdout → review**. It is a separate UI from Atlas and ADLC/Bob.

The prototype supports real Durable Object coordination when its runtime is configured. All proposals, agents, measurements, traces, case results, model costs, and holdout examples remain **synthetic**. No model provider, evaluation dataset, source repository, delivery system, or real agent process is invoked.

## Start here

- [Detailed implementation plan](docs/IMPLEMENTATION-PLAN.md): shipped capabilities, production design, delivery phases, and acceptance gates.
- [Production checklist](docs/PRODUCTION-CHECKLIST.md): reproducible checks, deployment boundaries, and operational handoff.
- [UI refinement](docs/UI-REFINEMENT.md): navigation, setup, monitoring, and analysis decisions.
- [Implemented backend](docs/BACKEND.md) and [ranked goal semantics](docs/RANKED-GOALS.md).

## Product experience

### Goals, constraints, and stopping

The four-part research editor supports eight reusable goals: task quality, context tokens, execution cost, p95 latency, tool calls, defect detection, handoff quality, and validation bits per byte. Custom metrics specify a name, key, unit, maximize/minimize direction, and optional target. Goals have distinct Primary, Secondary, Tertiary, and Quaternary ranks, with numbered ranks for additional objectives up to 16. The priority selector reorders the contract. Adding a second goal defaults to ordered priorities unless another comparison mode was explicitly chosen. Primary-only and Pareto selection remain available. [Ranked goal semantics](docs/RANKED-GOALS.md) cover strict tie-breaking, history preservation, and per-trial explanations.

Reusable constraints cover critical regressions, quality loss, latency, per-trial cost, permission boundaries, a frozen evaluation harness, and file scope. Custom constraints accept a metric, operator, threshold, and hard/soft severity. An unknown hard constraint blocks eligibility. Soft preferences remain visible without silently becoming hard gates.

**The iteration cap is optional.** An unset cap is stored as `null`; it is not replaced by a hidden default. Budget, elapsed time, plateau patience, reaching the primary target, and manual stopping are independent. A documented backend service capacity of 5,000 stored trials is separate from the user's iteration preference.

Changing objectives, constraints, selection policy, or allowed mutation scope after evidence exists creates a new campaign contract version. Prior evidence and pinned baseline/evaluator identity remain attached to the original version.

### Workspace navigation

Dashboard, Experiments, and Reviews form the main navigation. A selected experiment shares Monitor / Results / Candidates tabs. Setup uses Goals / Guardrails / Limits / Agents, and valid settings can be saved from any tab. Advanced metric settings and runtime details expand on demand; the four leading goal ranks remain visible. Results separates the decision summary, evidence, and trial ledger.

### Live research and swarms

Single-agent, parallel-explorer, and diverse-island configurations support 1–16 search agents and bounded simultaneous trials. These are configured roles for the synthetic runner, not live model-agent processes. The live workspace shows each candidate's phases, agent/island assignment, elapsed time, recorded outcome, hard-gate status, budget reservation, lineage, ordered events, and an expandable object/lease inspector.

`Start` admits work automatically. `Pause` prevents new admissions while existing work finishes. `Run one trial` admits one bounded attempt, even while paused. `Stop` cancels active assignments and fences late results. A trial is charged at most once; its reservation exists before execution starts.

### Statistics and evidence

The statistics workspace includes a direction-aware incumbent, baseline change, paired differences, a 2,000-resample exploratory percentile-bootstrap range, repeatability, constraint checks, an observed Pareto frontier, and a CSV ledger. Development, independent selection, and final holdout evidence are separate. Missing paired data is displayed as missing; aggregate holdout values do not acquire invented intervals. A single recorded duration is not labeled p95.

The bootstrap range describes supplied synthetic/representative rows. It does not correct for adaptive selection, multiple comparisons, repeated peeking, clustered cases, or curated samples, and it never authorizes promotion. More agents or Monte Carlo resamples do not create independent test observations.

Candidate detail, baseline comparison, synthetic case pairs, annotations, dataset/scorer drafts, a review queue, and JSON evidence export remain available. Reviews and holdout demo actions are browser-local; they do not deploy a candidate. The evidence manifest includes the goal contract, metric units and directions, constraints, phase/agent identity, pairs and repeat aggregates, plus explicit provenance.

## Runtime

`backend/worker.js` exports a SQLite-backed `CampaignDO` and `TrialDO`. One campaign object owns a hill climb's admission, reservations, stop rules, incumbent, and event stream; every newly admitted attempt has its own trial object. Existing completed examples are imported historical fixtures and do not launch runners.

Durable outboxes, deterministic identities, idempotent commands, lease epochs, callback versions, and alarm scheduling make retries and recovery explicit. Hibernating WebSockets provide committed event frames with cursors and bounded replay; stale or missing cursors recover through snapshots. The client merges all changed trials in a frame, deduplicates events, and reconciles snapshots.

The private Site serves its Vite app and a fixed server proxy. The service credential is an environment secret, never browser code. API calls require the Site's authenticated visitor header, same-origin mutation/upgrade requests, and an allowlisted route. The backend requires the service credential for every API, including WebSockets. Only its minimal health descriptor is public.

The campaign list, local review decisions, annotations, and drafts are browser-scoped in this prototype. Known remote campaign execution state persists in DOs. A multi-user workspace registry and production tenant authorization remain further work; the current Site is owner-private.

## Development

Run these commands from this workspace directory (`apps/research-workspace` in the GitHub repository).

```sh
npm ci
npm run dev
npm run build
npm run check
npm run check:integration
```

React + Vite + Tailwind CSS + `@cloudflare/kumo`. Direct component/icon imports keep build memory bounded. Vite builds the browser application; `scripts/build-worker.mjs` embeds its assets into `dist/server/index.js`, an ESM Worker with `default.fetch`. `.openai/hosting.json` identifies the Site. Do not edit generated files under `dist/`. The portable GitHub checkout omits the private Site identity; its build still produces the Worker bundle. Registering a Site supplies that hosting manifest.

Backend deployment source and configuration are in `backend/`. Supply server-only `RESEARCH_BACKEND_ORIGIN` and secret `RESEARCH_SERVICE_TOKEN` through the Site environment; set the matching token as a backend Worker secret. The example backend configuration enables logs and traces. See the backend document for routes and limits.

## Source guide

| File | Responsibility |
| --- | --- |
| `src/GoalEditor.jsx`, `src/goal-catalog.js` | Canonical optimization contract, presets, custom metrics and validation |
| `src/research-engine.js` | Shared admission, settlement, eligibility, ranking, stop and fork rules |
| `src/LiveWorkspace.jsx` | Live candidates, fleet, reservations, events and lifecycle inspection |
| `src/StatisticsWorkspace.jsx`, `src/statistics.js` | Paired evidence, repeatability, tradeoffs, ledger and research methods |
| `src/runtime-client.js` | Protected API, WebSocket cursor handling, snapshots and local review overlays |
| `backend/worker.js` | Durable coordination, per-trial lifecycle, outboxes, SQLite and replay |
| `worker/index.js` | Private Sites server proxy and embedded asset handler |
| `src/App.jsx`, `src/WorkspaceViews.jsx` | Shell, dashboard, experiment navigation, candidates, and reviews |
| `src/model.js` | Synthetic fixtures and export provenance |
| `docs/ARCHITECTURE.md` | Full target architecture and failure semantics |
| `docs/RESEARCH-EXPANSION.md` | Research synthesis, algorithms, statistics and proposed execution plan |
| `docs/BACKEND.md` | Implemented API, persistence model, security boundary and capacity |

## Verification

The build, eleven application routes, server-proxy boundaries, and twenty-four focused engine scenarios passed. A real SQLite fake-DO harness covered retry/duplicate delivery, budgets, rollback without broadcast, capacity, lease expiry and replay. Actual local workerd/Miniflare covered SQLite, real alarms, hibernating WebSocket delivery after eviction, replay, command idempotency, stop cancellation and state after a process restart. The installed local binary supports compatibility date `2026-11-25`; deployment configuration targets `2026-12-06`.

The earlier managed development preview was unavailable. The published private Site was subsequently verified in the authenticated connected browser, including a trial progressing through completion, live updates, released reservations and reconnection after reload. Device-layout verification remains separate from route-render checks. See [CLOSEOUT.md](docs/CLOSEOUT.md) for this release and [DEPLOYMENT.md](docs/DEPLOYMENT.md) for the runtime record.

## Deployment status

The user explicitly approved the runtime deployment. `autoresearch-lab-runtime` is deployed in the selected Graham.mackie Cloudflare account with SQLite `CampaignDO` and `TrialDO` namespaces, migration `v1`, logs, and traces. Its protected endpoint is `https://autoresearch-lab-runtime.gmac.workers.dev`. The private Site stores the matching backend address and service credential as server-only secrets. See `docs/DEPLOYMENT.md` for the deployment and verification record.

## Next execution integrations

Replace the synthetic runner with isolated, authenticated agent/evaluator workers. Pin task datasets, scorer and harness revisions, store reproducible artifacts and exact candidate digests, and meter actual model/tool consumption. Preserve budgets, fencing and immutable contracts. Use an independently authorized evaluator for final holdout and a deliberate human promotion decision. Braintrust, Source, Verify, open-approval, Flightdeck, Atlas, and ADLC/Bob remain defined integration points.
