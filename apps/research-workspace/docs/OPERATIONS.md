# Operations runbook

Updated December 10, 2026. This runbook describes implemented recovery controls and bounded verification. A successful local smoke is not a production capacity, latency, cost, or disaster-recovery certification. Record the exact deployed commit and observations in the release record.

## Release sequence

Run from `apps/research-workspace` in GitHub or the restored Site checkout:

```sh
npm ci
npm run check:all
```

`check:all` builds before proxy checks, runs pure/renderer/client/MCP tests, then runs the isolated persistence, workspace, delivery and contention suites sequentially. Tests generate disposable credentials and databases and disable external Worker traffic. Use Node 24 and the lockfile. Local workerd defaults to compatibility date `2026-11-25`; set `RESEARCH_TEST_COMPATIBILITY_DATE` only to a date supported by the installed binary and record it. Deployment configuration targets `2026-12-06`; these are different verification targets.

Before backend publication, read the live Worker settings and namespace identities. Preserve the service credential and established class bindings. Apply new class migrations additively. Deploy the backend before the UI that consumes its new routes, verify the authenticated runtime descriptor, then publish the private Site without widening its audience. A minimal public `/health` response proves reachability only; it does not prove authorization, the workspace path, or a completed evaluation.

### Durable Object migration history

| Tag | Added SQLite classes | Rule |
| --- | --- | --- |
| `v1` | `CampaignDO`, `TrialDO` | Keep existing namespace identities |
| `v2` | `WorkspaceDO` | New per-workspace index, membership, records and event feed |
| `v3` | `DeliveryDO` | New per-approved-handoff durable dispatch |
| `v4` | `RepositoryCampaignDO`, `RepositoryTrialDO` | Separate repository contracts, search and isolated execution |

For an existing deployment at `v1`, preserve the original two bindings and apply the `WorkspaceDO` and `DeliveryDO` additions through the supported migration API. Never recreate the old namespaces to make an upload succeed. A UI-only release does not require new Durable Object migrations.

The repository release adds the v4 classes and `REPOSITORY_LOADER`. Preserve all four older namespace identities and the existing service secret. The repository implementation manifest is checked by `npm run build:backend`; changed evaluator dependencies require a reviewed new pin. Keep a rollback build that exports all six established classes. The old retrieval evaluator remains its own byte-identical module.

New campaign/trial names include the authorized workspace ID. Legacy unscoped objects are not claimable by guessing an ID. Preserve their data and use an explicitly authorized, audited import/migration if it is needed. Browser fixture imports remain labeled synthetic. Imported terminal fixtures do not become real runner results.

### Rollback

Backend releases use `scripts/build-backend.mjs` and upload its complete module graph. Keep the evaluator capsule external and byte-identical; whole-Worker minification previously changed its function-source fingerprint during unrelated application edits. Run the old-to-new workerd regression before publication. [EVALUATOR-COMPATIBILITY.md](EVALUATOR-COMPATIBILITY.md) records the preserved deployed identity and extraction provenance. Do not rewrite existing contract digests to accommodate a rebuild.

Retain the prior source commit, built Worker artifact, live binding/migration metadata, and scientific evaluator identity before release. Roll back code only to a version that still exports all established Durable Object classes and understands stored records. A migration adding a class is not undone by deleting the class or its namespace. If an older build lacks WorkspaceDO/DeliveryDO, prepare a compatibility rollback build that retains them and disables the failing entry point.

Pause admission before a change affecting runner or scorer behavior. Let bounded work settle, or cancel and retain unknown provider charges. Scientific contracts pin evaluator function identity: a changed implementation cannot silently re-evaluate an old contract. A code rollback that changes evaluator identity may make that contract unavailable; use its original pinned evaluator or create a new scientific version. Do not rewrite the contract digest to bypass this check.

## Binding and credential setup

