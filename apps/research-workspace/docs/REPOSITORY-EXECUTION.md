# Executable repository research

Updated December 10, 2026. This is the implementation and operating contract for the first repository execution profile. [REPOSITORY-PARADIGMS.md](REPOSITORY-PARADIGMS.md) retains the broader recipe catalog and R1–R6 acceptance plan. The release record identifies the deployed builds; local checks alone do not establish a hosted release.

## Delivered workflow

The Repositories workspace prepares an immutable source and evaluation bundle, measures its baseline, searches actual code alternatives, streams progress, retains every attempted candidate, independently validates an exact selection, records owner/admin approval, and persists an exact Runway preview intent. Preparation and reads execute no candidate code. Baseline, search, validation, approval and handoff are separate explicit actions.

The installed `workerd-module-v1` profile evaluates one JavaScript ES module in an isolated Worker. It supports a configurable entrypoint and independent development/holdout fixtures. It compiles the actual module, calls its named export, compares results outside the candidate isolate, and measures its actual compressed bytes and elapsed command durations. This is an executable slice for pure frontend utilities, backend functions and shared full-stack modules. It does not build an entire frontend, run a server, install packages, start a browser, or provision a database.

| Plan stage | Implemented boundary | Remaining extension |
| --- | --- | --- |
| R1 — Inputs | Verify a complete Source export or canonical snapshot against exact file bytes, modes, Git tree, raw commit and manifest; reject before capacity reservation | Per-user KanBanger/Source/Runway catalogs and delegated provider authorization |
| R2 — Contract | Distinct immutable repository contract, candidate, profile, workload, assignment, evidence and validation artifacts | Additional independently versioned profiles and their metric bindings |
| R3 — Execution | Real Worker Loader isolation; immutable admission, bounded deadlines, cancellation fencing, durable progress and recovery | Package/shell, browser, API-load, database and additional-language execution environments |
| R4 — Measurements | Baseline replay, required inventory, exact entry-module gzip bytes, fresh repeated assertions, command receipts and raw observations | Browser, field-performance, load, CPU/memory and query adapters |
| R5 — Search/live evidence | All six methods over bounded file alternatives; concurrent/island lanes, complete comparison groups, compact live snapshots, exact evidence detail | Autonomous model-generated repository edits, distributed external runners and larger artifact storage |
| R6 — Validation/handoff | Fresh held-out baseline/candidate evaluation, locked selection, exact review, immutable Runway intent and receipt verification | A configured authorized Runway receiver and an observed real preview completion |

## Inputs and Source integrity

`GET /api/repository/example` returns a complete runnable example. An execution input has schema `autoresearch.repository-execution-input.v1` and contains `definition`, `source`, `domain`, and optional `profileId`, `entrypoint` and `workload`. The definition includes ranked goals, constraints, stop/search/swarm settings, repository commands and system links. The source contains all selected files and a verifiable immutable Git commit; an arbitrary branch label is insufficient.

For a native Source export, combine the exact `source_acquire_plan` response, `source_git_object_read` commit object, and every `source_file_read` result into `{acquisition, rawCommit, files}`. The source-acquisition endpoint verifies complete membership, file length/digests, canonical Git blob/tree identities, and the raw commit's identity. It accepts the provider's bounded informational limits without using them to relax this evaluator's limits. Sparse exports, symlinks, submodules, path escapes and credential files are rejected.

The resulting source artifact can be attached to an input bundle. Its Source repository, commit, tree and manifest pins propagate into the scientific contract. Importing valid bytes does not establish current permission to query a provider. The Site does not borrow another app's token, fabricate a project-to-repository association, or mark imported reference metadata as live provider authorization.

A mutation domain has one to eight distinct existing-file coordinates and a finite set of exact replacement contents. The baseline is index zero in each coordinate. At most 64 supplied alternatives and 256 KiB of replacement content are accepted. Every allowed combination must fit the source and execution-envelope limits. Candidate ancestry is resolved from stored authoritative artifacts; a caller cannot forge a parent to bypass the original protected-file policy.

## Measurement and selection

