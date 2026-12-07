# Durable research runtime

## What this implementation does

`backend/worker.js` implements an independent Cloudflare Worker with a SQLite-backed `CampaignDO` for each hill climb and a SQLite-backed `TrialDO` for every newly admitted try. The campaign owns admission, spend reservations, stop rules, agent allocation, state snapshots and the dashboard event stream. Each trial owns its lifecycle alarm, versioned progress and a durable callback outbox. Imported, already finished fixture trials remain historical campaign records; they do not launch runners.

**Coordination is real when this Worker is deployed; research execution is synthetic.** The runner deterministically generates proposals, phase changes, case scores, repeat scores, candidate metrics and illustrative costs over approximately 12 seconds. There are no model API calls, actual code mutations, benchmark executions, GPU jobs or real agent processes. Every API snapshot, stream frame and runtime descriptor identifies this mode. The UI must retain that distinction.

Following explicit user approval, this source was deployed as the independent Worker `autoresearch-lab-runtime`. The deployed configuration binds `CAMPAIGNS` and `TRIALS` to newly created SQLite namespaces, applies migration `v1`, uses compatibility date `2026-12-06`, and enables invocation logs and traces. The backend address and service credential are stored in the private Site environment. `docs/DEPLOYMENT.md` records the resource identities and observed hosted verification.

## API and trust boundary

Only `GET /health` is public. It returns a minimal service/runner descriptor. Every `/api/` request, including WebSocket upgrades and `/api/runtime`, requires:

```http
Authorization: Bearer <RESEARCH_SERVICE_TOKEN>
```

The secret must contain at least 32 characters. The Worker fails closed when it is missing or too short. It hashes the supplied and configured values with SHA-256 and compares the equal-length buffers with the Workers `crypto.subtle.timingSafeEqual` extension. No token is put in a URL, response, application log or client bundle. A trusted Sites server route forwards the header; the browser does not receive the service secret. The Sites bridge is responsible for the signed-in application's access policy. This service token is a server-to-server credential, not a complete multi-tenant authorization model.

The Worker exposes a fixed route allowlist. Binding-only routes such as `/initialize`, `/trial-update` and `/cancel` cannot be reached through the public entry point. There is no external writable TrialDO route. Both namespaces use deterministic names:

```text
CampaignDO: campaign:<campaign-id>
TrialDO:    trial:<campaign-id>:<trial-id>
```

| Endpoint | Behavior |
| --- | --- |
| `GET /api/runtime` | Protected capabilities, capacity and explicit synthetic mode. |
| `POST /api/campaigns/:id` | Create once from `{campaign, trials?}`. Repeating creation returns the stored campaign; it never overwrites it. |
| `GET /api/campaigns/:id` | Current state and stream cursor. |
| `POST /api/campaigns/:id/commands` | Idempotent `start`, `pause`, `stop`, `step` or `configure`. |
| `GET /api/campaigns/:id/stream?cursor=…` | Authenticated WebSocket upgrade with snapshot/replay. |

Campaign identifiers use letters, digits, `_` and `-`, up to 80 characters. Commands require an `idempotencyKey` containing letters, digits, `_`, `.`, `:`, or `-`, up to 128 characters. The command identity includes a hash of its action and optional contract; reusing a key with different command content returns 409. A duplicate returns its original command acknowledgement plus the **current** snapshot, without applying the action again. Idempotency records are retained for the life of the campaign.

Creation accepts a normalized goal contract with objectives, constraints, stop rules and swarm settings. It can import terminal fixture trials, with unique trial IDs and sequence numbers. Active local work must finish before import. The server rebuilds execution, reservation and idempotency state and calculates imported spend from trial costs. Existing execution state, private reservation maps and client-provided spending totals do not authorize admissions.

Example command:

```json
{
  "action": "step",
  "idempotencyKey": "ui-step-unique-operation-id"
}
```

`start` enables automatic admissions and fills available slots. `pause` stops new admissions while admitted trials finish. `stop` increments the campaign epoch, cancels in-flight records, releases their reservations and durably notifies their TrialDOs. `step` reserves and runs at most one candidate, including while the campaign is paused; it respects budget, concurrency and stop rules. It does not silently start an unlimited loop.

`configure` adds a canonical `contract` field. In-flight work must drain before configuration changes. Changes to objectives, constraints, selection strategy or mutation scope after evidence exists return 409 and require a new campaign. Stop rules, swarm settings and descriptive text can be updated on the existing campaign. The shared engine's `applyContractChange` is the authority for this distinction.

## Durable admission, execution and recovery

The implementation shares its pure admission and settlement rules with `src/research-engine.js`. The backend adds persistence, durable delivery and ordering around those functions.

