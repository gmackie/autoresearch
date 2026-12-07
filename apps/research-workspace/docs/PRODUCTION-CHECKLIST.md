# Production readiness and operational handoff

This checklist describes the source at closeout on 2026-12-07. It is an acceptance checklist, not a claim that every box has passed. Keep the latest observed release result in [DEPLOYMENT.md](DEPLOYMENT.md). The broader sequencing and design belong in [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md).

## 1. What is actually implemented

| Surface | Current behavior | Source of truth |
| --- | --- | --- |
| Research coordination | A persistent `CampaignDO` admits and settles work; each new attempt has a persistent `TrialDO`. | [backend/worker.js](../backend/worker.js) |
| Execution | Deterministic synthetic proposals, phases, case scores, reruns, metrics, and costs. No model, repository mutation, benchmark process, or actual agent is executed. | [research-engine.js](../src/research-engine.js) |
| Ordered goals | Primary through quaternary and additional ranks; exact lexicographic comparison, primary-only selection, or Pareto selection. | [goal-catalog.js](../src/goal-catalog.js), [RANKED-GOALS.md](RANKED-GOALS.md) |
| Live UI | WebSocket snapshots/patches, replay, gap recovery, and periodic reconciliation for the selected experiment. | [runtime-client.js](../src/runtime-client.js) |
| Local data | Workspace experiment index, review overlays, annotations, holdout demo overlays, and dataset drafts remain browser-scoped. | [App.jsx](../src/App.jsx), [LibraryViews.jsx](../src/LibraryViews.jsx) |
| Evidence | Paired-case summaries, separate evaluation splits, rerun variation, ranked decisions, and export. These describe supplied or synthetic observations. | [statistics.js](../src/statistics.js) |
| Access | Private Sites audience plus a server-side bridge using a backend service credential. This is not tenant-scoped backend authorization. | [worker/index.js](../worker/index.js) |

Keep “simulated” labeling visible wherever users could interpret a score, agent state, approval, or cost as a real production result. An approval in this prototype records local intent and does not deploy an artifact.

## 2. Reproducible checks available in the repository

Run from `apps/research-workspace` in `gmackie/autoresearch`, or the root of the Sites checkout.

Run from the workspace package root after installing its declared dependencies. Use the lockfile and supported installation workflow rather than silently upgrading packages.

```sh
node scripts/check-research-engine.mjs
node scripts/check-runtime-client.mjs
NODE_OPTIONS=--max-old-space-size=256 node scripts/check-ui.mjs
npm run build
node scripts/check-site-worker.mjs
```

The final check requires the freshly built `dist/server/index.js`; running it before the build can test an old embedded application. Run these sequentially in constrained environments. There is no `npm test` script today.

The engine script covers ranked selection, mixed directions, missing metrics, reservation accounting, optional caps, independent stops, pause/stop behavior, callback fences, scope checks, and versioned scientific edits. The client script covers typed failures, create-versus-reconnect behavior, campaign switching, multi-trial patches, preserved local overlays, and local-to-durable handoff. The UI script renders eleven routes and checks for broken output; it does not exercise interactions. The proxy script checks embedded assets, identity and origin enforcement, allowlisted routes, server-only credentials, fixed upstream routing, and redirect rejection.

The historical isolated harnesses are now tracked under [scripts/integration](../scripts/integration/README.md). They import the repository's pinned `esbuild` and Miniflare dev dependencies and use disposable system-temporary storage, with external Worker requests disabled.

```sh
npm run check:backend
npm run check:workerd
npm run check:bridge
npm run check:ranked-runtime
```

`check:backend` uses Node's SQLite with a fake clock, fake object contexts, and manually dispatched alarms. The other three execute actual workerd through Miniflare: real SQLite/alarms/hibernation/restart, Site HTTP/WebSocket proxying, and four-goal decisions through the proxy and live stream. They do not contact the deployed service or require its credentials. Run sequentially; the real-alarm checks take approximately 12 seconds each. Node 24 LTS is the recommended test runtime.

The local compatibility date defaults to `2026-11-25`, preserving the historical verification baseline. Set `RESEARCH_TEST_COMPATIBILITY_DATE` explicitly to test another supported date; do not silently substitute it for the deployed date. [DEPLOYMENT.md](DEPLOYMENT.md) must record which commands and date actually passed for the release. A tracked harness is not itself proof of a successful run.

### UI release gate

