# Autoresearch implementation plan

## Provider integration extension

The December 10 extension uses **KanBanger projects, Source repositories, and Runway deployments**. The implemented reference/contract/handoff foundation and the remaining authenticated catalog, repository resolution, deployment observation, and receiver rollout are specified with acceptance gates in [SYSTEM-LINKS.md](SYSTEM-LINKS.md). That document distinguishes current code from live integrations still requiring provider access.

## Repository paradigm extension

Frontend, backend, full-stack and custom recipes define ranked measurement goals, checks, mutation scope, command suggestions and evaluator/workload/environment pins. Their durable plans export with `executionStatus: not-executed`. A separate Repositories workflow now executes the installed `workerd-module-v1` profile against one JavaScript ES module and independent fixtures. Six methods run on both owned retrieval configurations and finite exact file alternatives: greedy, best of N, coordinate sweep, random search, random restart and a bounded beam archive.

[REPOSITORY-EXECUTION.md](REPOSITORY-EXECUTION.md) documents the delivered bounded R1–R6 slice: complete Source-export integrity, distinct scientific/candidate schemas, isolated execution, independent module measurements, live grouped search, final validation, exact review and durable Runway intent. [REPOSITORY-PARADIGMS.md](REPOSITORY-PARADIGMS.md) retains broader acceptance criteria for provider authorization, package/browser/load/database adapters and real preview completion. A verified Source import establishes byte identity, while current provider permissions remain separate.


Status: implementation roadmap updated December 10, 2026. The bounded measured workspace, shared authorization, runner and delivery protocols, and MCP surface are now implemented. [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md) records the P0–P7 code and verification boundary; [DEPLOYMENT.md](DEPLOYMENT.md) separately records hosted publication. Remaining broader-scale targets below are requirements, not achieved claims.

## 1. Outcome and current boundary

Build a standalone research workspace in which a person or authorized agent can define success, run a bounded search, understand every attempted change, and carry a reproducible candidate into verification and delivery. Keep the UI independent of Atlas and ADLC/Bob while sharing explicit contracts with those systems. The central product promise is an inspectable optimization process, including failed attempts, resource consumption, tradeoffs, and the reason a candidate was selected. Hill climbing is a search policy, not a proof of global optimality.

The source contains a runnable measured research slice:

| Area | Implemented in this repository | Remaining production work |
| --- | --- | --- |
| Goal setup | Presets/custom goals, ordered primary through quaternary and further ranks, selection modes, constraints, optional cap; installed scorer validation and immutable contracts | Additional metric families need actual evaluators and representative datasets |
| Repository workflows | Twelve plan recipes plus executable single-module profile, exact Source import, candidate tree/patch artifacts, command/evaluation pins and private fixtures | Automatic introspection and provider catalogs, package/browser/load/database profiles, real Runway preview completion |
| UI | Shared live workspace, Monitor/Results/Candidates, Repositories preparation/actions/evidence, durable review/drafts and explicit demo/measurement/plan modes | Record deployed interactive/device verification; large histories require pagination |
| Coordination | Six DO classes, including separate RepositoryCampaignDO/RepositoryTrialDO; scoped authorization, admission, fencing, alarms, retries and compact projections | Organization quotas, artifact offload, deployment-scale SLOs and retention/recovery policy |
| Research | Owned retrieval evaluator and independent module assertions/measurements; pinned inputs, actual observations, descriptive analysis and separate final validation | Broader independent evaluators, population/sampling design and validated adaptive-inference policies |
| Search and swarms | Six methods for retrieval configurations and finite file alternatives; frozen-parent groups, seeded samples/restarts, beam archive and parallel/island lanes; retrieval proposer adapter | Autonomous repository-edit proposers, independent model collaborators and equal-budget optimizer comparisons |
| Identity | Trusted Site subject, workspace membership/roles, scoped API/task/artifact/stream paths | Host-specific OAuth verification, organizational identity adapters and lifecycle operations |
| Delivery | Exact approved-digest intent, authenticated capability protocol, durable status/reconciliation and blocked unavailable state | Configure and verify actual Source/Verify/open-approval/Runway receivers |
| MCP | Versioned tools, resources, trial tasks, cancellation and workspace-backed subscriptions over the same API | Verify hosted OAuth and client interoperability; optional MCP Apps are not supplied |

Measured and synthetic campaigns are distinct. The installed benchmark measures actual query/document retrieval; it does not invent model tokens, provider bills, p95 latency or arbitrary scorer capabilities. Durable workspace projections cover authorized campaigns while exact trial evidence is fetched separately. External adapters stay unavailable until configured, and a successful research review is not permission to merge or deploy. [Current source](../README.md), [implemented backend](BACKEND.md), and [implementation status](IMPLEMENTATION-STATUS.md) define these boundaries.