1. A CampaignDO transaction checks current state, reserves the trial's maximum synthetic cost through `admitTrial`, stores the admitted record, and stores a dispatch outbox entry. This single-object transaction is the atomic budget boundary.
2. An alarm claims due outbox work using a durable delivery token and a 30-second claim expiry. The claim commits before a binding call is made. Dispatch uses the same deterministic TrialDO identity on every retry.
3. TrialDO initialization is idempotent. It pins the evaluation contract and incumbent used at admission, stores a versioned record and schedules the next phase deadline. The synthetic engine transitions at about 3 seconds, 9 seconds and 12 seconds after admission. Alarms may fire later; the engine advances according to elapsed time and does not rely on an exact number of alarm deliveries.
4. The TrialDO stores its progress before enqueueing a versioned callback. At most one unsent progress snapshot remains in its outbox; a newer version supersedes older unsent progress. A previously sent older callback can still arrive, so the campaign checks both version and lease epoch.
5. The CampaignDO accepts a callback only for an existing matching lease, monotonic phase and version, immutable admission metadata, and a valid reservation. Terminal settlement charges once, releases the reservation, updates the incumbent and agent records, and fills the next slot when enabled.

Delivery is at least once. The application supplies idempotency and fencing; it does not claim an exactly-once network. A lost acknowledgement cannot create a second trial or charge a result twice. A cancellation tombstone prevents a delayed initialization from reviving a stopped trial. A campaign rejects late results from the old execution epoch.

Local state transitions use SQLite `transactionSync` inside a short `blockConcurrencyWhile` section. That section performs storage operations only; **cross-DO fetches happen after it has completed**. A watchdog alarm is armed before mutation, closing the failure window between an outbox commit and scheduling its next alarm. Every mutation recomputes the earliest persisted outbox, phase, lease or duration deadline. Failed delivery retries use exponential backoff capped at 60 seconds. Each dispatch batch handles at most four entries sequentially, with an eight-second request timeout.

Lease expiry converts an uncompleted synthetic trial to failed, releases its reservation through settlement and records zero execution charge. The coordinator keeps that terminal record and ignores late results. These cost rules describe the synthetic runner only. An external runner must settle actual metered consumption and define how cancellation and lost-result recovery account for money already spent.

## Snapshot and WebSocket contract

Snapshots have this shape:

```json
{
  "ok": true,
  "mode": "synthetic-prototype",
  "runtime": {
    "coordination": "cloudflare-durable-objects",
    "runner": "synthetic",
    "realEvaluations": false
  },
  "cursor": 17,
  "state": {
    "campaigns": [],
    "trials": [],
    "agents": [],
    "events": [],
    "eventLog": []
  },
  "pendingDeliveries": 0
}
```

Commands add `command`, including the accepted action, key, request hash, replay flag and any admission reason. `state.campaigns` contains one campaign. Internal request-ID, settlement and reservation maps are omitted from the public campaign; the UI receives their aggregate effects such as `reservedUsd` and `spent`.

WebSockets use `ctx.acceptWebSocket`, `ctx.getWebSockets` and serialized cursor attachments, so idle objects can hibernate without keeping their JavaScript heap alive. All authoritative state and replay data live in SQLite. A new connection receives `type: "snapshot"` with the snapshot fields. Committed updates use:

```json
{
  "type": "event",
  "mode": "synthetic-prototype",
  "cursor": 18,
  "event": { "type": "trial.running" },
  "patch": {
    "campaign": {},
    "trials": [],
    "agents": [],
    "events": [],
    "eventLogAdded": []
  }
}
```

The consumer replaces the campaign and agent/event arrays, upserts **every** item in `patch.trials`, and appends/deduplicates `eventLogAdded`. A one-trial patch also includes `patch.trial` for convenience. Consumers should ignore older or duplicate cursors. The runtime cursor orders committed transport frames; `campaign.sequence` orders the shared engine's research events. They are separate counters.

A valid reconnect cursor receives `resume`, the subsequent committed `event` frames, then `ready`. The journal retains the latest 1,024 frames and replays at most 256 on a connection. A missing, invalid, ahead-of-server or older cursor receives a fresh snapshot; an attempted reconnect reset includes `reset: true`. Consumers can request the same behavior with a small `{"type":"resume","cursor":17}` message. `ping` returns `pong`; WebSocket messages cannot mutate research state.

Frames are buffered during the state transaction and sent only after it commits successfully. The Durable Object output gate holds sends until the writes are confirmed. A failed transaction never emits its buffered frame. Separate SQL rows hold trial records and transport frames; the entire trial history is not stuffed into one SQLite row.

## Capacity and practical limits