The profile requires these exact adapter commands at repository root: `autoresearch-js build`, `autoresearch-js test`, and `autoresearch-js evaluate`. They are argv descriptions dispatched to installed code, not strings interpolated into a shell. A recipe's `npm`, `go`, `cargo` or browser commands cannot silently execute through this profile.

| Metric | Meaning |
| --- | --- |
| `test_failures` | Independently observed required-case failures |
| `initial_js_gzip_bytes` | Gzip bytes of the exact entry module under the pinned compression implementation; not a whole-page bundle or network transfer measurement |
| `build_duration_ms` | Elapsed compile/initialization measurement in the declared runtime |
| `test_duration_ms` | Elapsed required suite execution in that runtime |
| `flake_rate` | Instability across fresh measured repetitions of the fixed required inventory |

Each supported metric binds its unit, sample unit, estimator, repetition aggregation and missing-data rule. Unknown hard goals fail preparation. Raw observations and required inventories must reproduce the recorded result; candidate output cannot self-certify a gate. Warmups are excluded from measurement summaries but their correctness failures still block eligibility. Failed compilation records skipped downstream commands explicitly.

Primary, secondary, tertiary and quaternary goals use the same ordered objective semantics as the workspace. Further goals remain supported. In lexicographic mode, a lower priority decides only after higher priorities tie under the declared exact comparison. Primary-only and Pareto selection are separate policies. A changed scientific input creates a different contract; editing a score label cannot change an installed metric's meaning.

The six implemented search methods are greedy, best of N, coordinate sweep, seeded random search, random restart, and beam search. They operate on supplied finite code alternatives. Best-of-N and coordinate groups share a frozen parent and wait for all admitted members before selection. Restart trajectories preserve their ancestry; the beam retains distinct eligible parents. Parallelism and island topology are independent of winner selection. These are actual concurrent candidate lanes; paid model collaborators and autonomous coding agents require their separately installed proposer adapters.

Optional iteration caps remain `null` when unset. The service independently caps a repository run at 128 candidates. Elapsed time, plateau patience, primary target and manual stop are separate boundaries. Pausing stops new groups and drains admitted work. Stopping cancels unresolved assignments and marks only genuinely incomplete comparison groups as truncated.

## Durable execution and recovery

`RepositoryCampaignDO` owns the immutable preparation, assignments, groups, selected candidate, validation, approval and handoff intent. `RepositoryTrialDO` owns one immutable execution assignment. `WorkspaceDO` indexes compact run projections and supplies membership checks and change notifications. `DeliveryDO` retains the existing approved-intent delivery boundary.

The new class names use additive migration `v4`; existing `v1`–`v3` namespaces and retrieval artifacts are preserved. Object identities include workspace and run. The same backend authentication and roles apply to UI and MCP. Candidate Worker instances receive no provider or control-plane binding, no expected answers, and no external network access. The production adapter uses `globalOutbound: null`, an empty environment, zero subrequests and a per-invocation CPU limit. The source is compiled JavaScript; Dynamic Workers do not provide an implicit TypeScript build step.[1–2]

Assignments are persisted before execution. A repeated immutable submission returns the existing assignment. A lost acknowledgement is reconciled against that identity. Trial completion is accepted only while the matching lease remains valid; cancellation or expiry fences late results. An interrupted execution is recorded as failed and is not automatically rerun with a new identity. The watchdog is armed before committing admitted work.

The execution lease is at most 60 seconds. Admission-to-deadline allowance is at most five minutes, including queueing, and search duration can shorten it. Candidate code may continue until platform enforcement terminates an already executing invocation; cancellation prevents additional case admissions and acceptance of a late result. No external paid calls are available in this profile. External charge is recorded as zero and infrastructure compute remains explicitly unpriced.

## Live state, evidence and limits

Run snapshots contain compact candidate summaries, metrics, checks, receipt identities and evidence counts. Full command receipts, raw observations, log/sample artifacts, source and patches live in separate per-candidate documents and are read only for the inspected candidate. The UI fences delayed responses by workspace, run, candidate and evidence identity. A small selected-evidence cache avoids repeatedly downloading every artifact on each progress update.