This plan is the execution roadmap. [ARCHITECTURE.md](ARCHITECTURE.md) and [RESEARCH-EXPANSION.md](RESEARCH-EXPANSION.md) supply target architecture and research rationale; their illustrative schemas are not the current wire contract. The canonical goal contract lives in `src/goal-catalog.js`, scientific artifacts in `src/scientific-contract.js`, independent evaluation in `backend/scientific.js`, and shared admission/selection rules in `src/research-engine.js`. In `gmackie/autoresearch`, this workspace is added under `apps/research-workspace`; the existing training implementation stays at the repository root. Paths below are relative to the workspace unless stated otherwise. The release owner records actual verification and open gates in [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md).

## 2. Product flows and UI contract

**Define.** Create an experiment from a preset or custom goal, or choose a repository recipe to prepare a plan. Put the primary outcome first; add secondary, tertiary, quaternary or further objectives when useful. Keep name, rank and direction visible. Choose a search method separately from the ranked selection rule and worker count. Expand scorer details, target, unit and measurement definition when needed. Guardrails, Limits and Agents are independently editable tabs, with save available whenever the full contract is valid. An optional cap must remain visibly unset when absent.

**Run.** Monitor owns Start/Resume, Pause, Run one trial and Stop. Start admits work automatically within limits. Pause closes admission and lets current work finish. Run one trial admits one attempt without starting an unlimited loop. Stop cancels active assignments and fences late results. Show terminal state and settlement separately when real provider billing is unresolved. Show useful state rows and phase segments rather than making people interpret animation.

**Prepare a repository.** Inspect the recipe's goals and checks, verify command suggestions against the selected Source revision, declare allowed/protected files, and pin the harness, environment and workload. Save/export remains available without an installed evaluator. A `repository-plan` definition is still rejected by the retrieval campaign API. For executable module research, open Repositories, import the complete source bundle or runnable example, supply finite alternatives and compatible fixtures, and prepare the separate execution input. Preparation performs no candidate execution. Run the baseline before search; final validation locks the chosen exact candidate before owner/admin approval and preview handoff.

**Understand.** Results leads with the selected candidate's outcome, reference, deciding goal and explanation. Summary contains ranked comparison and tradeoffs; Evidence contains paired observations, guardrails and repeatability; Trial history contains every attempted candidate. Show exact values when rounded values would conceal the deciding difference. Distinguish a recorded historical decision from a comparison reconstructed now.

**Inspect and deliver.** Candidates shows the patch/configuration, parent, hypothesis, cases, traces, consumption and review state. Evidence links retain experiment, trial, contract and selected split. A later Verify result or review cannot silently rewrite the original search measurement. Delivery requires an explicitly authorized handoff for the exact candidate digest.

Across flows, preserve the selected experiment when switching views; return to the top on route changes; give fields and filters accessible names; support keyboard selection and visible focus; keep actions usable at phone and tablet widths. Preserve deep links to existing hash routes during the UI transition. Future route changes need redirects and stable resource IDs. Advanced details should be expandable, not discarded.

## 3. Goals, measurement and winner selection

### Canonical objective and constraint definitions

Extend the current objective record with a versioned `measurement` binding: scorer identity and digest, result schema, aggregation, observation unit, eligible split, missing-data rule and baseline reference. Bind labels to definitions; a key such as `retrieval_recall` does not implement a scorer. Registration must reject duplicate keys, invalid units, non-finite outputs and incompatible result types. Custom scorer code runs in the evaluator boundary, never as an expression evaluated by the dashboard.

| Existing preset | Current metric | Production definition that must be pinned |
| --- | --- | --- |
| Task quality | `task_quality` | Rubric/test definition, case weighting, judge configuration, aggregation |
| Less context | `input_tokens` | Token accounting source, context phases included, quality floor |
| Trial cost | `cost_usd` | Provider/compute usage components and price version; distinguish search spend from deployed serving cost |
| Tail latency | `p95_latency_ms` | Task population, request boundaries, timeout treatment, sample/quantile method |
| Fewer tool calls | `tool_calls` | Logical calls versus retries, counted tool categories, caching treatment |
| Defect detection | `defect_detection` | Seeded defects, required defects, detection rules and false-positive treatment |
| Handoff quality | `handoff_quality` | Versioned decision/constraint retention rubric and adjudicated examples |
| Validation loss | `val_bpb` | Dataset/tokenization, training checkpoint, loss computation and evaluation environment |

Hard guardrails determine eligibility before ranking. An unknown or unmeasured hard rule blocks selection. Tracked rules record observations without silently changing ranking. Model self-report is not sufficient proof of permission preservation, harness immutability or file-scope compliance: enforce those properties through independent policy, filesystem and evaluator checks. Show unbound rules during setup and prevent a production run from claiming they are enforced.

### Preserve the implemented comparison modes

`single` selects using the primary metric and tracks other metrics. `lexicographic` compares the full ordered vector, using the first unequal numeric value; later goals decide only after exact ties at earlier ranks. `pareto` retains non-dominated tradeoffs across the configured vector. The two-axis chart is a projection when more than two objectives exist. It must not claim to display the complete frontier. See [RANKED-GOALS.md](RANKED-GOALS.md).

