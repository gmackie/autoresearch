# Autoresearch — Research workspace

A standalone Kumo interface and Cloudflare runtime for **ranked goals → bounded search → measured evidence → holdout → review → approved handoff**. The UI stays independent of Atlas and ADLC/Bob.

The workspace supports **actual repository code experiments**, deterministic retrieval experiments, and clearly labeled synthetic examples. The installed repository profile compiles and evaluates one JavaScript ES module in an isolated Worker, searches supplied file alternatives, and preserves command receipts and independent test evidence. Workspace, campaign, trial and handoff state is durable. External runner/model and delivery adapters require compatible service bindings and credentials; their absence never becomes a fabricated success.

It also supports **twelve frontend, backend, full-stack and custom repository experiment recipes**, with durable plans and JSON exports. Six search methods execute over both retrieval configurations and finite repository file alternatives. Browser, package/shell, database and additional-language evaluators remain extensions; their recipe exports retain `executionStatus: not-executed`.

## Live experiment monitoring

Open **Live monitor** from the workspace navigation (or **Watch live** on the dashboard) for a single realtime view of retrieval/agent experiments and repository runs. It shows actual running searches, in-flight trial counts, versioned goal results, iteration admission, failed or blocked states, recent activity, stream connection health, and last observed refresh timestamps. Click a run to inspect it and open its full live evidence view. Filtering and the selected inspector work at phone and tablet widths.

The workspace WebSocket supplies committed updates. Repository projections use an authorized bounded index refresh triggered by that stream, with a 15-second fallback. There are no fabricated running experiments, and locally archived demo data is not displayed as a live fleet. [Realtime monitor contract and recovery](docs/MONITORING.md) describes freshness, data authority and operating limits.

## Run a repository experiment

Open **Repositories**, load the runnable example or import an execution input, and prepare the pinned source and evaluation bundle. Run its baseline, start the bounded search, inspect each candidate's evidence, then validate the exact selection on separate held-out cases. An owner or admin can approve passed validation and request an immutable Runway preview handoff. Missing receiver configuration produces a durable blocked intent.

Use the Source import panel for a complete native acquisition export, raw Git commit and exact file contents. Verification establishes byte and Git identity; it does not grant current Source access or connect a provider catalog. [Executable repository research](docs/REPOSITORY-EXECUTION.md) explains the input format, installed measurements, actions, limits and recovery behavior.

## Start here

- [Implementation status](docs/IMPLEMENTATION-STATUS.md) maps the P0–P7 plan to current code and remaining deployment/scale gates.
- [Executable repository research](docs/REPOSITORY-EXECUTION.md) documents the installed module profile and bounded R1–R6 workflow; [repository qualification](docs/REPOSITORY-QUALIFICATION.md) records the separately observed Source-acquisition and local execution evidence.
- [Detailed plan](docs/IMPLEMENTATION-PLAN.md) describes the broader architecture and scientific contract.
- [Operations runbook](docs/OPERATIONS.md) covers migrations, rollback, credentials, recovery, retention and measured limits.
- [Evaluator compatibility](docs/EVALUATOR-COMPATIBILITY.md) explains the immutable scoring module and old-to-new runtime upgrade check.
- [KanBanger, Source, and Runway](docs/SYSTEM-LINKS.md) documents saved provider references, scientific pinning, exact handoffs, and the remaining live-connection rollout.
- [Repository recipes and search methods](docs/REPOSITORY-PARADIGMS.md) covers the twelve presets, six implemented methods, measurement semantics, and the concrete repository-runner rollout plan.
- [Scientific contracts](docs/SCIENTIFIC-CONTRACTS.md), [runners](docs/RUNNERS.md), and [delivery](docs/DELIVERY.md) document executable interfaces and evidence.
- [Production checklist](docs/PRODUCTION-CHECKLIST.md) and [closeout record](docs/CLOSEOUT.md) separate repeatable checks from release observations.

## Product experience

Dashboard, Live monitor, Experiments, Repositories and Reviews form the main navigation. A selected retrieval experiment shares Monitor, Results and Candidates; Repositories provides preparation, execution stages, candidate inspection and exact evidence detail. The editor groups Goals, Guardrails, Limits and Search and saves from any tab. Advanced details expand on demand. Project, code & deployment links a KanBanger project, an immutable Source revision, and a Runway plan or deployment. References survive drafts, evidence, and agent handoffs; live catalogs remain explicitly unconnected.

Primary, secondary, tertiary and quaternary goals are visible and reorderable; additional goals are supported up to sixteen. Ordered priorities compare exact values in order, so a lower goal decides only after higher goals tie. Primary-only and Pareto modes remain distinct. Optional targets do not imply weights or tolerances. [Ranked goal semantics](docs/RANKED-GOALS.md) explain selection and versioning.

