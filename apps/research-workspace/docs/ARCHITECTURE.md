# Autoresearch: durable campaigns, trials, and agent swarms

> Status: This is the original target architecture. The private UI now runs behind a server-side Site proxy and connects to the deployed CampaignDO/TrialDO runtime. [BACKEND.md](BACKEND.md) describes implemented API and storage behavior; [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) is the current production roadmap. Proposed tables and integrations below are not all implemented.

Status: production architecture proposal supporting the interactive prototype. Sources checked December 6, 2026. The UI's simulated activity must not be described as Cloudflare execution.

## Design decision

Use **one SQLite-backed CampaignDO per hill climb and one SQLite-backed TrialDO per potential try**. A campaign coordinates admission, budgets, search state, and conclusions; each trial coordinates its own work, evidence, retries, and participants. Create AgentSessionDOs only for agent sessions that need independent durable conversation or tool state. Model calls, compilation, benchmarks, and GPU training run behind a separate runner interface.

This follows Cloudflare's guidance to choose the logical unit of coordination as the object boundary. A Durable Object has its own transactional storage; another object cannot access that storage directly. Consequently, a campaign-to-trial operation is a recoverable protocol, not a shared database transaction.[1][2]

```mermaid
flowchart TD
  UI["Dashboard and MCP clients"] --> API["Workers API · Effect services"]
  API --> C["CampaignDO · search authority"]
  C --> T["TrialDO · one potential try"]
  T --> A["AgentSessionDO · optional"]
  T --> R["Isolated runner pool"]
  T --> E["R2 · evidence artifacts"]
  T --> C
  C --> P["Queryable projections"]
  C --> W["Hibernating dashboard WebSockets"]
```

The diagram expresses proposed responsibilities. It does not imply that those services have been provisioned or connected.

## Object ownership

| Component | Authoritative state | Deliberately outside it |
| --- | --- | --- |
| CampaignDO | Versioned objective contract, constraints, stop rules, admitted iteration count, spend reservations, swarm lanes, candidate index, incumbent/Pareto frontier, decision log, compact event sequence | Full token streams, bulk outputs, source checkouts, training execution |
| TrialDO | Candidate identity, immutable parent/patch references, execution definition, agent assignments, lease epoch, attempt and replicate records, stage state, case summaries, artifact references, result settlement | Other trials' mutable state and final campaign budget authority |
| AgentSessionDO, optional | One participant's messages, checkpoint, task lease, tool-policy scope, durable mailbox | Unrestricted cross-project memory or the authoritative evaluation score |
| Worker API/MCP | Authentication, authorization, input schemas, routing, rate limits, typed Effect services and provider adapters | Process-local durable campaign state |
| Runner | Isolated checkout/container/compute session, model/tool execution, benchmark process | Authority to rewrite the objective, scorer, holdout, or approval policy |
| R2 | Immutable datasets, patches, logs, traces, outputs, evidence envelopes | Scheduling decisions |
| Projection store | Searchable cross-campaign views and aggregate dashboards | Authoritative acceptance or reservation decisions |

Use deterministic names such as `tenant/{tenantId}/campaign/{campaignId}` and `tenant/{tenantId}/trial/{trialId}`. The authenticated tenant is resolved by the API, not trusted from a client-supplied string. Store application IDs and provider IDs separately. One namespace class can serve many instances; a new campaign does not need a new DO class.

## The campaign contract

A campaign names what is being optimized and how improvement will be measured. A goal preset supplies a default metric, unit, direction, measurement method, and suggested constraints. Custom goals must supply the same structure; arbitrary text alone is not an executable scorer.

```json
{
  "goal": {
    "metric": "task_success_rate",
    "direction": "maximize",
    "unit": "percent",
    "minimumMeaningfulChange": 2.0,
    "scorer": "task-success@3"
  },
  "constraints": [
    {"metric": "critical_failures", "operator": "eq", "value": 0, "kind": "hard"},
    {"metric": "p95_latency_ms", "operator": "lte", "value": 5000, "kind": "hard"},
    {"metric": "input_tokens", "operator": "minimize", "kind": "secondary"}
  ],
  "stop": {
    "maxIterations": null,
    "maxSpendUsd": 50,
    "deadline": null,
    "target": 95,
    "plateau": {"completedIterations": 20, "minimumGain": 0.5}
  },
  "swarm": {
    "searchLanes": 4,
    "maxConcurrentTrials": 8,
    "maxAgentsPerTrial": 3,
    "strategy": "islands"
  }
}
```

These values are illustrative policy settings, not measured recommendations. `maxIterations: null` means **no count-based ceiling**. The UI should say that directly; it must not silently substitute a finite cap. Other chosen stop conditions still apply. If the user chooses no automatic stop, display “manual stop” explicitly and require the same preexisting spending authorization as any autonomous run. Do not invent permission to purchase additional inference or compute.

