# Prototype closeout

Date: December 7, 2026.

## Delivered scope

The standalone Kumo research workspace includes ranked and custom goals, guardrails, optional iteration caps, independent stop conditions, synthetic single/parallel/island search, durable CampaignDO/TrialDO coordination, streaming trial state, statistics, candidate evidence, review workflows and exports.

The UI refinement consolidates navigation into Dashboard, Experiments and Reviews; selected experiments share Monitor, Results and Candidates. Setup can be saved from any tab. Advanced controls use progressive disclosure. Outcomes and the deciding goal lead the Results page. All ranked goals and detailed evidence remain accessible.

Source and browser review identified and fixed missing accessible names on collapsed navigation buttons and the compact search control. No other material regression was found in the changed routing, editor, controls or statistics semantics.

## Verification record

| Check | Observed result |
| --- | --- |
| Production Vite/Worker build | Passed before final packaging; 219 modules, four embedded assets |
| Shared engine | 24 scenarios passed |
| UI server rendering | All 11 existing routes passed |
| Runtime client | All 10 focused scenarios passed |
| Site proxy | Embedded app, authentication, missing configuration, allowlisted paths, same-origin enforcement, credential isolation and redirect rejection passed |
| SQLite fake-object harness | Passed authentication, limits, identity, commands, duplicate dispatch, reservations, swarm, optional cap, cancellation, reconstruction and replay |
| Isolated workerd harnesses | All three passed: durable runtime (9 event frames, 2 trial objects), Site bridge (3 frames), and ranked runtime (6 frames), with external requests disabled and explicit compatibility date 2026-11-25 |
| Interactive browser | Passed on the published Site at desktop, 390 px mobile and 768 px tablet widths. No document overflow at mobile/tablet sizes; browser error log empty |

Browser checks covered Dashboard, shared experiment selection across Monitor/Results/Candidates, four ranked goals, the reached iteration limit, the goal editor, optional iteration limits, agent choices, Summary/Evidence/Trial history and exact-value display. Editor changes were canceled after verification. Responsive checks confirmed readable results and a usable mobile editor with a persistent save action.

The integration harnesses are now committed source under `scripts/integration/`, with pinned test dependencies and disposable local state. The first port exposed a Miniflare v5 API mismatch: object enumeration requires `TrialDO`, the exported class, rather than the `TRIALS` binding. The harness was corrected; this was a test-adapter issue, not a change to production coordination.

## Repository organization

The GitHub destination is `gmackie/autoresearch`, under `apps/research-workspace`. The original training project remains at the repository root. The workspace includes the UI, engine, Worker proxy, Durable Object backend, lockfile, tests, research sources and plans.

`scripts/export-source.mjs` produces a portable source export and SHA-256 manifest. It excludes generated bundles, local dependencies, credentials and private Site identity. The account-specific deployment record is replaced with a portable deployment guide. The public source still describes every required binding and environment variable by name.

## Next implementation work

The current runner, agents, scores, traces, costs and holdout examples remain simulated. Only the selected campaign has a live client subscription; workspace-wide authoritative aggregation, durable shared reviews and tenant-scoped authorization remain planned. Real runners and independent evaluators, actual usage settlement, reproducible artifacts, remote OAuth MCP and downstream delivery integrations are specified in [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md).

The plan is divided into P0–P7 with dependencies and acceptance gates. [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md) provides exact commands, operational invariants, deployment boundaries and the next-agent handoff.
