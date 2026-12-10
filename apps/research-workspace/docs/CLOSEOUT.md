# Measured workspace closeout

Date: December 10, 2026 (America/Detroit).

## Delivered

The research workspace now runs an actual retrieval hill climb with shared durable state. Its setup supports named primary, secondary, tertiary, quaternary and further objectives; installed metric presets and custom labels; hard and tracked guardrails; an optional iteration limit; budget, time, plateau and target stops; and sequential, parallel or island search lanes. Goal settings use progressive disclosure in the desktop and mobile editor.

WorkspaceDO owns membership and the workspace feed. CampaignDO coordinates reservations, admission, ancestry and selection. TrialDO executes the pinned evaluator or a configured external runner. DeliveryDO persists exact approved downstream intents and reconciles ambiguous outcomes. Campaign/trial namespaces include workspace identity; a service token alone is insufficient without a verified actor. Legacy global campaign state is preserved rather than assigned to a new owner.

Measured trials contain actual observations, independent baseline comparison, paired descriptive intervals, hard-gate results, candidate/contract/evidence digests, execution receipts and checkpoints. Uploaded retrieval datasets are validated, scoped to their workspace, and privately pinned to each experiment. Shared snapshots expose manifests rather than sealed case definitions. Scientific edits fork a new experiment even before its first measured trial. Final holdout release seals the experiment against additional search.

The browser now has a workspace-wide feed, shared drafts/reviews/notes, explicit workspace switching, executable dataset selection, measured evidence views, evidence exports, and persistent command retries. The outbox saves an exact command and its key before sending; blocked storage fails before a side effect. Full candidate evidence survives later compact projections. Unavailable shared state is not substituted with fabricated measured results.

The private Site exposes eighteen MCP tools plus research resources, durable trial tasks and SSE subscriptions. Commands use the same backend policy as the UI. Source, Verify, open-approval and Flightdeck handoffs are implemented as authenticated, capability-checked adapters with exact evidence authorization and a durable delivery outbox. Unconfigured receivers remain blocked.

## Verification

| Surface | Observed evidence |
| --- | --- |
| Build | Production Vite build and bundled Site Worker; four embedded assets |
| Selection engine | 24 scenarios, including four-goal ordering, guardrails, budgets, optional iteration cap and stale-result fencing |
| Scientific contracts | 18 scenarios with hand-computed measurements, deterministic reruns, tamper rejection, sealed splits and paired cluster analysis |
| Real runners | 17 scenarios, including actual evaluation, pinned edit forks, authenticated adapters, ancestry, cancellation and unknown/late usage |
| Delivery | Seven focused scenarios; actual workerd restart test observed one external-fixture submission and one status reconciliation after a lost acknowledgement |
| Browser command state | 16 focused scenarios for durable retries, storage failures, scope binding and monotonic workspace projections |
| Runtime client | 10 focused transport/reconnect scenarios |
| MCP | 14 protocol scenarios; tools, resources, per-request capabilities, tasks, cancellation, SSE and authorization |
| Proxy and UI | 25 rendered states (11 existing routes and 14 production views); verified identity forwarding, fixed upstream, origin checks and redirect rejection |
| Workerd integration | Backend harness, alarms/replay/restart, Site bridge, ranked runtime, shared workspace/private datasets, delivery recovery and bounded contention suites |
| Bounded recovery workload | Six isolated workspaces, twelve campaigns, twenty-four measured trials, two lanes per campaign, six workspace streams and a complete process restart |
| Interactive UI | Desktop editor; four ranked goals; optional iteration toggle; parallel four-agent/two-concurrent setup; 390 px mobile dashboard and editor |

Integration suites disable external network requests. Their configured local workerd compatibility date is 2026-11-25; the deployed Worker targets 2026-12-06. Local recovery and bounded load results are not production SLOs or a disaster-recovery certification. The browser preview verifies UI behavior; it has no signed-in backend identity. Hosted access and deployment identities are tracked in the private deployment record and release response.

## Operating boundary

The owned evaluator and concurrent search lanes are operational code. They measure a bounded retrieval configuration against an owned corpus, or a registered private retrieval dataset. They do not establish general production task quality. Its paired intervals are exploratory; deterministic reruns are not independent samples. The optional model proposer and external runner require configured services, allowed models and authoritative usage reconciliation. Their availability is discoverable.

The owned benchmark makes no paid provider call. Zero external charge does not include Cloudflare CPU or storage, which remains unpriced. Measured campaigns currently retain up to 128 trials, workspaces admit up to 500 experiments, and streaming projections retain bounded summaries; larger datasets/history need artifact offload and pagination.

No external model service or delivery receiver was connected by inventing a credential. No merge or production rollout is implied by research approval. Organization-wide SLOs, provider reconciliation against real invoices, retention/deletion policy, larger-scale capacity and platform disaster recovery remain explicit release gates in [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md).

## Repository and handoff

The GitHub application remains under `apps/research-workspace` in `gmackie/autoresearch`; the original upstream training project remains at the repository root. The clean portable export includes the complete UI, four-DO backend, scientific harness, adapters, MCP server, pinned dependencies, test scripts and operating documentation. It excludes private hosting metadata, credentials, generated bundles and local runtime data, and includes a SHA-256 source manifest.

Start with [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md), then [OPERATIONS.md](OPERATIONS.md). The detailed P0–P7 plan is preserved in [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md), with runner, scientific, delivery and MCP contracts documented separately. Run `npm run check:all` from the application package root.