Separate hard gates, secondary objectives, and informational observations. A constraint that lacks a bound scorer is marked **unbound / requires implementation** and cannot be advertised as enforced. Natural-language restrictions such as “preserve the public API” need a concrete contract test, policy check, or explicit human review gate.

Pin dataset and split digests, scorer versions, judge configuration, harness, allowed mutation surface, baseline, model identity, and runner environment before comparison. Changes to those fields create a new contract version and a visible comparison boundary. Increasing a count or spend ceiling can be an audited policy revision without rewriting old results.

## Iterations, repetitions, and state machines

An **iteration** is an admitted candidate attempt. A failed or canceled admitted attempt still consumes that iteration. A scheduler retry with the same idempotency key does not consume another slot. Repeated evaluation seeds within one candidate consume evaluation/compute budget but do not masquerade as additional candidate proposals. Keep all three counters visible: proposed candidates, admitted iterations, and completed evaluation repetitions.

| Campaign state | Meaning |
| --- | --- |
| Draft | Contract incomplete or not yet started |
| Running | New trials may be admitted within the selected limits |
| Pausing | Admission closed; active work is being checkpointed or drained |
| Paused | Durable state retained; no new dispatch |
| Stopping | Cancellation requested; resource settlement is incomplete |
| Completed | Target, plateau, count, spend, deadline, or manual completion reached |
| Failed | A campaign-level fault needs intervention |

Trial execution states are `proposed → reserved → queued → running → scoring → completed`, with explicit failed, canceled, and lease-lost exits. Keep/discard, eligibility, and promotion are separate dimensions. A completed trial can be ineligible; a kept candidate can still await final holdout evidence; an approved candidate is not automatically deployed.

## Admission, leases, and budget correctness

All swarm lanes request admission from the campaign. A synchronous SQLite transaction validates campaign status, contract version, remaining iteration slots, concurrency, and remaining authorized spend; writes the reservation; increments counters once; and appends an outbox item. Use parameterized SQL and consume cursors synchronously. Do not hold `blockConcurrencyWhile()` across provider calls or long-running work.[2]

Define available spend as `authorized ceiling − settled actual spend − open reservations`. The estimate includes proposing/reflection, generation, tool calls, evaluation, judging, retries, and compute. A serving-cost objective is separate from the cost of discovering that candidate.

Dispatch the outbox item after the local transaction. `TrialDO.initialize(reservationId, contractDigest, candidateDigest)` is idempotent. If dispatch succeeds but its response is lost, replaying it returns the same trial. If the campaign crashes between reservation and dispatch, the durable outbox and an alarm resume it.

Every runner assignment has an incrementing lease epoch and a scoped identity. Heartbeats and callbacks carry trial ID, epoch, attempt ID, and an idempotency key. A late result from an older epoch is preserved as stale evidence but cannot replace the active attempt. Provider calls also use provider-supported idempotency where available; do not assume an RPC retry makes an external side effect exactly once.

The TrialDO publishes a terminal settlement event through its own outbox. Campaign ingestion deduplicates it and reconciles actual cost and unused reservation atomically. A failed runner is not proof that billing stopped. Release its reservation only after the selected timeout/cancellation/reconciliation policy accounts for possible late usage. A reservation cap controls dispatch; a literal hard bill ceiling also requires enforcement at each provider/runner boundary.

There is one alarm slot per DO. Persist all due work and set the alarm to the next deadline: lease expiry, outbox retry, delayed dispatch, or retention cleanup. Alarms are at-least-once and have limited automatic retries, so all handlers need durable deduplication and explicit recovery after exhaustion.[3]

## Agent swarms

Support two independent axes:

1. **Search swarm:** multiple lanes propose different candidate artifacts. Strategies may be best-first hill climbing, random exploration, reflective optimization, or islands that periodically exchange eligible candidates.
2. **Execution swarm:** several agents collaborate inside one trial, such as proposer, implementer, evaluator, and critic. The trial remains one candidate evaluated by the pinned independent harness.

A lane stores its parent policy, seed, hypothesis, strategy, queue, budget allocation, and observed improvement. An execution participant stores role, task, model/provider, tool scope, lease, cost, and outputs. Show both levels so “eight agents” cannot be confused with “eight independent experiments.”

Use explicit artifact handoffs and mailbox messages. Agent output cannot directly update the accepted score or campaign incumbent. Candidate exchange across islands records the source lane, candidate digest, and migration event. Deduplicate equivalent patches/configurations by canonical digest, with a separate mechanism to request a genuine repeated measurement of the same artifact. The statistical sample unit is an evaluation case or independent cluster, not the number of agents that discussed it.