The iteration cap is optional and stays `null` when unset. Budget, duration, plateau, target attainment and manual stopping remain independent. Service capacity is separately bounded. `Start` admits within limits, `Pause` drains existing work, `Run one trial` admits one bounded attempt, and `Stop` fences active work. Single-trial cancellation leaves other search lanes running.

## Repository recipes and search

Choose a recipe for frontend page speed, bundles, accessibility or visual consistency; backend API latency, throughput, database efficiency or resource use; full-stack critical journeys or performance; test reliability; or a custom experiment. Recipes supply ordered objectives, required checks, mutation scope, and an evaluation plan. Editable command suggestions cover JavaScript/TypeScript, Python, Go, Rust, and custom stacks. They are stored as exact argv arrays; generic package and shell commands need their own installed adapter.

Repository plans save to shared drafts and download as versioned specifications with `executionStatus: not-executed`. Readiness lists Source pins, harness/environment/workload digests, required Runway preview references, and compatible evaluator requirements. A separate repository execution input binds actual files and fixtures to `workerd-module-v1`, whose exact `autoresearch-js build`, `test` and `evaluate` adapter commands dispatch installed code. The installed profile measures a single module's behavior and compressed size; a full page-speed or API-load recipe still needs its independent evaluator.

Search method, winner selection, and agent concurrency are independent controls:

| Search method | Implemented behavior |
| --- | --- |
| Greedy hill climb | One bounded mutation from the eligible incumbent |
| Best of N | Alternatives from one frozen parent; selection waits for the group |
| Coordinate sweep | Exhaust allowed alternatives of one parameter before advancing |
| Random search | Reproducible independent samples from the bounded space |
| Random restart | Restart a plateaued lane while preserving the global best |
| Beam search | Retain and expand a bounded archive of distinct eligible parents |

Each trial created under an explicit search policy pins its parent, operator, method, and seed. Cohorts survive restarts; pending comparisons cannot reach holdout or review. Real stop boundaries resolve only admitted evidence and record truncated groups. The old evaluator capsule and missing-policy contracts retain their original identity. Evolutionary, Bayesian, and annealing optimizers are not claimed by these methods.

## Real measurements

The owned retrieval benchmark measures actual query/document matches using a pinned ranker. Its four default goals are relevant-evidence recall, precision, context terms and executed comparisons. The evaluator enforces tenant visibility, required-case regressions and immutable harness identity. A small owned dataset has distinct development, selection and holdout splits; validated workspace datasets can use the same installed evaluator.

The retrieval experiment pins dataset and split digests, baseline artifact, scorer bindings, implementation identity and candidate configuration. Its existing evaluator and contracts retain their original representation. Unsupported metrics do not acquire imaginary scorers; missing required measurements block eligibility.

Repository experiments use distinct immutable contracts and candidate tree/patch artifacts. The module profile compiles actual candidate JavaScript, checks expected results outside its isolate, and measures entry-module gzip bytes, build/suite duration, failures and flakiness. It receives no expected answers, credentials or external network capability. Fresh repetitions and separate final validation are explicit; these observations do not establish browser performance, API capacity or population-wide generalization.

Each trial returns immutable candidate and evidence artifacts, actual observations, paired case results, exploratory analysis, ancestry, checkpoint and receipt. One execution is one recorded rerun. Context terms are not model tokens; an execution duration is not p95 latency. Owned execution makes no external model call: external charges are zero while Cloudflare infrastructure billing remains explicitly unpriced.

Parallel workers explore separate admitted candidates. Island search keeps local ancestry and records configured best-eligible migration. These deterministic lanes can use the installed benchmark without paid models. Model-directed work uses a separately configured, bounded proposer or authenticated external runner. Strategy names alone do not certify an evolutionary or reflective optimization algorithm.

Holdout is an explicit server operation for an eligible candidate. Releasing held-out evidence locks further adaptive search in that experiment. A durable review records the exact candidate and evidence; downstream handoffs require matching approval. Neither a high score nor a local chart authorizes deployment.

## Durable workspace and access

`WorkspaceDO` owns the shared campaign index, membership, drafts, datasets, annotations, reviews, handoff projections and workspace feed. Owner/admin/editor/viewer roles are checked for HTTP reads, mutations and streams. The Site proxy supplies the verified visitor subject; caller-provided research identity is not trusted. Object identities are scoped to the authorized workspace.

`CampaignDO` and `TrialDO` retain retrieval/synthetic admission and execution. `RepositoryCampaignDO` owns repository groups, selection, final validation and approval; each development or holdout assignment has its own `RepositoryTrialDO`. `DeliveryDO` owns one approved handoff, including capability checks, a dispatch lease, status reconciliation, receipt and projection outbox. Command identities, hashes and lease fences make retries explicit. Hibernating WebSocket feeds provide committed cursors and snapshot recovery; repository event history is separately paginated.