Strict ordering protects higher priorities, but it does **not** guarantee meaningful optimization of every lower goal. With continuous or noisy primary measurements, exact ties may be rare. The initial production release should retain the implemented rule and explain it. A second, explicitly named policy can address this limitation: prespecified equivalence/degradation bands with an independent quality guardrail, or staged target attainment followed by optimization of the next goal. Neither should be inferred from rounded values or optional targets. Define reference anchoring, transitivity, tie behavior, missingness, sampling and plateau semantics before implementing such a policy; repeated small degradations must not accumulate unnoticed against a moving incumbent.

For example, strict ordering permits cost to decide only after equal quality. A future “quality within 0.5 percentage points of pinned baseline, then minimize cost” policy is a different scientific contract. Its tolerance must be visible, versioned and justified by the experiment owner. Targets remain desired outcomes, not weights or permissions to regress. Weighted composite scores are deferred until units, normalization, weights and explanation are explicit.

### Version scientific identity

Pin objectives and order, guardrails, selection policy, mutation scope, dataset/split digests, baseline artifact, scorers, harness, model configuration and runner image. Changes after a measured contract is pinned create a new scientific version, including before its first trial. Synthetic contracts fork once evidence exists. Budget, concurrency and operational deadlines can be audited execution-policy revisions when they do not alter the measurement definition; their effect on adaptive analysis still belongs in the record. Retain old IDs and evidence rather than overwriting them.

The existing `applyContractChange` covers the current scientific fields and preserves pinned fields. Production must extend that same server-authoritative distinction; UI-only validation cannot enforce immutability. Provide a contract preview/diff before creating the new version and a documented migration for older records.

## 4. Domain records and durable ownership

Preserve CampaignDO/TrialDO authority for retrieval and synthetic experiments. RepositoryCampaignDO owns repository search and RepositoryTrialDO owns each immutable development or holdout assignment; additive migration `v4` preserves the earlier namespaces. Keep full evidence outside aggregate hot state. Optional AgentSessionDOs should be introduced only when a real participant needs durable conversation, checkpoints or a mailbox. The following records define the authority split and future extensions:

| Record | Authority and important fields |
| --- | --- |
| Workspace | Durable membership, project/campaign index, quotas and projection cursor |
| Scientific contract | Immutable version, content digest, goals, guardrails, binding/split/environment identities |
| Execution policy | Revision, spend authorization, admission/time/plateau limits, concurrency and drain/cancel policy |
| Campaign | Contract/policy references, state, incumbent/frontier, admissions, reservations and event sequence |
| Candidate | Parent/artifact digests, hypothesis, patch/configuration, scope, origin lane and provenance |
| Trial/attempt | Candidate evaluation identity, repetition plan, lease epoch, runner assignment, progress and terminal outcome |
| Observation | Case/cluster ID, split, repeat/seed, metric value or missing/error reason, scorer/environment digest |
| Usage settlement | Reservation, provider request IDs, actual usage, price version, reconciled/unknown balance |
| Analysis | Input observation cursor/digests, code version, method/assumptions, result artifact and freshness |
| Review/handoff | Exact candidate/evidence digests, actor/policy, decision, idempotency key, downstream receipt |

Use typed schemas with explicit versions for commands, events, snapshots and artifacts. Separate application IDs from provider object IDs. Event envelopes should include workspace, campaign, trial, event ID, local sequence, contract version, causation/correlation IDs, actor and source/receipt timestamps. A sequence orders one authoritative stream, not the whole distributed system.

Proposed future workspace organization is `packages/contracts`, `packages/engine`, `apps/web`, `workers/control`, `workers/evaluator`, `workers/mcp`, `adapters/runners`, and `tests/runtime`. This is a future extraction within the research workspace, not permission to replace the repository's original training program. Extract incrementally when module growth warrants it; do not combine a directory migration with semantic changes to admission or comparison. Keep browser and server on the same versioned pure engine.

## 5. Admission, dispatch, cancellation and money

The existing backend already wraps shared admission/settlement rules with SQLite persistence and durable delivery. Preserve the following protocol for both explicit simulator and measured runner modes:

1. Authorize the command against workspace, experiment, operation and current policy. Persist its idempotency key and content hash. Return a conflict if the same key is reused with different content.
2. In the CampaignDO transaction, validate execution state, contract revision, count/concurrency limits and available reservation. Admit one candidate once, reserve its maximum authorized cost, increment the admitted counter and append dispatch work.
3. Commit before making a cross-object or provider call. Dispatch uses deterministic trial identity. A lost acknowledgement is retried against that identity rather than creating a second trial.
4. TrialDO initialization pins candidate, parent, evaluator and lease identity. Store progress before enqueueing callbacks. Every callback carries epoch, attempt and monotonic version.
5. Campaign ingestion rejects stale epochs, backwards phases, changed immutable admission data and duplicate settlements. It applies an accepted terminal result and its reservation change atomically, then publishes the committed update.
6. Persist the next outbox/lease/deadline wake-up. Recover incomplete work after eviction/restart without assuming that the process heap survived. Cloudflare alarms have at-least-once delivery and one scheduled alarm per object, so manage multiple due items in storage. [S1]