| Component | Required configuration | Availability behavior |
| --- | --- | --- |
| Backend | `CAMPAIGNS`, `TRIALS`, `WORKSPACES`, `DELIVERIES`; `RESEARCH_SERVICE_TOKEN` secret | Authenticated API fails closed if required configuration is absent |
| Site proxy | `RESEARCH_BACKEND_ORIGIN`, matching service token, trusted hosting identity | Browser-supplied research actor is replaced with the verified Site subject |
| External runner | `RESEARCH_RUNNER`, `RESEARCH_RUNNER_TOKEN` | Explicit service mode refuses an unavailable adapter; no simulation fallback |
| Optional model proposer | `RESEARCH_PROPOSER`, `RESEARCH_PROPOSER_TOKEN`, `RESEARCH_PROPOSER_MODELS` | Requires model allowlist, price schedule and bounded allowance |
| Source | `RESEARCH_SOURCE`, `RESEARCH_SOURCE_TOKEN` | Handoff persists `blocked` until a compatible receiver is available |
| Verify | `RESEARCH_VERIFY`, `RESEARCH_VERIFY_TOKEN` | Same |
| open-approval | `RESEARCH_APPROVAL`, `RESEARCH_APPROVAL_TOKEN` | Same |
| Runway | `RESEARCH_RUNWAY`, `RESEARCH_RUNWAY_TOKEN` | Exact Source and plan pins required; preview request only |
| Legacy Flightdeck | `RESEARCH_DELIVERY`, `RESEARCH_DELIVERY_TOKEN` | Retains historical target identity; never redirected to the Runway binding |

Catalog connections are separate from these handoff bindings. Current KanBanger/Source/Runway catalog capabilities report reference-only. Follow [SYSTEM-LINKS.md](SYSTEM-LINKS.md) for per-user catalog authorization and receiver requirements.

These are service bindings, not client-supplied URLs. Configure the intended receiver in the same authorized deployment context. Keep credentials in secrets; never source, links, request bodies from the browser, exported evidence or logs. Protocol capabilities are checked before external submission. Use [RUNNERS.md](RUNNERS.md) and [DELIVERY.md](DELIVERY.md) to implement and verify receivers before enabling bindings.

For credential rotation, update the receiving secret and the invoking deployment in a coordinated maintenance window, or use a receiver with a deliberate temporary dual-key transition. The current backend accepts one service secret. Do not promise a seamless overlapping-key rollout that it does not implement. Verify both a successful authorized request and denial of the previous credential after rotation.

## Recovery procedures

### Browser reconnect or ambiguous command

Inspect the durable command outbox and current workspace/campaign snapshot. Preserve the original operation ID. The same key and same content may replay safely; a different payload with the same key is a conflict. Do not restore sample data, create a new experiment ID, or clear browser state as the first response to an outage. Check sign-in and API status before retrying a mutation.

### Stalled trial

Read the campaign and individual trial; inspect phase, epoch, deadline, assignment digest, outbox state and runner status. Pause new admissions while investigating. An owned deterministic benchmark can replay the persisted assignment. An external submission with a lost acknowledgement must be located by its original assignment identity. A fresh submit key can duplicate an external operation and is not a recovery shortcut.

Cancellation stops future scientific promotion, but it does not prove that external billing stopped. Use the `reconcile-usage` campaign command and preserve the reservation until a final authenticated cumulative receipt arrives. An overrun becomes an accounting alert and stops admissions. Record the actual charge even when a receiver violated its allowance.

### Stalled handoff

Read `/api/handoffs/:id` under the authorized workspace. `blocked` before dispatch generally means a missing binding, credential or capability. Configure the receiver and request reconciliation. `unknown` or `attention` after dispatch means inspect the exact downstream intent; the object polls status rather than blindly submitting again. A successful receipt must match all approved digests. A changed candidate needs a new review and intent.

### Repository runs and assignments

Use `/api/repository/runs/:id` for current state and `/trials/:candidateId` for full evidence. Run snapshots deliberately omit full receipts and artifacts. A trial's execution lease is at most 60 seconds and its admitted deadline at most five minutes including queueing. A timed-out/interrupted assignment becomes failed without automatic duplicate execution. Baseline retries are explicit and bounded; candidate failures remain inspectable. Cancelled final-validation jobs must not overwrite completed development evidence.

