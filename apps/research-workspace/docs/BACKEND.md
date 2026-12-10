# Durable research runtime

Updated December 10, 2026. The backend implements real measured retrieval experiments, bounded JavaScript repository execution and a separate synthetic demonstration runner. Hosted resource identities and observed release checks are recorded in [DEPLOYMENT.md](DEPLOYMENT.md); source capabilities and remaining production gates are in [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md).

## Durable authority

| Class | Authoritative state |
| --- | --- |
| WorkspaceDO | Membership/roles, campaign registry, durable drafts/datasets/annotations/reviews, audit and compact campaign/handoff projections |
| CampaignDO | Immutable scientific contract, execution policy, admitted candidates, reservations, incumbent/frontier, trial history and dispatch outbox |
| TrialDO | Persisted assignment/lease, execution progress, runner handle, receipts, unknown-usage reconciliation and callback outbox |
| RepositoryCampaignDO | Verified repository material, finite-domain group admission, compact candidate summaries, final validation, approval and immutable preview intent |
| RepositoryTrialDO | One immutable development/holdout assignment, isolated module execution, progress, lease/cancellation fences and exact result artifacts |
| DeliveryDO | Exact approved intent, capability/dispatch state, downstream receipt, ambiguous-operation recovery and workspace projection |

The owned benchmark executes actual query/document ranking against expected relevant results. It pins dataset, split, baseline, scorer, candidate and evaluator identities and returns measured observations. Its mutation surface is a bounded configuration, not arbitrary candidate code. An external runner is available only through the authenticated service-binding protocol. A missing or failing real adapter never falls back to synthetic output. See [RUNNERS.md](RUNNERS.md).

The separate `workerd-module-v1` repository profile compiles an actual JavaScript ES module in Worker Loader, invokes fixed cases and compares expected results outside the candidate isolate. It measures exact module gzip bytes and command/test outcomes. Candidate Workers receive no network, provider credentials or control-plane bindings. Package/shell, browser, API-load and database profiles remain unavailable. Additive migration `v4` installs the two repository classes while preserving `v1`–`v3` and retrieval scientific identities.

The deterministic synthetic runner retains its previous illustrative lifecycle and costs for demos/tests. Imported terminal synthetic fixtures remain historical records and do not launch measured runners.

## API and trust boundary

Only `GET /health` is public. Every `/api/` request requires the server-only `RESEARCH_SERVICE_TOKEN` and a trusted actor supplied by the authenticated Site proxy. The proxy strips caller research-identity headers and supplies the verified visitor subject. A differently hosted proxy needs its own verified identity adapter before exposing the service.

The backend checks workspace membership and the operation's role: viewer, editor, admin or owner. Personal workspace identity is derived from the subject. Selected shared workspaces require membership. The service secret authenticates the proxy; it is not a browser or MCP client credential. Secrets must contain at least 32 characters and remain outside source, URLs, exports, logs and browser bundles.

Scoped object names include the authorized workspace:

```text
workspace:<workspace-id>
workspace:<workspace-id>:campaign:<campaign-id>
workspace:<workspace-id>:trial:<campaign-id>:<trial-id>
workspace:<workspace-id>:repository:<run-id>
workspace:<workspace-id>:repository:<run-id>:trial:<job-key>
workspace:<workspace-id>:handoff:<handoff-id>
```

