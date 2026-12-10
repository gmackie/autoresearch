# Production readiness and operational handoff

Updated December 10, 2026. This is a release checklist for the measured research workspace. Source implementation is summarized in [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md); actual publication evidence belongs in [DEPLOYMENT.md](DEPLOYMENT.md). Unchecked items are gates to verify for a release or environment, not a claim that the code is missing.

## 1. Reproducible source checks

Run from `apps/research-workspace` in `gmackie/autoresearch`, or the root of the Sites checkout, using Node 24 and the committed lockfile:

```sh
npm ci
npm run check:all
```

This builds before checking embedded Site assets, then runs focused checks and isolated integration suites sequentially. No test needs a production credential or contacts an external runner. A renderer check cannot establish interactive or device behavior. Local workerd defaults to `2026-11-25`; the deployment example uses `2026-12-06`. Record the actual tested date without treating them as interchangeable.

| Command | Evidence it provides |
| --- | --- |
| `npm run check:engine` | Ranked selection, missing metrics, limits, reservation conservation, cancellation/fences and scientific versions |
| `npm run check:scientific` | Typed scientific contracts, installed scorer identities, dataset/split integrity, actual evaluator behavior and evidence analysis |
| `npm run check:runner` | Deterministic real measurements, candidate ancestry, service protocol authentication, receipt validation, cancellation and unknown/late usage |
| `npm run check:delivery` | Exact approved digests, capabilities, unavailable receivers and recovery against a deterministic SQLite harness |
| `npm run check:ui` | Server rendering and expected route content; no claim of browser interaction coverage |
| `npm run check:runtime` | Client state/reconnect/command behavior and typed failures |
| `npm run check:workspace-client` | Subject-bound persistent outbox, ambiguous acknowledgements, hydration, compact shared projections and exact evidence loading |
| `npm run check:mcp` | Advertised protocol methods, tools/resources/tasks and shared backend routing |
| `npm run check:proxy` | Embedded assets, trusted identity, origin checks, fixed backend paths and credential isolation |
| `npm run check:integration` | Backend fault injection plus actual-workerd persistence, bridge, ranked goals, shared workspace, delivery and contention/restart checks |

See [scripts/integration/README.md](../scripts/integration/README.md) for runtime distinctions. Record exact source commit, commands, compatibility date and observed outcomes. Historical deployment checks do not validate a new commit.

## 2. Product and scientific release gate

- [ ] Record source commit, built artifact identity, backend version and private Site version together.
- [ ] Verify the private audience before and after publication.
- [ ] Create a measured retrieval experiment with ordered primary, secondary, tertiary and quaternary goals, constraints and an optional iteration cap.
- [ ] Verify custom goals with no installed scorer are rejected or explicitly unavailable; no invented measurements appear.
- [ ] Complete a bounded real trial; inspect actual observations, parent/configuration, contract/candidate/evidence digests, receipt and winning goal.
- [ ] Confirm measured and synthetic modes remain visually distinct after reconnect, export and reload.
- [ ] Edit a pinned scientific input and verify a new scientific version is created, even before the first trial; operational policy edits remain auditable.
- [ ] Exercise Run one, Start, Pause, Stop and single-trial cancellation with bounded work; leave verification campaigns settled.
- [ ] Verify a validated workspace dataset is private while its manifest is discoverable by authorized members.
- [ ] Request selection/holdout evaluation through the authorized evaluator; final holdout locks further search and its access history survives reload.
- [ ] Record an exact-candidate review and confirm changed evidence or candidate digests invalidate handoff authorization.
- [ ] Inspect keyboard/focus behavior and 390px, 768px and desktop layouts using real browser interactions.

A bounded owned dataset establishes real execution and reproducibility. It does not establish representative customer quality, statistically independent reruns or production generalization. Descriptive paired intervals must retain their assumptions and adaptive-search limitations. Missing observations or hard-rule bindings block eligibility rather than becoming zeros or passes.

## 3. Shared state, identity and MCP gate

- [ ] Two authorized clients see the same workspace index, experiment progress, durable annotations/reviews and freshness cursor.
- [ ] Cross-workspace campaign, trial, artifact, command, task and stream access is denied.
- [ ] Revoke a member and verify fresh requests and existing streams stop exposing the workspace.
- [ ] Reload after an ambiguous command; reuse its persisted operation ID and prove it does not admit duplicate work.
- [ ] Duplicate or old transport frames do not corrupt state; a replay gap retrieves an authorized snapshot.
- [ ] Confirm the proxy derives actor identity from the trusted hosting boundary and never accepts a caller's replacement identity.
- [ ] Verify hosted MCP OAuth metadata, authorization and actual client discovery against the released endpoint.
- [ ] Check task polling/cancellation and subscriptions with each advertised protocol revision; task cancellation affects only its trial.
- [ ] Confirm tools and UI use the same authorization, holdout, budget and review checks.