| Application limit | Value / meaning |
| --- | --- |
| Maximum incoming JSON body | 512 KiB, checked while streaming even without Content-Length. |
| Commands body | 96 KiB, including a possible configuration contract. |
| Campaign input contract | 64 KiB. |
| Imported trial input | 64 KiB per trial, within the total request cap. |
| Objectives / constraints | Up to 16 / 64. |
| Search agents | 1–16, with concurrency no greater than agent count. |
| Stored trials | 5,000 per campaign; a service capacity ceiling. |
| Dashboard connections | 256 per campaign. |
| Client WebSocket control message | 2 KiB. |
| Optional iteration stop | `stop.maxIterations: null` is genuinely unset. |

Reaching 5,000 stored trials produces an explicit service-capacity stop and requires a new campaign; it does not convert an unset iteration stop into a hidden user preference. Budget, elapsed duration, plateau, target and explicit iteration rules remain independent.

These caps are application limits, not a claim that a single object has been load-tested at maximum capacity. The shared engine currently clones campaign state and computes selection/frontier statistics in memory. Large histories, large objective sets and large live snapshots need profiling and potentially incremental aggregates, pagination and artifact offloading before production scale. Raw research artifacts should move to object storage with immutable hashes, while control records and compact aggregates remain in the DOs. `docs/ARCHITECTURE.md` covers that expansion.

## Verification and remaining execution work

The backend passed a targeted isolated fake-DO harness using real in-memory SQLite. It exercises protected routes, bounded bodies, prototype-key rejection, create-once semantics, paused manual steps, retries/duplicate delivery, idempotent commands, configuration conflicts, scheduling logic, simultaneous reservations, cancellation fences, lease expiry, reconstruction and cursor replay. It also verifies that a rolled-back transaction sends no WebSocket frame, and that 5,000-trial service capacity leaves an unset iteration limit unchanged. The harness is a development check outside the deployable site source.

A separate local `workerd`/Miniflare check passed actual runtime API compatibility, SQLite DO transactions, alarms for two TrialDOs through completion, hibernating WebSocket delivery after forced object eviction, nine monotonically ordered update frames, cursor replay, command idempotency, cancellation, and persistence across a local process restart. External requests were disabled in that isolated test. The installed binary supported compatibility dates only through **2026-11-25**, so this local check used that date; the deployment example remains **2026-12-06** with hosted verification recorded separately in DEPLOYMENT.md. These local tests do not establish production throughput.

The real-runtime check also exposed a source-heartbeat versus coordinator-receipt-time mismatch that a same-clock fake could not reproduce. The shared engine now stamps completion heartbeats and records receipt time separately; a delayed prior receipt cannot incorrectly fence a later source update. The fixed engine passed both harnesses.

For actual research execution, replace the synthetic runner with an authenticated isolated runner adapter. Keep compute outside the campaign coordinator, preserve admission fences and idempotency, pin evaluator/dataset/scorer versions, and store reproducible artifacts. Real agent swarms additionally need worker health, task leases, model/tool budgets and bounded information sharing. Optional AgentSessionDOs and Workflows are future execution components; neither is implemented here. A holdout result must come from a separately authorized evaluator; this runtime's synthetic scores are not evidence of a real holdout pass or statistical confidence.

## Official implementation references

Verified against official documentation on 2026-12-06:

- [SQLite storage and transactionSync](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/): synchronous SQL transactions, strongly consistent private storage, input/output gate behavior.
- [Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/): one scheduled alarm per object and at-least-once delivery.
- [Hibernating WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/): accepted sockets, wake-up handlers and attachment persistence.
- [Rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/): coordination boundaries and interleaving around asynchronous work.
- [Platform limits](https://developers.cloudflare.com/durable-objects/platform/limits/): platform ceilings are distinct from this service's application caps.
- [Workers Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/): the supported `timingSafeEqual` extension.
- [Workers traces](https://developers.cloudflare.com/workers/observability/traces/): explicit trace configuration, sampling and instrumentation.

The role split, outbox protocol, budget reservations, callback version checks, capacity choices and research policies are application design decisions. Cloudflare supplies the persistence and execution primitives, not the application's statistical validity or admission policy.

## Ordered objective vectors

The runtime bundles the same `research-runtime-v3` comparison engine used by the UI, and `/api/runtime` reports that engine version. Objective ranks and recorded `selectionDecision` comparisons are persisted in the campaign/trial records and streamed with their ordinary state patches. Existing primary-plus-secondary contracts are read in their stable legacy order; new normalization assigns Primary, Secondary, Tertiary, Quaternary and further numbered ranks. No DO schema migration is required because the versioned records are JSON. See [RANKED-GOALS.md](RANKED-GOALS.md) for exact comparison and contract-fork semantics.