Legacy unscoped objects cannot be claimed by guessing an ID. Retain them for an explicitly authorized migration rather than rewriting identity during a code update. Binding-only initialization, callback and projection routes are not exposed through the public route allowlist.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/runtime` | Protected role/workspace, actual configured runner/proposer/delivery capabilities and capacity limits |
| `GET /api/benchmarks` | Installed benchmark/scorer capabilities |
| `GET /api/workspace` | Authorized durable registry, records, compact projections and cursor |
| `POST /api/workspace/commands` | Idempotent draft/dataset/annotation/review/member/handoff operations |
| `GET /api/workspace/stream?cursor=…` | Authorized workspace WebSocket with replay/reset |
| `GET /api/workspace/audit` | Authorized durable audit records |
| `POST /api/campaigns/:id` | Create once; authoritative scientific definition and baseline are resolved on the server |
| `GET /api/campaigns/:id` | Current campaign state and stream cursor |
| `GET /api/campaigns/:id/contract` | Pinned scientific contract and baseline artifact |
| `GET /api/campaigns/:id/trials/:trialId` | Exact trial, observations and artifact evidence |
| `POST /api/campaigns/:id/commands` | Idempotent start/pause/stop/step/configure/holdout/cancel-trial/reconcile-usage |
| `GET /api/campaigns/:id/stream?cursor=…` | Authorized campaign WebSocket with replay/reset |
| `GET /api/repository/capabilities` | Actual installed repository profile, configured bindings and execution limits |
| `GET /api/repository/example` | Complete owned runnable input; this read prepares or executes nothing |
| `POST /api/repository/source-acquisition` | Verify complete native Source acquisition, raw commit and files; returns byte/Git integrity without provider authorization |
| `GET /api/repository/runs` | Authorized compact repository-run index |
| `POST /api/repository/runs` | Verify execution input/domain/size, reserve capacity, then durably prepare without executing code |
| `GET /api/repository/runs/:id` | Authoritative compact run snapshot and cursor |
| `POST /api/repository/runs/:id/actions` | Idempotent baseline/start/pause/stop/validate/approve/handoff; approval requires owner/admin |
| `GET /api/repository/runs/:id/trials/:candidateId` | Exact candidate, development evaluation and any final-validation evidence |
| `GET /api/repository/runs/:id/events?cursor=…` | Bounded retained event pages with last-returned cursor, head and gap/reset markers |
| `GET /api/repository/runs/:id/stream?cursor=…` | Authorized committed snapshots and recovery, separate from historical event paging |
| `GET /api/handoffs/:id` | Exact intent, state and downstream receipt |
| `POST /api/handoffs/:id/reconcile` | Resume configured capability/status reconciliation under the same intent |

Campaign IDs use letters, digits, `_` and `-`, up to 80 characters. Campaign commands require an `idempotencyKey` using letters, digits, `_`, `.`, `:` or `-`, up to 128 characters. A key is bound to a content hash; conflicting reuse returns 409. Exact replay returns the existing acknowledgement and current state without repeating the command. Browser mutations persist their key before dispatch.

Workspace datasets are validated and stored privately. Public records expose only manifests. An authorized `datasetId` resolves the immutable dataset and measured baseline during campaign creation; raw sealed cases are passed only to the owned evaluator. The external service runner does not receive private custom datasets until a separate delegated capability exists.

Repository inputs independently pin complete source files, raw commit, a finite mutation domain and development/holdout fixtures. Public contracts expose workload IDs/digests rather than expected answers. Native Source export verification checks complete membership, modes, file bytes, Git blob/tree/commit identities and manifest pins. The import endpoint does not obtain a provider grant or make a repository reference authoritative. See [REPOSITORY-EXECUTION.md](REPOSITORY-EXECUTION.md).

## Durable admission, execution and recovery

Campaign admission commits its iteration count, reservation, immutable parent/lease metadata and dispatch outbox atomically. The outbox claims a bounded batch using a durable token before cross-object I/O. Trial initialization uses deterministic scoped identity and is idempotent. A watchdog is scheduled before a mutation or persisted dispatch lease so a crash cannot strand committed work between persistence and alarm scheduling.

Real execution pins its assignment before running. Owned benchmark replay is deterministic under that assignment. An external submit with a lost acknowledgement is reconciled by the original assignment identity; it is not resubmitted with a fresh key. Trial progress is persisted before its replaceable callback outbox is sent. Campaign callbacks enforce epoch, version, phase and immutable admission fields before updating selection.

`step` admits one candidate without enabling an unlimited loop. `start` fills available bounded lanes. `pause` closes admission while existing work drains. `stop` fences the campaign epoch and cancels active attempts. `cancel-trial` fences just the named attempt and leaves sibling lanes running. Cancellation prevents a late result from becoming scientific evidence for selection; it does not certify that provider billing stopped.

Known synthetic costs settle under the synthetic model. Owned measured execution records zero external-provider charge and explicitly unpriced infrastructure billing. Service reservations remain unsettled when usage is unknown. Authenticated cumulative usage receipts reconcile charges idempotently; a late overrun is recorded, stops further admission and does not rewrite the original scientific ranking. See [RUNNERS.md](RUNNERS.md) for receipt and allowance rules.

Short SQLite transactions update local state. Cross-object and service I/O occurs outside those transactions. Delivery is at least once with application idempotency and fencing, not an exactly-once network. Durable handoffs have their own intent identity and recovery object; losing an external acknowledgement triggers status lookup instead of blind resubmission.

Measured contracts are immutable once pinned, even before their first trial. Scientific edits fork. Operational limits and concurrency policy may be revised after active work drains. Final holdout evaluation is an authorized server action and locks further search. Reviews bind exact candidate/contract/evidence digests; only a matching approved review can initialize a handoff.

Repository runs are prepared as immutable inputs; changes require a new preparation. Baseline measurement precedes search. The coordinator admits a complete deterministic group atomically, then dispatches within `maxInFlight`. It withholds partial groups from selection and stores full evidence in separate candidate documents. Pause drains admitted work; stop cancels unresolved assignments. Cancelling a queued holdout job cannot rewrite its completed development result. Repository execution lasts at most 60 seconds within an admission deadline of at most five minutes. Interrupted work becomes failed and is not automatically executed again.

Final repository validation locks selection and independently evaluates both the exact candidate and baseline on held-out cases. A passed result requires eligible checks and no ordered-goal regression. Owner/admin approval pins candidate, contract, development evidence, final validation and system links. One durable Runway intent survives retries and actor changes; returned delivery state must match it. Missing receiver configuration stays blocked, and definitive client errors stop retrying. Research approval grants no merge or production rollout authority.

## Snapshot and WebSocket contract

Workspace snapshots are authoritative for shared discovery/records and compact trial summaries. They explicitly mark partial trial history. Fetch exact trial evidence through its authorized endpoint rather than interpreting a compact projection as the full measurement payload. Campaign snapshots remain authoritative for admission, financial accounting and selection.

Snapshots and patches include a transport cursor. Transport sequence differs from the scientific event sequence. Persisted updates are broadcast after commit. WebSockets use hibernation-compatible attachment state; heap memory is not the source of truth. Membership is checked for reads and stream delivery, including existing connections after revocation.

A new connection receives a snapshot or eligible replay. Clients reject duplicates, apply every trial in a patch and reset to an authorized snapshot on gaps or old cursors. Workspace projections are monotonic and can lag their source campaign briefly; their cursor/freshness is visible. Projection state cannot authorize admission or rewrite an accepted candidate.

Repository streams always recover with the current snapshot; they do not promise historical frame replay. The separate event endpoint returns `cursor` for the last record in that page, `latest` for the current head, `hasMore`, and `gap`/`reset` for expired or future cursors. Membership is rechecked on broadcasts and ping. Snapshots carry metrics, checks, receipt identities and evidence counts; full command logs and observations are fetched for the inspected candidate, with client identity fences against stale workspace/run/candidate responses.

## Capacity and practical limits

The existing retrieval/synthetic limits bound hot state while larger artifact storage and pagination remain future work:

| Limit | Value |
| --- | --- |
| Stored trials per measured campaign | 128 |
| Stored trials per synthetic campaign | 5,000 |
| Registered campaigns per workspace | 500 |
| Workspace records | 2,000 |
| Objectives / agents | 16 each |
| Constraints | 64 |
| Campaign sockets | 256 |
| General request body | 512 KiB; some mutation routes have tighter limits |
| Retained campaign / workspace transport frames | 1,024 / 2,048 |
| Frames replayed per reconnect | 256 |

The service capacity stop is independent of an optional user iteration cap. These limits are not measured throughput promises. Raw custom dataset import, runner responses and downstream receipts have additional schema-specific bounds documented in their modules.

Repository execution has separate bounds:

| Limit | Value |
| --- | --- |
| Runs per workspace / candidate trials per run | 200 / 128 |
| Simultaneous assignments | 8 |
| Source snapshot | 512 regular UTF-8 files, 2 MiB total |
| Mutation domain | 1–8 file coordinates, at most 64 supplied alternatives and 256 KiB replacement content |
| Encoded HTTP input/assignment | 3 MiB |
| Encoded repository durable document | 6 MiB |
| Execution lease / admission deadline | 60 seconds / 5 minutes maximum |
| Retained events / event page | 512 / 256 |
| Encoded delivery intent | 2 MiB |

Preparation checks exact material expansion, worst independent-coordinate source size and escaped execution envelopes before reserving workspace capacity. Actual assignment creation and durable writes repeat their bounds. Oversized evaluation evidence becomes an explicit failed assignment before the final transaction. These guards bound persistence; they do not establish production capacity or billing.

Use [OPERATIONS.md](OPERATIONS.md) for migration, rollback, credential handling, stalled work, retention and restoration. [scripts/integration/README.md](../scripts/integration/README.md) describes actual-workerd and fault-injection checks, including measured concurrent runs and restart. Local restart with retained SQLite is verified; account-loss recovery and production-scale SLOs require separate evidence.
