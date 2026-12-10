# Autoresearch: product and architecture

Status: durable measured retrieval and bounded JavaScript repository execution, broader repository planning, and explicitly marked production extensions. Updated December 10, 2026. [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md) records executable capabilities; [DEPLOYMENT.md](DEPLOYMENT.md) records the hosted release.

## Purpose

Autoresearch is a dedicated workspace for defining and running measurable improvement searches. A user can define ranked goals and guardrails, authorize a bounded retrieval or JavaScript-module search, follow experiments, understand regressions, and review exact candidate evidence. Frontend, backend and full-stack recipes extend that setup into durable plans; broader browser, package, API-load and database measurements need their own installed evaluators. Autoresearch sits beside Atlas and ADLC/bob as its own application, with explicit KanBanger project, Source repository and Runway deployment context.

The central question is: **what improved, against which evidence, within which constraints?** A higher average score alone is insufficient. The interface should expose affected cases, cost, latency, variability, and mandatory checks alongside the proposed change.

## Object model

| Object | Meaning |
| --- | --- |
| Project | Ownership and context linking a repository, service, or agent to its research work. |
| Campaign | A bounded optimization goal, search strategy, allowed mutation surface, budget, and stopping rules. |
| Evaluation definition | A versioned contract containing dataset snapshots, scorers, harness, metrics, and acceptance criteria. |
| Candidate | An exact code, prompt, configuration, or model artifact with a parent and an explicit hypothesis. |
| Run | One execution of a candidate against an evaluation definition and recorded environment. |
| Case result | Output, score components, errors, timing, cost, and trace evidence for one example and trial. |
| Decision | A recorded keep, discard, investigate, or promotion outcome tied to exact evidence. |

Keeping a candidate advances the search. Promoting it changes the approved baseline or releases an artifact. These are separate decisions. A campaign may improve task completion, reduce context or tool use, optimize model routing, improve a scorer, or benchmark code. Each requires its own metric direction and constraints; unlike metrics must not be collapsed into an unexplained universal quality score.

## Current product scope

The React and Cloudflare Kumo UI covers campaigns, candidate comparisons, datasets, scorers, runs, review decisions, and integration boundaries. A shared authorized backend persists workspace drafts, experiments, trial evidence, and review records. The interface targets desktop, tablet, and phone use; each release records the actual interactive/device verification performed.

Measured retrieval experiments execute a bounded lexical evaluator and retain actual observations and receipts. **Repositories** adds source import/preparation, explicit baseline and search actions, exact candidate inspection, final validation, approval and preview handoff. Its installed `workerd-module-v1` evaluator compiles a single JavaScript ES module and checks independent fixtures outside the candidate isolate. It measures actual module bytes and command execution, with no candidate network access or provider credentials. A separate synthetic mode remains illustrative.

The review path is campaign → candidate → matched case comparison → supporting evidence → decision. Six search methods operate on retrieval configurations or supplied finite repository file alternatives; selection policy and concurrency are separate. Repository plans still save/export with `executionStatus: not-executed`. Provider-reference cards and verified Source bytes do not establish current provider access or a completed deployment. [REPOSITORY-EXECUTION.md](REPOSITORY-EXECUTION.md) defines the executable module workflow; [REPOSITORY-PARADIGMS.md](REPOSITORY-PARADIGMS.md) retains broader evaluator requirements.

## Production ownership

| System | Proposed responsibility |
| --- | --- |
| Autoresearch | Campaigns, hypotheses, search policies, runner leases, budgets, candidate lineage, and evidence assembly. |
| KanBanger | Project ownership, task context, and the acceptance intent associated with the optimization work. |
| Braintrust, optional | Dataset and scorer integration, experiment results, traces, comparison, and annotation. |
| ADLC / bob | Authorizing intent, linked tasks, agent sessions, and discussion. |
| Source | Revisions and candidate patches. |
| Verify | Required verification and regression checks for an exact candidate. |
| open-approval | Auditable promotion decisions and policy-driven approvals. |
| Runway | Deployment and rollout of approved artifacts. |
| Atlas | Catalog references, service ownership, and discovery. |
| Nathan / Gatekeeper | Identity, group context, and authorization decisions. |

Braintrust should be an adapter rather than a required source of identity for every domain object. Preserve provider IDs alongside application IDs so results can be reconciled without conflating a campaign, a run, and a vendor experiment.

## Proposed Cloudflare and Effect architecture

The current implementation uses six SQLite Durable Object classes. WorkspaceDO owns authorization/discovery; CampaignDO/TrialDO retain retrieval and synthetic authority; RepositoryCampaignDO/RepositoryTrialDO coordinate repository groups and isolated assignments; DeliveryDO recovers approved downstream intents. Repository classes are added through migration `v4` without rewriting retrieval history. [BACKEND.md](BACKEND.md) is the implementation reference. The Workflows, Queues, D1, R2 and Effect allocations below remain proposed extensions.

A Workers API and remote MCP surface expose the same commands and queries. Effect services provide typed domain operations, validation, error handling, and replaceable provider clients; select and pin the supported Effect version during implementation. This document does not claim an Effect backend already exists.

A campaign Durable Object owns serialized campaign transitions, budget reservations, leases, and live subscriptions. Cloudflare Workflows orchestrates retryable stages and waits for runner callbacks or approval events. Queues buffers evaluation and export work. D1 holds queryable project indexes and review summaries; R2 holds content-addressed datasets, outputs, logs, and evidence bundles. These allocations are proposals based on the documented coordination, durable-execution, and queue capabilities.[1–3]

Compute executes through a runner interface. Use an appropriate isolated sandbox or container for code workloads; GPU training requires an explicitly provisioned GPU-capable runner. A Worker isolate is not the original autoresearch training environment. Workers resource limits must be considered independently of a campaign's experiment budget.[4]

Commands need idempotency keys, leased work needs expiry, and late results must be retained without replacing newer accepted state. Reserve budget before dispatch and reconcile actual usage afterward. Cancellation stops further dispatch and requests cancellation of leased work; it must not claim completed work was undone.

## Exact candidate evidence envelope

Every promotion request should bind: campaign and candidate IDs; parent and source commit; artifact and patch digests; evaluation-definition digest; dataset snapshot and split membership digest; scorer code/rubric and judge configuration; harness version; model/provider identity and parameters; runner image and relevant hardware; trial IDs and seeds where supported; case-level outcomes and unmatched cases; actual cost and timing; trace/log references; comparison baseline; gate results; and decision identity, time, and policy version.

Hash the canonical envelope and reference immutable artifacts. Changing the candidate, scorer, dataset, or execution definition invalidates evidence applicability and requires a new run or explicit reconciliation. A content hash establishes integrity, not trusted execution by itself. Authorization and runner attestation require separate design and verification.

### Architecture sources

1. [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/)
2. [Cloudflare Workflows](https://developers.cloudflare.com/workflows/)
3. [Cloudflare Queues](https://developers.cloudflare.com/queues/)
4. [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

Sources accessed December 6, 2026. Product allocations above are proposed design decisions.