MCP code and local protocol tests do not prove hosted OAuth provisioning or interoperability with every client. Backend service credentials are server-only; they are never MCP client credentials. Imported legacy synthetic data must remain synthetic and must not claim an unscoped historical object by guessed ID.

## 4. Runner, accounting and delivery gate

The owned benchmark is installed. External runner and proposer adapters are optional server bindings; no missing service may silently select synthetic mode.

- [ ] An external runner declares the exact protocol, idempotent submission, status-by-assignment and allowance enforcement before dispatch.
- [ ] Submission persists assignment/epoch/attempt identity; a lost acknowledgement triggers status lookup under that identity.
- [ ] A receipt matches contract, dataset, environment, candidate, observations and lease; malformed or incomplete evidence is rejected.
- [ ] Cancellation fences scientific completion while keeping unresolved usage reserved.
- [ ] Reconciliation is cumulative and idempotent; late overrun records actual charges and stops new admission.
- [ ] Distinguish measured execution telemetry, authorized reservation, external provider charge and unpriced infrastructure billing in UI and export.
- [ ] Model proposals are bounded by configured model allowlist, output/token allowance and price version; provider secrets never enter candidates or browser bundles.
- [ ] A downstream handoff binds the stored approved review, exact candidate, contract and evidence digests.
- [ ] An unavailable receiver persists a clear blocked state. A configured receiver returns an authenticated exact-intent receipt.
- [ ] Test a lost downstream acknowledgement and restart with one external submission; reconcile status without blind retry.

Current delivery actions request a draft change, candidate verification, an evidence approval request or a preview. An accepted research review is not authority to merge a repository or roll out production. Actual receivers must be configured and tested using [DELIVERY.md](DELIVERY.md), and external runners through [RUNNERS.md](RUNNERS.md).

## 5. Deployment, limits and recovery gate

| Configuration | Required preservation |
| --- | --- |
| Durable classes | CAMPAIGNS → CampaignDO; TRIALS → TrialDO; WORKSPACES → WorkspaceDO; DELIVERIES → DeliveryDO; REPOSITORY_CAMPAIGNS → RepositoryCampaignDO; REPOSITORY_TRIALS → RepositoryTrialDO |
| Migration history | v1 adds CampaignDO/TrialDO; v2 adds WorkspaceDO; v3 adds DeliveryDO; v4 adds RepositoryCampaignDO/RepositoryTrialDO. Apply additively and retain existing namespace identities |
| Repository isolation | REPOSITORY_LOADER Worker Loader binding; empty candidate environment, denied outbound access, bounded invocations and exact implementation pin |
| Service identity | Backend `RESEARCH_SERVICE_TOKEN`; Site matching secret plus HTTPS `RESEARCH_BACKEND_ORIGIN`; token remains server-only |
| Optional bindings | Runner/proposer and Source/Verify/approval/delivery each use their documented fixed service binding and separate secret |
| Telemetry | Invocation logs/traces enabled in example; account retention and access require an explicit operating decision |

- [ ] Inspect live bindings/migrations before upload and verify all six classes remain exported afterward.
- [ ] Keep a compatible rollback build that understands persisted records and exports every established class.
- [ ] Verify restart recovery without clearing databases, changing object IDs or replacing namespace bindings.
- [ ] Monitor outbox age, lease age, projection lag, replay resets, unknown spend, accounting alerts and blocked/unknown handoffs.
- [ ] Record a retention/export/deletion policy for dataset, observation, review, audit, command and provider-receipt records.
- [ ] Verify platform-supported backup/restoration in an isolated environment before claiming disaster recovery; compare scientific digests, authorization lineage and charges.
- [ ] Agree production SLOs and budgets; measure representative histories/viewers before increasing any cap.

Measured campaigns cap stored history at 128 trials; synthetic campaigns cap it at 5,000. Objectives and agents cap at 16, campaign sockets at 256, request bodies at 512 KiB and workspace records at 2,000 and registered campaigns per workspace at 500. Campaign transport retains 1,024 frames, workspace transport 2,048 and a reconnect replays at most 256. These are configured ceilings, not throughput promises. An unset user iteration cap remains unset when service capacity stops admission.

Repository execution has separate explicit bounds and tests in [REPOSITORY-EXECUTION.md](REPOSITORY-EXECUTION.md). Verify complete Source import, actual baseline and two code alternatives, regression rejection, held-out selection lock, exact review/intent identity, compact evidence retrieval, pagination, cancellation and restart. Verify hosted Loader availability separately from local workerd execution. A blocked Runway intent does not close the real-preview delivery gate.

The tracked recovery test verifies six workspaces, twelve campaigns, twenty-four real benchmark trials and a full local process restart. It does not verify the larger proposed production workload, Cloudflare invoices, account-loss recovery or cross-account migration. Use [OPERATIONS.md](OPERATIONS.md) for incident steps, additive migrations, credential rotation and the exact restore boundary.