One admitted candidate consumes one iteration, including failed or canceled work. Transport retries consume no additional iteration. Evaluation repetitions are separately counted and charged. `maxIterations: null` remains no user count cap; the current stored-trial service ceiling is 128 for measured campaigns and 5,000 for synthetic campaigns, independent of the user cap, until pagination/offloading is implemented. Current 16-objective/16-agent caps are application limits, not tested throughput promises. [Backend limits](BACKEND.md#capacity-and-practical-limits)

Available authorization equals spend ceiling minus reconciled charges minus open reservations. Real reservations include proposal/reflection, generation, tools, evaluation/judging, retries and compute. Reserve before each bounded provider operation where costs can grow. Never dispatch an unbounded model/tool loop against the simulator's fixed `$0.78` reservation. Introduce actual usage records and provider/runner enforcement; an estimate alone cannot promise an absolute invoice ceiling.

The synthetic engine can release a canceled/expired reservation using its known cost model. A real cancellation acknowledgement does not prove that billing stopped. Keep an `unsettled`/`unknown usage` state, reconcile provider request IDs, and retain enough headroom for late charges. Duplicate results charge once; duplicate network delivery does not imply provider-side exactly-once execution. Do not automatically replay an ambiguous non-idempotent external action.

The browser now persists a command outbox before sending and reconciles with the original key after ambiguity or reconnect. CLI and MCP callers must likewise preserve the same user-intent key rather than generate a fresh key for an uncertain retry. The backend's key/hash semantics remain the authority; outbox state is subject-bound so an account change cannot replay another user's command.

## 6. Real runners and agent swarms

### Runner interface and first integration

The installed adapter supplies `capabilities`, `submit`, `status`, `cancel`, `checkpoint` where supported, and `reconcileUsage`. `submit` receives a trial/attempt/epoch, reservation allowance, candidate digest, immutable evaluation contract, input artifact references, scoped tool/network policy and deadline. It returns a stable provider handle. Completion returns observation/artifact digests, actual usage components, environment identity and a signed or authenticated execution receipt. Validate receipts against the active lease; signatures do not certify that the measurement method is scientifically sound.

The installed first harness is a deterministic owned retrieval benchmark with independent evaluation and bounded candidate configuration. A separate model-backed proposer adapter is available only through configured service binding and allowlist. A completed vertical slice must create an actual candidate artifact, execute a pinned evaluator, persist case observations, settle real usage, replay its evidence and pass a clean rerun. Keep the synthetic adapter as a clearly named demo/test mode. Do not let an unavailable production provider silently fall back to fabricated measurements.

The external service protocol still uses retrieval candidate/scorer schemas and forbids user code. The installed module profile uses the distinct `autoresearch.repository-runner.v1` protocol and repository tree/patch, workload and evidence contracts. It runs JavaScript through Worker Loader with private expected answers outside the isolate. Additional execution environments must retain that separation. Do not reuse a Source baseline tree digest for a modified candidate or treat a Runway deployment reference as an execution receipt. The immutable retrieval capsule and upgrade/replay tests remain unchanged. [Repository runner plan](REPOSITORY-PARADIGMS.md#repository-runner-implementation-plan)

Keep compilation, model calls and GPU jobs outside CampaignDO. Select Workers, isolated containers/sandboxes or external compute through adapter capabilities. Each assignment receives only its candidate inputs, scoped repository/artifact access and bounded credentials. Prevent candidate code from changing the harness, reading final holdout data or writing accepted scores. Use separate proposer and evaluator identities. Pin dependency/build inputs; record cache hits and cache-key provenance.

### Two levels of swarm

Search lanes explore different candidates; collaboration agents work inside one trial. Preserve this distinction in state and UI. A search lane owns seed, parent-selection policy, hypothesis, queue and allocation. A collaborator owns role, tool policy, task, lease, checkpoint and artifacts. The campaign remains the admission/budget authority, and the evaluator remains the measurement authority.

Sequential, parallel and island coordination are implemented for retrieval configurations and bounded repository file alternatives. Record the parent used at admission and the reference used at settlement. Group methods freeze their parent until every admitted member settles. Repository search has independent island scopes; retrieval's configured eligible migration remains a separate mechanism. Broader migration should move exact artifacts with explicit policy, not private conversations indiscriminately. Repository proposal configurations are deduplicated; independent final validation deliberately reevaluates an exact candidate.

Bound messages, context retrieval, tool calls, token use and concurrent runs. Use artifact handoffs for hypotheses, findings and constraints; require provenance and preserve contradictory evidence. Add an optional AgentSessionDO only when durable per-agent state is needed. Strategy names such as evolutionary or reflective optimization require a real tested adapter; existing configuration labels are not evidence of an algorithm implementation.

Benchmark optimizers against replay, random search and sequential hill climbing under equal total spend and wall-clock envelopes. Track time/cost to a threshold, eligible gain, failed-trial cost, duplicate proposals and diversity across independent campaign seeds. Increasing agent count is not, by itself, improved research efficiency. The cited research and adapter candidates are in [RESEARCH-EXPANSION.md](RESEARCH-EXPANSION.md#search-strategies-and-the-evidence-behind-them).

## 7. Research validity, statistics and artifacts

A production experiment must state the target population, independent case/cluster unit, estimator, sample plan, stochastic repetitions, missing-data rule and comparison policy. Cases, repetitions, candidate hypotheses and agents are different counts. Record failed and timed-out observations; excluding them after seeing outcomes can distort the selected result. Pin case weighting and required slices before selection.

During search, descriptive charts may update continuously. The current descriptive paired analysis covers supplied observations, including actual benchmark cases; the synthetic UI also retains its exploratory 2,000-resample paired percentile-bootstrap range. Neither grants a confirmatory guarantee after repeated peeking or adaptive candidate selection. Cluster-aware summaries require the explicitly declared cluster unit. More resamples do not add observations. Retain that warning beside method details and exports. Production analysis jobs should support paired/cluster-aware methods with reviewed assumptions, numerical fixtures and independent implementation comparisons. Defer sequential confidence claims until an explicitly named method and multiplicity policy are validated. [Existing research rationale](RESEARCH-EXPANSION.md#a-statistics-contract-for-every-campaign)

Separate development, selection and final holdout identities and access. The proposer can use authorized development traces; final holdout is accessible only to an independent evaluator. Record every holdout access and release policy. If its result informs another candidate, it is no longer untouched final evidence. Neither a hidden dataset name nor an aggregate-only response makes repeated consultation statistically independent.

Store immutable, content-addressed datasets/manifests, patches, model/tool transcripts, case outputs, traces, usage receipts, analysis results and reviews in R2 or a configured compatible artifact service. Metadata contains media type, size, digest, producer, contract/candidate identity, retention policy and sensitivity. Authenticate downloads at access time; issue short-lived scoped access where necessary. Redaction must produce a distinct artifact with provenance rather than mutating the original silently.

An evidence export should reproduce the exact candidate and evaluator, disclose incomplete inputs, and include the full ranked vector, guardrails, source observations, selection history, uncertainty method, actual spend, holdout access history and downstream receipts. Hashes establish integrity and identity; they do not establish trusted execution, representative sampling or correctness. Cache analysis by the complete scientific input digest and observation cursor, never by candidate label alone.

## 8. Realtime views and query surfaces

The existing selected-campaign API and WebSocket journal are the starting point. Preserve event-after-commit delivery, cursor deduplication, snapshot reset after gaps, versioned callbacks and explicit reconnect state. Keep the transport cursor distinct from the engine's research-event sequence. On data gaps, do not show a healthy Live badge until resynchronization is complete. [Snapshot/replay contract](BACKEND.md#snapshot-and-websocket-contract)

The durable workspace registry and projection feed are implemented. Campaigns publish compact summaries through an outbox; the projection applies each version once and exposes its freshness watermark. The workspace list, total spend and review counts then survive browser changes and cover all authorized experiments. Registry/projection state supports discovery; it must never authorize a reservation or declare a candidate accepted. Rebuild projections from authoritative records and test delayed or duplicate summary delivery.

Proposed query additions include paginated campaigns/trials, case-observation pages, artifact manifests, analysis jobs, review history, and a filtered event feed with explicit cursor/retention behavior. Selectors support experiment, time range, goal, outcome, lane, split and contract. Return small summaries and exact UI/resource links for agent clients; bulk evidence remains paginated or artifact-based.

Separate observation ingestion from visualization. Stream summaries and freshness markers to dashboards; fetch token-level traces only for an opened inspector. Analysis artifacts identify the newest observation covered. A dashboard can therefore show live trial state while honestly showing that its statistical analysis is catching up. Benchmark display coalescing without dropping raw evidence.

## 9. Tenant, identity and operational isolation

The Site proxy derives the verified visitor identity, and the backend resolves workspace membership and action policy for commands, snapshots, streams, artifacts and tasks. Owner, admin, editor and viewer roles are implemented. Additional policy attributes for project, environment, data classification, budget and purpose remain extensions. Integrate Nathan/Gatekeeper through an adapter rather than making their availability implicit.

Tenant-scoped deterministic object identities are implemented; legacy unscoped data requires an explicit authorized migration. Existing `campaign:<id>` names cannot simply be relabeled without discovering or mapping stored objects. Preserve legacy records read-only during migration, write an audited old/new identity mapping, and verify counts/digests before directing traffic. Avoid a global synchronous registry call for every case or token; use appropriately scoped, revocable execution grants and explicit authorization checks at boundaries.

Keep service credentials server-side, rotate them with an overlap/rollback procedure, and separate runner, evaluator and delivery grants. Apply bounded input sizes, concurrency and workspace quotas. Logs should contain IDs, timings and policy decisions without raw secrets or sensitive prompts by default. Define retention/deletion and export procedures for metadata, artifacts, replicas, review history and derived projections; legal obligations must be established for the actual deployment and data, not inferred from this prototype.

## 10. MCP surface: versioned capabilities, not hidden orchestration

The implemented remote research MCP adapter uses the same command/query services as the UI. It must not have a separate scheduler or bypass budgets, tenancy, holdout isolation and approval policy. Publish a capability page that says what is available, simulated, read-only or unavailable.

Pin a protocol version and SDK conformance matrix. The current official 2026-07-28 revision uses a stateless core, `server/discover`, per-request version/capability metadata and `subscriptions/listen`. It removes transport sessions and SSE resumability. Therefore application command idempotency and research event replay must remain explicit; reconnecting an MCP stream does not replay the research journal automatically. If 2025-11-25 clients are supported, isolate their older handshake/transport behavior in a compatibility adapter. Do not mix method sets within one advertised version. [S2]

| Proposed tool family | Scope and result |
| --- | --- |
| `research_capabilities`, `goal_presets_list`, `scorers_list` | Versioned capabilities and executable measurement bindings |
| `experiments_list`, `experiment_get`, `experiment_validate` | Filtered discovery, snapshot and validation without execution |
| `experiment_create`, `experiment_fork`, `experiment_configure` | Exact normalized contract, scientific version and policy revision |
| `experiment_start`, `experiment_pause`, `experiment_step`, `experiment_stop` | Idempotent admission controls with acknowledgement and resource links |
| `trials_list`, `trial_get`, `trial_compare`, `trial_trace` | Evidence summaries, provenance and bounded trace/artifact retrieval |
| `analysis_create`, `analysis_get`, `evidence_export` | Reproducible analysis/export with input digests and durable job handles |
| `research_tasks_list`, `events_read` | Application job discovery and cursor-based research history |
| `review_prepare`, `handoff_prepare`, `handoff_dispatch` | Exact evidence package and policy-authorized downstream operation |

This table retains the broader proposed tool families. The exact installed tool names and schemas are in `worker/mcp-catalog.js`; do not infer that every proposed family is advertised. These are application tools, not protocol methods. Read tools return structured content with schemas and concise textual summaries. Mutation tools require idempotency keys and expected revisions; annotations accurately describe destructive/read-only behavior but are not authorization controls. Use resources/templates for contracts, experiments, trials, evidence and event pages, and prompts only for repeatable workflows with explicit inputs. Stable filtered UI URLs help users inspect more detail without flooding a model context.

For long work, use the optional `io.modelcontextprotocol/tasks` extension when both sides support it. The current extension exposes `tasks/get`, `tasks/update` and `tasks/cancel`; create a durable task before returning its handle. `research_tasks_list` above is deliberately an application discovery tool, because the current extension does not provide the older `tasks/list` method. Treat cancellation as a request whose eventual runner and billing state must still be reconciled. Subscribe to supported task/resource notifications with `subscriptions/listen`; keep raw research event cursors in the application API. [S3]

Use the HTTP authorization specification for protected resource metadata, audience-bound access tokens and authorization-server discovery. Do not pass the Site's backend service token to MCP clients. Follow the chosen protocol's current client-registration and security requirements instead of inventing a login flow. [S4] Elicitation and supported multi-round-trip features are negotiated capabilities; absence must produce a clear alternative or unsupported result. New implementations should not adopt deprecated Roots, Sampling or Logging features: pass explicit artifact/resource references, integrate with the configured model-provider API, and use OpenTelemetry or stderr as appropriate. Prefer Client ID Metadata Documents for registration; retain deprecated Dynamic Client Registration only in the documented compatibility path. [S2]

An optional MCP App can display the same Monitor/Results summaries with authenticated links and explicit actions. It must declare only the extension/features actually implemented. Keep model-visible evidence, UI-only state and authorization separate, and test hosts with and without app support. The standalone responsive site remains the complete product surface.

## 11. Integration contracts

| System | Autoresearch consumes | Autoresearch produces and boundary |
| --- | --- | --- |
| KanBanger | Workspace/project identity, linked work and acceptance intent | Research status/evidence links through an authorized provider path; no invented project-to-Source-ID mapping |
| Source | Pinned checkout/tree, allowed paths, isolated candidate workspace, dependency/artifact cache | Candidate digest, patch and lineage; no automatic merge authority |
| Verify | Pinned evaluator/test manifest, required contracts, build/test results and artifacts | Exact candidate verification request; receives signed/versioned result, not a rewritten search score |
| open-approval | Policy evaluation and authorized decision for exact scope | Candidate/evidence digest, requested action and constraints; automation may approve only under established policy |
| Runway | Environment/capability metadata and release status | Authorized deployment/handoff request and rollback criteria; trial success alone does not deploy |
| ADLC/Bob / Atlas | Approved intent, repo/task context, constraints and permitted artifacts | Research summary, selected candidate and reusable evidence links; interfaces stay separate |
| AI Gateway / model providers | Scoped inference and usage receipts | Bounded, traceable calls through a configured adapter; no assumed provider credentials |
| Braintrust / other evaluation stores | Versioned datasets, scorers, experiment/trace references | Optional mirrored results with stable identities; local contract/budget authority remains intact |

Every handoff carries tenant/workspace, contract, candidate and evidence digests, request ID, actor/policy identity, desired action and expiry where applicable. Record both admission and downstream completion receipts. A timeout is an unknown delivery state until reconciled; do not blindly submit another release. Model the delivery state independently from trial completion, eligibility and review.

## 12. Sequenced work packages and acceptance gates

These increments are ordered by dependency. Their bounded implementation is recorded in [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md); the acceptance column below preserves the broader production gate, including scale and external integrations that need environment-specific evidence.

| Increment | Concrete deliverables | Acceptance gate |
| --- | --- | --- |
| P0 — Close the prototype | Refined UI, linked documentation, committed source/build provenance, private publication record | Existing checks pass; browser paths tested or their exact verification limit recorded; simulation boundary remains visible |
| P1 — Durable workspace | Workspace index/feed, server-backed drafts/reviews, tenant identity, scoped object mapping, client command outbox | Two browsers see the same authorized list; duplicate/ambiguous retry does not duplicate work; cross-workspace reads/writes/streams denied |
| P2 — Scientific inputs | Versioned contracts, executable scorer registry, immutable dataset/split/artifact manifests, baseline replay | A contract resolves all required scorers and artifacts; changing a scientific input forks; missing hard measurements block eligibility |
| P3 — Real single-runner slice | Isolated runner/evaluator, usage reservations and reconciliation, persisted observations and receipts | Actual candidate and evaluation reproduce; crash/cancel/duplicate callback cannot double-settle; unknown billing stays visible |
| P4 — Real search and swarms | Sequential optimizer, parallel lanes, island migration, scoped collaborators/checkpoints | Concurrent admissions conserve budget; lane failures recover; parent/reference provenance survives; duplicate artifact proposals are controlled |
| P5 — Research evidence | Analysis jobs, independent selection/holdout, case/cluster rules, reproducible exports, durable review | Analysis reproduces from pinned inputs; held-out data stays inaccessible to search; missing data/selection limits remain explicit |
| P6 — MCP and integrations | Version-pinned OAuth MCP, tasks/resources/subscriptions, UI links, Source/Verify/open-approval/Runway adapters | UI and tools enforce the same policy; task/stream reconnect recovers; exact-digest handoff reconciles without duplicate delivery |
| P7 — Operational readiness | Tracked workerd/failure harness, load/cost tests, migration/rollback/restore, observability and runbooks | Defined workload meets agreed SLOs; backup recovery verified; canary and rollback retain evidence and fencing |

P1 and P2 can proceed in parallel once schemas are coordinated. P3 depends on both; P4 depends on real usage and evaluation. MCP read tooling can begin after P1/P2, but execution tools must wait for the same P3 guarantees as the UI. Downstream deployment dispatch waits for P5's evidence and an authorized integration policy.

For each work package, assign a named engineering owner, reviewer and evidence artifact before execution. Break delivery into changes that can be reviewed independently: contract/schema, pure engine behavior, storage/API, UI, and deployment. Maintain an explicit implemented-capabilities manifest so a future agent cannot infer completion from a plan or connection card.

## 13. Verification, observability and release

`npm run check:all` builds and runs focused engine, scientific, runner, delivery, UI, runtime/workspace client, MCP and proxy checks, followed by backend, workerd, bridge, ranked-runtime, workspace, delivery-workerd and bounded load/recovery suites. Setup and exact boundaries are in [scripts/integration/README.md](../scripts/integration/README.md). These cover different boundaries: route rendering does not prove interactive/mobile behavior, and a build does not prove durable recovery. A tracked harness is not a passing result; use the release verification record for the exact commands and observed outcomes, including environment limits.

Repository gates additionally cover scientific/candidate integrity, finite-domain search, Source export, serialized material/assignment bounds and scoped evidence UI, followed by actual Worker Loader and repository DO integration. The native Source qualification is separately recorded in [REPOSITORY-QUALIFICATION.md](REPOSITORY-QUALIFICATION.md). A blocked Runway intent verifies the research-side handoff boundary; it does not satisfy the broader real-preview gate.

Add focused invariants for contract forks, mixed metric directions, lower-rank decisions, missing measurements, exact-versus-rounded comparisons, Pareto eligibility, admitted-count rules and reservation conservation. Exercise real SQLite, alarms, hibernation, restart, lost acknowledgements, stale epochs, duplicate/out-of-order results, canceled dispatch arriving late, failed transaction without broadcast, replay gaps and exhausted service capacity. Verify tenant checks and artifact access separately from happy-path execution. Use a small deterministic real evaluator as the end-to-end fixture.

Browser verification should cover create/edit/reorder, custom metric validation, unset iteration cap, save from every tab, one-trial/run/pause/stop behavior, consistent experiment context, Results split/history controls, candidate inspection, review gates, reload/reconnect and exports. Check keyboard/focus and 390px, 768px and desktop layouts; record actual observations, not CSS breakpoints as proof of compatibility.

Instrument command latency, dispatch/outbox age, reservation/unknown-spend balance, lease loss, stale-result rejection, duplicate suppression, observation ingestion lag, analysis freshness, stream reconnect/reset and projection lag. Correlate tenant-safe campaign/trial/provider IDs across traces. Alert on stuck work and unexplained balances, not merely a quiet paused experiment. Separate synthetic candidate cost from Cloudflare/provider billing.

A proposed first load gate is 20 active experiments with four concurrent trials each, mixed 1,000-case evidence sets, 30 connected viewers and reconnect bursts. Use a fake provider for repeatable control-plane load, then a separately authorized bounded real-provider test. Proposed initial service targets are p95 command acknowledgement below one second and p95 committed-event visibility below two seconds under that workload; these are targets to measure and revise, not achieved claims. Measure Worker/DO CPU, writes, bandwidth and actual charges before setting a price or making scale claims.

Release schema/API changes through compatibility tests, private/staging deployment, a bounded canary experiment and recorded health gates. Make migrations additive where possible. A UI rollback must not roll back persisted trial identity or erase accepted evidence. Document credential rotation, projection rebuild, stuck-outbox repair, artifact restoration and data-retention operations. Keep backend and Site version identities in the release record; publishing the Site does not implicitly deploy a new DO implementation.

## 14. Decisions, risks and completion criteria

| Question or risk | Recommended default / required resolution |
| --- | --- |
| Lower goals rarely decide under exact ties | Ship honest strict semantics first; add a separately reviewed versioned tolerance/staged policy only with explicit reference and inference rules |
| Search exploits a weak scorer | Separate evaluator identity; include adversarial/required cases; make evaluator improvement its own campaign |
| Workspace totals become stale | Durable registry/projection feed with watermark; never advertise selected-campaign data as globally live |
| Provider timeout produces unknown cost | Persist request/receipt identity and unsettled balance; reconcile before releasing authorization |
| Concurrency collapses diversity | Explicit lane seeds/parents/migrations; measure duplicates and equal-budget optimizer performance |
| MCP hosts implement different revisions | Pin conformance matrix and isolate compatibility adapter; advertise only supported capabilities |
| Full history overwhelms one object/browser | Paginated control records, incremental aggregates, artifact offload and bounded replay; profile before raising caps |
| Repeated holdout consultation leaks confirmation | Independent access policy, audit history and retirement/refresh rules |
| “Approval” is mistaken for deployment | Separate review, authorization, delivery admission and completion receipts |
| Data deletion conflicts with reproducibility | Document retention and deletion policy; mark unavailable artifacts and invalidate unreproducible evidence claims |

A production research release is complete when an authorized user can define a reproducible contract, run real bounded work, disconnect/reconnect without duplicating intent, inspect honest statistics and every attempted candidate, export reproducible evidence, and submit an exact authorized downstream handoff. Operational failure and cancellation must preserve accounting and provenance. The current source supplies that bounded measured workflow, plus an explicit synthetic demonstration mode. Broader organizational autonomy requires the remaining external receiver, hosted identity, statistical design, scale and disaster-recovery gates recorded in the implementation status and operations checklist.

## Primary references checked for this plan

The referenced mechanisms are platform/protocol facts; the architecture, defaults, tool names, milestones and service targets above are application design proposals.

- **[S1]** Cloudflare, [Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/), checked December 7, 2026. Single scheduled alarm and at-least-once execution support the persisted due-work/outbox design.
- **[S2]** Model Context Protocol, [2026-07-28 key changes](https://modelcontextprotocol.io/specification/2026-07-28/changelog), checked December 7, 2026. Version/transport/subscription changes require an explicit compatibility strategy.
- **[S3]** Model Context Protocol, [Tasks extension, 2026-07-28](https://modelcontextprotocol.github.io/ext-tasks/specification/2026-07-28/tasks.html), checked December 7, 2026. Durable task creation, polling/update/cancel and cooperative cancellation inform the proposed adapter.
- **[S4]** Model Context Protocol, [HTTP authorization, 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), checked December 7, 2026. Protected resource metadata, audience/resource boundaries and discovery inform remote access.
- Research papers and algorithm-specific primary sources are collected in [RESEARCH-EXPANSION.md](RESEARCH-EXPANSION.md#primary-sources); their results are not performance claims for this implementation.