The browser has a durable command outbox for ambiguous requests. Workspace snapshots cover all authorized experiments; the selected experiment adds its detailed stream. Local sample data remains available when reviewing the demonstration, with its synthetic provenance visible. Remote authorization failures do not silently become local success.

## Agents and integration surface

The Site includes a versioned MCP implementation with tool discovery, workspace/experiment/contract/evidence resources, trial tasks, single-trial cancellation, and workspace-backed subscriptions. Authentication stays at the hosting boundary; the backend service secret is never an MCP client credential. Supported protocol behavior is defined in `worker/mcp-catalog.js` and checked by `scripts/check-mcp.mjs`; successful hosted OAuth provisioning must be verified separately from local protocol tests.

Source, Verify, open-approval and Runway handoffs use exact-digest service-binding protocols. Missing receivers show `blocked`. Configured receivers must advertise idempotent submission, status by intent and artifact verification. A lost acknowledgement leads to status recovery, not a new operation. Current actions create a draft, verification request, approval evidence request or preview; production rollout needs downstream authorization. New Source/Runway handoffs require the exact pinned context. Historical Flightdeck intents keep their original binding and identity.

## Development and verification

Run from `apps/research-workspace` in the GitHub repository:

```sh
npm ci
npm run dev
npm run check:all
```

`check:all` builds first, then runs engine/scientific/runner/delivery/UI/client/MCP/proxy checks and sequential workerd integration suites. Use the pinned lockfile and Node 24. The proxy check needs the freshly generated `dist/server/index.js`.

The isolated runtime suites cover authorization, two concurrent measured lanes, WebSocket replay, workspace and trial persistence, held-out search locking, review gates, unknown usage, handoff acknowledgement loss, restart and delivery projection. A bounded contention suite runs six workspaces, twelve campaigns, twenty-four measured trials and six workspace streams. It prints its actual local timing and makes no production scale or invoice claim.

React, Vite, Tailwind and `@cloudflare/kumo` build the UI. The Site Worker embeds its assets and proxies authenticated requests. Portable source builds without private Site identity; hosting registration supplies `.openai/hosting.json`. Backend deployment uses the separate configuration in `backend/wrangler.example.jsonc`. Keep generated output, dependencies, credentials and runtime databases out of portable source exports.

## Source guide

| Source | Responsibility |
| --- | --- |
| `src/system-links.js`, `src/SystemLinks.jsx` | Typed provider references, validation, pinned identities and concise setup |
| `src/GoalEditor.jsx`, `src/goal-catalog.js` | Ranked goals, guardrails, limits and agent setup |
| `src/repository-recipes.js`, `src/RepositoryPlan.jsx` | Repository recipes, exact command plans, readiness and exports |
| `src/RepositoryWorkbench.jsx`, `src/RepositoryExecution.jsx`, `src/repository-client.js`, `src/repository-evidence.js` | Repository preparation, execution actions, live summaries and scoped evidence loading |
| `src/source-acquisition.js`, `src/repository-contract.js` | Complete Source import verification, repository scientific identities and artifact-derived measurements |
| `src/repository-search.js`, `backend/repository-inputs.js` | Six finite-file search methods, complete comparison groups and bounded preparation |
| `backend/repository-runtime.js`, `backend/repository-projection.js` | Separate repository campaign/trial authority, recovery and compact projections |
| `runner/` | Installed module profile, private fixtures, isolated execution, assignment protocol and implementation pin |
| `src/search-policy.js`, `scripts/check-search-policy.mjs` | Six versioned search methods, mutation operators and invariant checks |
| `src/scientific-contract.js`, `backend/scientific.js` | Canonical scientific identity, installed scorers, bounded imports and actual evaluation |
| `src/research-engine.js` | Admission, selection, cancellation, reconciliation and stop rules |
| `backend/runner.js` | Persistable assignments, owned runner, authenticated service adapter and bounded model proposal |
| `backend/workspace.js`, `backend/auth.js` | Shared records, roles, scoped identities and workspace projection |
| `backend/worker.js` | API, CampaignDO and TrialDO coordination |
| `backend/delivery.js`, `backend/delivery-do.js` | Exact approved handoff and recovery |
| `src/runtime-client.js` | Durable intent, workspace feed, selected experiment and reconnection |
| `worker/index.js`, `worker/mcp.js`, `worker/mcp-catalog.js` | Hosting identity, fixed backend bridge and MCP operations |
| `scripts/integration/` | Isolated actual-runtime and recovery checks |

## Deployment boundary

The private Site and backend are separate releases. Read the release record for the actual deployed version and migrations; a working local build does not update either service. The backend exports six Durable Object classes: additive migration `v4` adds the two repository classes while preserving `v1`–`v3` and their established namespaces. Repository execution additionally needs the Worker Loader binding. External paid runners, model providers and downstream products are enabled only when their bindings and credentials are configured and verified.

The original training project remains at this repository's root. This workspace adds an independent research control surface; it does not replace that training implementation.