- [ ] Record the exact source commit, build result, published version, and deployment result together.
- [ ] Verify the current private audience before publication; retain it through the update.
- [ ] In the deployed browser, create a bounded experiment, rank four goals, reorder them, and inspect the saved selection policy.
- [ ] Confirm custom metric validation, optional iteration caps, guardrail selection, and save-from-any-tab behavior.
- [ ] Switch Monitor, Results, Candidates, and candidate evidence without changing experiments unexpectedly.
- [ ] Exercise a single synthetic trial: admission, phase updates, settlement, reservation release, result reason, and recorded goal vector.
- [ ] Check Pause draining and Stop cancellation using bounded trials; leave verification runs settled.
- [ ] Check phone/tablet layouts, keyboard navigation, modal scrolling, visible validation, and persistent editor actions.
- [ ] Verify unavailable/reconnecting states do not claim a healthy live connection or turn pending measurements into failures.

If preview infrastructure is unavailable, record that limit and use the supported private deployment for browser verification. Do not claim screenshots or interaction coverage from server rendering alone.

## 3. Deployment configuration and secret handling

| Location | Required names | Operational rule |
| --- | --- | --- |
| Backend Worker | `CAMPAIGNS` → `CampaignDO`; `TRIALS` → `TrialDO` | Preserve existing namespace bindings during a code update. |
| Backend secret | `RESEARCH_SERVICE_TOKEN` | At least 32 characters; never put the value in source, URLs, client bundles, or logs. |
| Private Site secrets | `RESEARCH_BACKEND_ORIGIN`, `RESEARCH_SERVICE_TOKEN` | HTTPS backend origin and matching server credential. The browser calls the same-origin bridge. |
| Migration | `v1`, introducing the two SQLite classes | Do not recreate or rename established classes/namespaces during a UI release. |
| Backend example | `backend/wrangler.example.jsonc` | Current source example uses compatibility date `2026-12-06` and enabled invocation logs/traces. |

Resource identifiers and the previous deployed environment are recorded in [DEPLOYMENT.md](DEPLOYMENT.md). The example is configuration, not proof of the current deployment state. Validate binding names and migration continuity before any backend change; do not rotate credentials merely to update the UI.

The Site bridge requires the platform-injected authenticated-user header, enforces same-origin mutations/upgrades, allows fixed research routes, and rejects upstream redirects. Its identity check depends on the trusted hosting boundary. Do not expose this handler behind an arbitrary proxy that lets clients supply that trusted header.

## 4. Coordination invariants to preserve

The implementation provides at-least-once delivery with idempotency and fencing. It does not provide an exactly-once network.

- **Atomic admission:** the campaign commits its budget reservation, trial record, and dispatch outbox together. In-flight reservations count against budget and iteration/concurrency admission limits.
- **Stable identity:** campaign and trial object names are deterministic. Trial initialization is idempotent. Imported terminal fixtures do not start new runners.
- **Command replay:** the campaign stores each idempotency key with a request hash. Same-key/same-content calls replay the acknowledgement with current state; conflicting reuse returns 409. Records currently remain for the campaign lifetime.
- **Durable delivery:** persisted outbox entries use delivery tokens and 30-second claims, capped retry backoff, bounded batches, and request timeouts. Cross-object fetches occur outside the local storage transaction.
- **Settlement fences:** callback versions and phases must move forward; epoch, agent, parent, admission time, and reservation constraints must match. Terminal settlement releases a reservation and charges once.
- **Cancellation:** Stop fences the prior campaign epoch, cancels active records, releases reservations, and sends durable cancellation. A trial cancellation tombstone prevents delayed initialization from reviving it. Pause only stops admissions.
- **Synthetic lease expiry:** an unfinished attempt becomes failed and releases its reservation. The current synthetic expiry path charges zero; that rule is unsuitable for unreported real provider consumption.
- **Committed streams:** updates are broadcast after transaction commit. Transport cursors differ from research-event sequence numbers. The client handles every trial in a patch, rejects duplicates, and retrieves a snapshot after a gap.

Retain failure-injection cases for lost acknowledgements, duplicate/out-of-order callbacks, process eviction, restart, delayed cancellation, expired leases, transaction rollback, and reconnect with a stale cursor.

Application limits are explicit: 5,000 stored trials per campaign, 16 objectives, 64 constraints, 16 agents, 256 sockets per campaign, 1,024 retained transport frames, and at most 256 replayed frames per reconnect. Oversized or old replay requests reset to a snapshot. These are configured ceilings, not measured throughput guarantees. An unset user iteration cap stays unset when the service capacity ceiling stops a run.

## 5. Production blockers and acceptance gates

### P0 — before connecting a real runner

