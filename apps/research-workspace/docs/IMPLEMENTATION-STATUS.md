# Implementation status

Updated December 10, 2026. This document describes the current source and the checks that exercise it. It is separate from the hosted deployment record in [DEPLOYMENT.md](DEPLOYMENT.md). A configured protocol adapter is not evidence that an external provider or delivery system has been connected.

## Runnable product boundary

The workspace can run an actual bounded retrieval experiment: register its scientific contract, pin the baseline and dataset, admit candidate configurations, evaluate real cases, compare ordered goals, persist observations and receipts, coordinate concurrent search lanes, and inspect the results through authorized shared views. Synthetic demonstrations remain a separate explicit mode.

Four SQLite Durable Object classes provide authority: WorkspaceDO owns membership, discovery and durable records; CampaignDO owns admission, reservations and selection; TrialDO owns runner execution and progress; DeliveryDO owns an approved downstream intent and recovery. The Site UI and MCP adapter use the same authorized backend paths. There is no separate MCP scheduler.

The first measured harness is deliberately narrow. It evaluates a bounded retrieval/ranking configuration against expected relevant documents. It does not execute arbitrary uploaded code, train a model, mutate an external repository, or imply that every preset has a production scorer. Unsupported measurements fail validation. External model and delivery integrations require an explicitly configured service binding and authenticated receiver.

## Repository recipes and search methods

The repository planning surface now supplies twelve versioned recipes across frontend, backend, full-stack, verification, and custom workloads. Each includes goals, checks, measurement semantics, suggested search behavior, and editable command/file/evaluation plans. Plans persist through durable workspace drafts and export with `executionStatus: not-executed`. JavaScript/TypeScript, Python, Go, Rust, and custom command templates are suggestions that must be verified against the selected Source snapshot.

The executable owned-retrieval search supports greedy, best-of-N cohorts, coordinate sweeps, independent random search, per-agent random-restart trajectories, and a bounded continuous beam archive. Policy and admitted step identities are bound into measured assignment/evidence provenance. Ranked goal selection and worker concurrency remain separate choices. Legacy campaigns without an explicit policy retain their original behavior and representation.

Repository execution remains `runner-required` even when all plan pins have valid shapes. The installed service runner is also retrieval-specific; it cannot run a frontend build, browser suite, API load test, or full-stack preview. [REPOSITORY-PARADIGMS.md](REPOSITORY-PARADIGMS.md) records the exact shipped boundary and R1–R6 plan for a distinct repository runner/evaluator, with KanBanger, Source, and Runway acceptance gates.

## KanBanger, Source, and Runway

The current source stores explicit provider references, pins their identity into measured contracts, propagates them through assignments and evidence, and requires complete context for Source/Runway handoffs. Reference edits fork with server-resolved ancestry; display metadata can be corrected without changing the scientific identity. A new MCP read exposes the same records.

Live catalogs and external deployment observations are not connected. The Site-specific connector eligibility operation was unavailable during this release, KanBanger had no callable connector, and Runway reads required reconnection. The UI reports References only. [SYSTEM-LINKS.md](SYSTEM-LINKS.md) contains the exact interfaces, implemented/blocked matrix, and staged rollout acceptance criteria.

## P0–P7 delivery matrix

The original plan is retained in [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md). The following table distinguishes implemented code from remaining organizational and production acceptance work.

| Package | Implemented and executable | Verification surface | Remaining gate |
| --- | --- | --- | --- |
| P0 — Product workspace | Concise experiment setup, ordered primary through quaternary and further goals, constraints, optional iteration cap, repository recipes/plans, search controls, Monitor/Results/Candidates and evidence views; explicit measured/demo/plan states | UI renderer, repository-plan validation, proxy checks, release browser verification | Record deployed source/build identity and actual interactive/device coverage for each release |
| P1 — Durable workspace | Workspace registry/feed, membership roles, tenant-scoped object identity, durable drafts/datasets/annotations/reviews, command idempotency and persisted browser command outbox | Workspace workerd suite, client/proxy checks, bounded recovery suite | Larger histories need pagination/artifact offload; organization-wide quotas, retention/deletion and backup policy remain deployment work |
| P2 — Scientific inputs | Immutable contract, scorer and harness identity, dataset/split manifests, candidate and baseline artifacts, validated dataset registration, typed observation import; scientific edits fork a pinned experiment | Scientific contract and runner checks; workspace evaluator path | Additional metric families need installed independent evaluators and representative datasets; arbitrary custom scorer execution is unavailable |
| P3 — Real execution | Owned deterministic evaluator; authenticated external-runner protocol; assignment/epoch/attempt identity; receipts and evidence validation; reservation, cancellation and cumulative usage reconciliation | Runner checks, real workspace workerd execution, legacy accounting/fence checks | External runner must be configured, capability-checked and validated against actual provider billing; infrastructure charges remain unpriced |
| P4 — Search and swarms | Six owned-retrieval search methods; frozen-parent cohorts, coordinate operators, seeded samples/restarts, bounded beam archive; parallel/island lanes, parent/seed provenance, checkpoints and eligible migration; bounded model-proposer adapter | Focused search behavior, runner ancestry/cancellation checks, persisted measured workerd workloads | Repository mutation domains and independent model collaborators require their compatible configured adapters; no claim that more lanes outperform sequential search at equal spend |
| P5 — Research evidence | Actual case observations, descriptive paired analysis, exact ranked decisions, artifact integrity, separate selection/holdout evaluator access, durable digest-bound review and final search lock | Scientific and workspace checks, reproducible benchmark reruns | Adaptive-inference guarantees, power/representativeness and generalization require a separately reviewed study design |
| P6 — MCP and handoffs | Versioned research MCP tools/resources/trial tasks/subscriptions; shared policy enforcement; Source, Verify, open-approval and Runway service-binding adapters with immutable legacy Flightdeck compatibility; exact review/evidence binding; durable ambiguous-delivery reconciliation | MCP protocol checks, nine delivery scenarios, actual-workerd delivery restart with one submission | Verify hosted OAuth/client interoperability and each configured receiver; no provider is invented and research approval does not authorize merge or production rollout |
| P7 — Operations | Tracked deterministic and workerd recovery suites; bounded contention test; additive migrations; rollback, credential, retention, restore and observability runbook | Complete `npm run check:all` release gate plus recorded hosted smoke | Agree production SLOs and budgets; load-test representative scale, verify platform disaster recovery and operational ownership before broader rollout |

