# Autoresearch: product and architecture

Status: interactive UI prototype and proposed production design. Updated December 6, 2026.

## Purpose

Autoresearch is a dedicated workspace for measuring and improving agent behavior. A user should be able to define an improvement goal, authorize a bounded search, follow experiments, understand regressions, and decide whether the resulting candidate deserves promotion. It sits beside Atlas and ADLC/bob as its own application.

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

## Prototype scope

This prototype uses React and Cloudflare Kumo to explore campaigns, candidate comparisons, datasets, scorers, runs, review decisions, and integration boundaries. The experience should support a compact desktop workspace, two-pane tablet inspection, and focused mobile views. Progress bars and status rows make ongoing work inspectable without requiring a diagram.

All displayed experiments and performance values are illustrative. Interactive controls operate on browser-local demo state. Simulated activity is not a running agent, a compute job, or a live event feed. Browser persistence is local to the browser and is not a shared durable backend. Integration descriptions are design proposals, not connection status. No UI action in this prototype should claim it submitted a real approval, deployed a revision, changed a repository, or launched paid inference.

The intended review path is campaign → candidate → matched case comparison → supporting trace → decision. Creating or pausing a demo campaign, filtering regressions, inspecting a dataset, and recording a local decision should make that workflow concrete. Backend execution, real credentials, multi-user authorization, and external writes are subsequent implementation work.

## Production ownership

| System | Proposed responsibility |
| --- | --- |
| Autoresearch | Campaigns, hypotheses, search policies, runner leases, budgets, candidate lineage, and evidence assembly. |
| Braintrust, optional | Dataset and scorer integration, experiment results, traces, comparison, and annotation. |
| ADLC / bob | Authorizing intent, linked tasks, agent sessions, and discussion. |
| Source | Revisions and candidate patches. |
| Verify | Required verification and regression checks for an exact candidate. |
| open-approval | Auditable promotion decisions and policy-driven approvals. |
| Flightdeck | Deployment and rollout of approved artifacts. |
| Atlas | Catalog references, service ownership, and discovery. |
| Nathan / Gatekeeper | Identity, group context, and authorization decisions. |

Braintrust should be an adapter rather than a required source of identity for every domain object. Preserve provider IDs alongside application IDs so results can be reconciled without conflating a campaign, a run, and a vendor experiment.

## Proposed Cloudflare and Effect architecture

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