Repository WebSockets recover a current authorized snapshot. Historical events are a separate paged read with 512 retained events and 256 per page. Continue from `cursor`; `latest` is informational. A gap requires accepting the current snapshot as the state authority. Existing connections recheck membership on delivery and ping.

Preparation rejects inputs that expand beyond storage or assignment limits, including combined mutation variants. The bounds are 3 MiB encoded request/assignment JSON, 6 MiB per durable document, 2 MiB source, 128 candidates, eight active assignments and 200 repository runs per workspace. Full evidence is stored per candidate rather than copied into every campaign update. Oversized final evidence becomes an explicit failed execution. Delivery intents are bounded to 2 MiB. Do not raise these limits without measuring worst-case serialization and storage behavior.

Repository approvals bind final-validation digests in addition to development evidence. Reconcile the persisted immutable handoff intent; a fresh actor or command key cannot replace it after an ambiguous acknowledgement. A mismatched delivery identity or a definitive 4xx admission error is recorded for attention instead of repeatedly resubmitting.

### Access revocation

Remove membership through the workspace owner/admin operation. Verify HTTP reads/writes fail for that subject and existing workspace/campaign streams no longer deliver data. Do not treat possession of a WebSocket or an earlier snapshot as ongoing authorization. Already downloaded evidence cannot be recalled; retention/disclosure policy must account for exports.

## Retention, export and restore

Transport replay is deliberately bounded: campaign frames retain 1,024 entries, workspace frames retain 2,048, and reconnect replays at most 256. An older cursor resets to a current authorized snapshot. Delivery audit keeps its latest 128 transitions. These transport limits are not scientific evidence retention policy.

Campaign trials, command identities, scientific artifacts, workspace review/draft/dataset records and workspace audit remain durable until an explicit lifecycle mechanism changes them. There is no automatic expiration or generic delete-all tool. Do not represent this as a complete regulated-record retention service. Dataset contents are server-private; public projections expose manifests. Downloadable observations and exact artifacts need the same workspace authorization as their owning campaign.

The verified restore boundary is process restart against the same persisted SQLite state. The workspace and delivery workerd suites prove that boundary. They do not prove recovery after account loss, namespace deletion or a cross-account migration. A production disaster-recovery gate must export all required scientific artifacts and authorization/review lineage, exercise the platform's supported recovery operation in an isolated environment, and compare contract/candidate/evidence digests and financial receipts before resuming admission. Never delete a live namespace to test restoration.

## Limits and monitoring

Keep limits visible. The user iteration cap can be unset; service capacity remains independent. The source limits objectives and agents to 16, request bodies to 512 KiB, campaign sockets to 256, and workspace records to 2,000, with 500 registered campaigns per workspace. Synthetic campaign history has a 5,000-trial ceiling. Measured evidence is substantially larger; use its separate bounded history cap and inspect the runtime descriptor instead of applying synthetic capacity assumptions. These values are limits, not throughput measurements.

Watch rejected admissions, pending outbox age, active lease age, stream gaps/reconnections, unknown usage, accounting alerts, missing scorers, held-out release state, and blocked/unknown handoffs. Correlate workspace, campaign, trial, assignment/intent digest and local cursor. Do not log credentials or dataset contents. The Wrangler example enables invocation logs and traces; the provider's collection and retention policies still require an account-level decision.

The bounded contention suite uses six workspaces, twelve campaigns, twenty-four actual benchmark trials, two concurrent lanes per campaign and six workspace streams. It verifies duplicate commands, isolation, ordered feeds and full process restart. It prints observed local duration and API p95 for that invocation. These measurements describe the test host and workload only. Before raising limits, measure realistic artifact sizes, active workers, viewers, storage growth and invoices, then agree explicit production SLOs.