## Measured versus simulated output

A benchmark trial carries `mode: measured`, `synthetic: false`, its candidate and contract digests, real observations, the evidence digest, an execution receipt and usage settlement. The evaluator verifies its installed function identity against the pinned contract. External results must match the same scientific identities and reproduce the installed evaluator's evidence before they are eligible.

The four installed default measurements are relevant-evidence recall, precision, context term count and executed comparisons. They are not model-token accounting, serving latency or a generalized task-quality claim. One owned evaluation is one execution; deterministic replay demonstrates reproducibility, not independent statistical replication. Case counts, repeat counts and candidate counts remain distinct.

The owned evaluator performs no external model operation. Its external-provider charge is zero; Cloudflare infrastructure billing is explicitly unpriced, and its invoice is not marked complete. A service runner's unknown or canceled usage retains reservation until an authenticated final cumulative receipt reconciles it. Late overrun records the actual charge and blocks further admission. It does not retroactively alter a historical scientific decision.

## Current bounded evidence

The focused runner suite covers reproducibility, immutable ancestry, measured edit forks, per-trial cancellation, authenticated protocol capabilities, ambiguous submit recovery, tampered/incomplete evidence, unknown usage, late charges and provider allowlists. The engine suite preserves legacy accounting and selection behavior. Search checks exercise method-specific admission/selection, pinned operators, cohort barriers, seed replay, restart/beam behavior, and compatibility. Repository-plan checks exercise exact commands, path/pin validation, draft normalization, readiness, and explicit non-execution. Use the current release record for observed test counts and results.

The shared provider-link suite covers identity normalization, partial drafts, credential rejection, and safe URLs. The actual-workerd linked-context suite covers persistence, live projections, authorization, pinned edits, MCP reads, and parent/child lineage.

The delivery suite covers exact review/intent identity and receiver behavior. Its actual-workerd companion runs the production DeliveryDO with a compatible fake receiver, drops the first submit acknowledgement, restarts the entire local runtime on the same SQLite state, and reconciles success. The fixture expects one submission and one status request; no production downstream system is contacted.

The bounded recovery workload uses six independent workspaces, twelve campaigns, twenty-four actual benchmark trials, two lanes per campaign and six workspace streams. It checks duplicate command suppression, authorization isolation, ordered stream progress, terminal evidence and process restart. One local run observed 1,191 ms elapsed for the admission/completion workload and 441 ms API p95 over 79 samples. These are observations from that host and workload, not production SLOs, sustained throughput evidence or an estimate of Cloudflare charges.

Local workerd verification defaults to compatibility date `2026-11-25`; the deployment example targets `2026-12-06`. Record the exact tested date. Process restart with retained SQLite proves local recovery; namespace loss and cross-account disaster recovery remain separate unverified boundaries.

## Where to operate and extend

Use [OPERATIONS.md](OPERATIONS.md) for release, migration, rollback and incident procedures, [RUNNERS.md](RUNNERS.md) for runner/proposer setup, [DELIVERY.md](DELIVERY.md) for downstream receiver contracts, and [SCIENTIFIC-CONTRACTS.md](SCIENTIFIC-CONTRACTS.md) for evaluator and dataset rules. [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md) is the release gate; it does not turn an unchecked deployment item into an implemented feature.

Run all checks from the workspace package root with `npm run check:all`. A passing test suite is necessary release evidence. Hosted authentication, publication, real external integrations, retention policy and measured operating limits must be recorded for the environment that actually runs the application.