Run WebSockets send current committed snapshots with cursors. Reconnect recovers current state; it does not promise historical frame replay. `/events?cursor=N` separately pages retained ordered events. Its `cursor` is the last event returned, `latest` is the current head, `hasMore` means another page remains, and `gap`/`reset` identify expired or future cursors. Membership is checked again on broadcasts and ping; revoked viewers are closed.

| Bound | Value |
| --- | --- |
| Runs per workspace | 200 |
| Candidate trials per run | 128 |
| Simultaneous assignments | 8 |
| Source | 512 regular UTF-8 files, 2 MiB total |
| HTTP input/assignment envelope | 3 MiB encoded JSON |
| Single repository durable document | 6 MiB encoded JSON |
| Retained run events / page | 512 / 256 |
| Delivery intent | 2 MiB encoded JSON |

Preparation checks JSON expansion, complete material storage, baseline execution size and the worst independent-coordinate combination before reserving capacity. Runtime writes and actual assignment creation repeat the exact bound. Definitive admission errors stop the search with an actionable state rather than retrying the same invalid proposal forever. Larger repositories or artifacts need a different storage/execution profile.

## Final validation, review and Runway

Final validation requires a completed eligible improvement and a resolved, paused search. It locks the selected candidate and evaluates both that exact candidate and the pinned baseline against separate held-out cases. Search cannot resume after releasing this evidence. Both runs must pass required checks, and the candidate must avoid a held-out regression under the same objective order. These checks do not establish broad generalization or statistically correct adaptive selection; the UI's measurements remain descriptive.

An owner or admin may approve only the exact passed validation. The approval pins candidate, contract, development evidence, final-validation and system-link digests. Runway admission also requires complete Source pins and an exact Runway workspace, plan and plan revision.

The campaign persists one immutable delivery intent before dispatch. A later actor or retry cannot replace it during an ambiguous acknowledgement window. The returned delivery state must echo the exact intent and evidence identities, including final validation. Definitive client errors do not loop through transport retries. Missing receiver configuration persists a blocked intent. A preview request, an accepted preview, and a completed preview are different states; no merge or production rollout follows automatically.

## API, agents and verification

Repository API routes are `/api/repository/capabilities`, `/example`, `/source-acquisition`, `/runs`, and `/runs/:id/{actions,events,stream,trials/:candidateId}`. Actions are `baseline`, `start`, `pause`, `stop`, `validate`, `approve` and `handoff`. The last three require an exact candidate ID. Every mutation uses a stable idempotency key and workspace-scoped authorization.

The MCP catalog now has 29 tools, including nine repository tools. Repository actions return admission receipts; observe completion through run state, evidence, events or subscriptions. Retrieval trial tasks retain their existing task-extension semantics. Repository resources are `research://repositories`, `research://repository/{runId}`, and `research://repository-trial/{runId}/{candidateId}`. See [MCP.md](MCP.md).

Run `npm run check:all` for the complete suite. New source gates cover contract integrity, search invariants, Source acquisition, input-size amplification, selected evidence and setup UI. Actual workerd tests execute the production Loader adapter and new Durable Object workflow, including regression rejection, held-out validation, approval, blocked delivery, pagination, cancellation, revocation and full process restart. `runner/implementation-manifest.json` pins the recursively discovered production evaluator dependencies; the build verifies that identity before emitting backend modules.

The optional native Source qualification record is [REPOSITORY-QUALIFICATION.md](REPOSITORY-QUALIFICATION.md). It distinguishes authenticated Source acquisition, actual local isolated execution, and hosted deployment. [DEPLOYMENT.md](DEPLOYMENT.md) is the separate release record. Browser interaction, real Runway completion, production load and account-loss disaster recovery require their own observed evidence.

## Primary platform references

1. Cloudflare, [Dynamic Workers getting started](https://developers.cloudflare.com/dynamic-workers/getting-started/), checked December 10, 2026. Worker Loader configuration, network denial and compiled-module requirements.
2. Cloudflare, [Worker Loader API](https://developers.cloudflare.com/dynamic-workers/api-reference/) and [resource limits](https://developers.cloudflare.com/dynamic-workers/usage/limits/), checked December 10, 2026. Runtime loading, entrypoints and invocation limits.