Workflows can implement the retryable stages of a trial and wait for runner or approval events. Keep CampaignDO/TrialDO authoritative and Workflows operational; duplicated transitions are idempotent. Workflow steps can retry and should use idempotent effects. Large or indefinite campaigns should create bounded per-trial workflows rather than putting the entire search in one ever-growing workflow history.[4]

## Realtime transport and event replay

Persist an event and its resulting state before broadcasting. Each stream has a monotonic sequence and events include campaign/trial IDs, event type, contract version, origin sequence, timestamp, trace reference, and schema version. A campaign sequence orders campaign updates; it does not claim a global order for all objects.

The UI first obtains a consistent snapshot with cursor `S`, then subscribes after `S`. On reconnect it sends the last applied cursor, deduplicates replayed events, detects gaps, and requests a fresh snapshot when retention has passed. A heartbeat/freshness indicator distinguishes connected, reconnecting, stale, paused, and simulated data. Never keep displaying a green “live” status after an event gap.

Campaign WebSockets carry summaries: trial admitted, phase changed, metric checkpoint, reservation changed, candidate kept, constraint failed, and decision recorded. Full trace tokens stream only to a selected trial inspector or are retrieved by artifact reference. Coalesce noisy metric updates at an explicitly labeled display cadence; preserve raw observations separately so rendering does not change the statistics.

Use hibernating WebSockets for idle dashboards. Cloudflare keeps connected clients while an object hibernates, but memory is reconstructed; store connection identity/subscription metadata in attachments and derive durable state from storage. Its Agents State/WebSockets capabilities can provide a reusable client transport, including readonly state connections. Authorization still applies to every callable command.[5][6]

## Statistics and research records

Store case-level observations rather than only aggregates: stable case ID, split, repeat/seed, metric value, missing/error status, cost components, latency, environment, scorer version, and artifact reference. Online dashboards can update sample counts, paired differences, sums, means, variance state, quantile sketches, constraint counts, and queue/runner metrics as observations arrive. Heavy bootstrap or analysis jobs run outside the coordinating DO and publish versioned analysis artifacts.

A research record captures hypothesis, motivation, source citations, permitted change, predicted effect, result, counterevidence, decision, and follow-up. Distinguish search findings from confirmatory evaluation. Store failed and discarded attempts so the agent can avoid repeated dead ends, without giving it final holdout examples or unrestricted sensitive traces.

The evidence package binds the candidate and contract digests to observations, analysis code/version, missing-data rules, uncertainty method, selection history, holdout access history, and review. An immutable digest proves artifact integrity, not statistical validity or trusted execution.

## Capacity and operational limits

Current official limits list unlimited object instances, 500 classes on Workers Paid, 10 GB per SQLite object on Paid, 30 seconds default CPU per request configurable to five minutes, six simultaneous outgoing connections per request, and a soft 1,000 requests/second per object. The SQLite row and combined key/value limit is listed as 8 MB. This limits page takes precedence over older summaries that still say 2 MB. None of these numbers is a measured application throughput guarantee.[7]

Therefore partition by campaign and trial, batch progress, store large payloads in R2, and benchmark actual event sizes and database writes. A single popular campaign can still become hot even when millions of other objects are idle. If necessary, introduce lane-level admission tokens and immutable metric shards, while preserving campaign-level budget authority. Avoid a synchronous global tenant object on every token or case result.

Load tests should exercise bursts, lease expiration, duplicate callbacks, out-of-order settlements, reconnect replay, stalled providers, storage pressure, and cancellation while billing is unsettled. Track event lag, pending outbox age, unknown spend, reservations, lease loss, duplicate suppression, storage growth, and p95/p99 command latency. These are operational metrics, not optimization-quality evidence.

## Deployment boundary

The current Site is a static React build. The enabled Sites storage guidance declares managed D1 and R2 bindings but does not document arbitrary Durable Object namespace declarations or class migrations. Do not invent `hosting.json` fields or claim that a Site deployment provisioned CampaignDOs.

Deploy the research backend as a separately configured Cloudflare Worker with named DO bindings and versioned SQLite class migrations, then connect the Site through an authenticated API/WebSocket origin or supported service boundary. Pin and validate the actual backend build before labeling the connection live. The native Cloudflare deployment, account binding, domain, identity integration, and runner credentials remain separate implementation steps unless an observed deployment explicitly proves otherwise.

### Sources

1. [Rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)
2. [SQLite-backed Durable Object Storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
3. [Durable Object Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/)
4. [Rules of Workflows](https://developers.cloudflare.com/workflows/build/rules-of-workflows/) and [Workflows limits](https://developers.cloudflare.com/workflows/reference/limits/)
5. [Use WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
6. [Agents State](https://developers.cloudflare.com/agents/agent-class/state/) and [WebSockets capability](https://developers.cloudflare.com/agents/runtime/capabilities/websockets/)
7. [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