- [ ] Introduce an authenticated runner protocol with bounded job leases, immutable evaluator/dataset/scorer identities, result schemas, artifact hashes, and explicit provenance.
- [ ] Preserve the existing admission/settlement fences while making provider submission idempotent and separating submission, execution, evaluation, and confirmed settlement.
- [ ] Replace the fixed synthetic reservation and illustrative costs with a documented metering policy, upper bounds, partial consumption, cancellation charges, and reconciliation for unknown outcomes.
- [ ] Isolate candidate execution from scorer definitions, service credentials, control-plane mutations, and sealed holdout inputs. Enforce scope at execution time, not only from a reported changed-path list.
- [ ] Persist an operation identifier before issuing a browser command. Reuse it after an ambiguous response or offer explicit reconciliation. The current client generates a new UUID per invocation; a second user click is a new operation, not a safe retry of an uncertain first command.
- [ ] Put runner credentials and execution policy under explicit workspace authorization. Swarm role labels alone do not enforce distinct permissions or agent processes.

### P1 — before multi-user research workspaces

- [ ] Add a durable workspace registry for listing, ownership, discoverability, and lifecycle of experiments. The current browser index is not a cross-device catalog.
- [ ] Derive tenant/workspace scope from verified identity and policy, namespace object identity accordingly, and authorize reads, commands, subscriptions, exports, and artifacts. Possession of a campaign ID plus the shared service credential currently reaches that campaign.
- [ ] Move reviews, annotations, dataset drafts, and audit decisions to durable records with identity, revision, conflict handling, retention, and access checks.
- [ ] Add a workspace-level event/aggregate feed. Today only the selected campaign has an active subscription and 15-second reconciliation; overview values for other campaigns can be stale.
- [ ] Store immutable research artifacts outside large control snapshots; add pagination and incremental aggregates. Profile cloning, frontier calculation, serialization, fan-out, and browser statistics before raising caps.
- [ ] Add retained-data export/deletion, operational audit trails, redaction, backup/recovery drills, and credential rotation procedures with measurable outcomes.

### P2 — before autonomous organizational use

- [ ] Define and test Source/Verify/Flightdeck handoffs against immutable revisions and evidence receipts. Research success must not itself authorize merge or deployment.
- [ ] Implement the planned OAuth-protected MCP tools, resources, task/event lifecycle, cancellation, and UI links as actual discoverable capabilities. The present research API is not an MCP server.
- [ ] Enforce workspace and organization budgets across concurrent campaigns, runner/provider quotas, fair scheduling, and bounded swarm information exchange.
- [ ] Load-test realistic histories and simultaneous viewers; set latency, recovery, failure-rate, storage, and cost budgets from measurements.

## 6. Research evidence acceptance

- [ ] Every selection metric must identify its actual evaluator output, unit, direction, aggregation, dataset split, and version. A custom goal field does not create a scorer.
- [ ] Preserve the stored decision, comparison reference, full ranked values, decisive rank, eligibility, and contract version. Label later reconstructed comparisons distinctly.
- [ ] Explain exact lexicographic ties honestly: lower priorities may rarely decide continuous-valued metrics. Any future tolerance/equivalence rule requires an explicit versioned policy and dedicated tests.
- [ ] Keep development, selection, and final holdout observations separate. Supply genuine holdout evaluation through a separately authorized evaluator; the current local demo check is synthetic.
- [ ] Treat the seeded 2,000-resample paired bootstrap as a descriptive interval over supplied matched cases. It does not correct adaptive selection, repeated peeking, multiple comparisons, clustering, or a curated sample.
- [ ] Keep rerun variation separate from independent case count. Define independent sampling units and confirmation criteria before claiming generalization or production improvement.
- [ ] Report missing/invalid measurements and unknown hard constraints explicitly. Do not infer p95 latency from one duration or turn unavailable evidence into zero cost or a passing gate.

## 7. Recovery and next-agent handoff

On a connection failure, inspect access/configuration and the selected campaign's snapshot before creating anything. The client creates only after a typed API 404; auth failures, HTML errors, and outages preserve local state. During local-to-durable handoff, admissions pause while active local work finishes. Conflicting remote history is an explicit error; preserve both histories rather than overwriting one.

For a stuck campaign, inspect its stop reason, active reservations, trial leases, pending deliveries, and last committed cursor. Reconnect or replay is a read operation; do not reset data as a recovery shortcut. An ambiguous real-runner result must eventually enter an explicit reconciliation state, not silently resubmit or refund.

The next implementation agent should start with the committed release record, reproduce the checked-in tests, choose one acceptance gate, and preserve the shared engine's invariants. Deliver code, reproducible failure cases, an updated capability boundary, and measured validation. Avoid increasing concurrency or removing caps before the corresponding accounting, isolation, and load gates pass.
