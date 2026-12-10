# Measured runners and search lanes

The implementation distinguishes synthetic demonstrations, measured retrieval runners and a separate repository execution profile. `benchmark` executes the owned lexical retrieval evaluator against versioned cases. `service` uses an authenticated Worker service binding and the same retrieval contract; it never substitutes synthetic measurements when unavailable. The installed `workerd-module-v1` repository profile has its own contract, assignment and evidence schemas.

Repository recipes retain the `repository-plan` definition mode and `not-executed` exports. The Repositories workflow accepts a separate executable input for the installed module profile. A Lighthouse, Playwright, k6, package or language command in a generic plan still requires a compatible adapter. [REPOSITORY-PARADIGMS.md](REPOSITORY-PARADIGMS.md) defines the broader recipe gates; [REPOSITORY-EXECUTION.md](REPOSITORY-EXECUTION.md) is the current module execution contract.

## Isolated repository module profile

`runner/profile.js` installs `workerd-module-v1`: one UTF-8 JavaScript ES module, a configurable entrypoint/export, private development and holdout fixtures, and exact `autoresearch-js build`, `test` and `evaluate` adapter commands at repository root. The profile compiles the actual code, invokes its export and compares results in the host evaluator. Expected answers, provider credentials and control-plane bindings never enter candidate isolates; the production Worker Loader denies outbound network and subrequests.

The profile binds required-case failures, exact entry-module gzip bytes, compile/suite elapsed time and flakiness. Warmups are excluded from measurement summaries while their correctness failures still block eligibility. Missing or skipped commands remain explicit. This supports pure utility modules from frontend, backend and shared repositories; it does not install dependencies, transpile TypeScript, run an application server, browser or database.

`autoresearch.repository-runner.v1` assignments bind workspace/run/trial, attempt, exact source/candidate/parent, contract, workload, environment, search step and deadline. RepositoryCampaignDO stores complete comparison groups before dispatch; RepositoryTrialDO owns each immutable development or holdout assignment. Duplicate submission reuses its identity. An interrupted execution fails rather than automatically rerunning; cancellation and lease expiry fence late completion. The execution lease is at most 60 seconds within a five-minute admission deadline.

The module runner makes no external paid calls. External charge is zero while platform compute remains unpriced. Source import verifies bytes and canonical Git identities, not current provider authority. Additional profiles and externally authorized model-generated edits need their own adapters; the retrieval service protocol remains unchanged.

## Owned benchmark

`backend/scientific.js` pins the dataset, three disjoint splits, scorer definitions, baseline configuration and evaluator implementation. `backend/runner.js` generates a bounded configuration mutation, executes development cases, and returns observations, paired evidence, a candidate artifact, a checkpoint, and a content-addressed receipt. The UI can inspect the actual results and the metrics that decided selection. See [SCIENTIFIC-CONTRACTS.md](SCIENTIFIC-CONTRACTS.md) for measurement definitions.

The four default objectives are retrieval recall, precision, context term count, and executed comparisons. A context term is not a model token. Elapsed evaluator time is recorded as execution telemetry and is not reported as a population p95. No paid model call occurs in this adapter. The examples establish behavior on the owned dataset, not general task quality for arbitrary customer workloads.

An assignment is persisted before execution. Its digest covers workspace/campaign/trial, epoch, attempt, contract, candidate, parent, lane, seed, allowance, deadline and execution policy. A restart can repeat the same deterministic evaluation safely. The receipt binds that assignment to the measured observations and evidence. Changed artifacts, expired leases, or a different parent are rejected.

## Search methods, parallel lanes, and islands

Explicit versioned search policies support six methods on owned retrieval configurations and finite repository file alternatives: greedy hill climb, best of N, coordinate sweep, random search, random restart and a continuous elitist beam archive. Search method, ranked selection policy and swarm concurrency are independent settings. Repository domains permit one to eight file coordinates and bounded exact replacements; admission checks every possible combination's size without enumerating the domain. The bounded algorithm semantics are documented in [REPOSITORY-PARADIGMS.md](REPOSITORY-PARADIGMS.md#runnable-search-methods).

Best-of-N and coordinate cohorts freeze their parent and withhold partial members from selection until the cohort resolves. Remaining trial/budget capacity can shorten a cohort; manual stop records a truncated cohort rather than inventing missing evidence. Random restart retains a lane trajectory and the global best separately. Beam width bounds distinct eligible parent configurations; it is not the count of in-flight workers. Seeded proposals and admitted operators are deterministic from their pinned inputs.

The retrieval engine admits one trial per available lane and reserves before dispatch. Each trial has its own TrialDO. Parallel lanes cannot rewrite admitted ancestry when another result wins. Retrieval islands allow eligible migration after the configured `runner.migrationInterval` (default five completed trials), with source and target recorded. Repository islands use distinct parent scopes and immutable group ownership; they do not imply a configured model collaborator or provider migration service.

Local proposals change an allowed retrieval configuration field; random methods sample the declared bounded retrieval domain. Candidate and configuration digests are separate: two proposals can share a configuration while retaining different ancestry. Exact repeats cannot improve a strictly ordered incumbent; they remain visible evidence. A checkpoint records contract, configuration, candidate, parent and lane identity. Explicit policies additionally bind search policy and admitted step/operator identity through assignments, receipts, and checkpoints. Records without a search policy retain the historical proposer and scientific representation.

The beam archive and island lanes are not differential evolution or genetic programming. Model-directed collaborators require a separately configured proposer or external runner. Search settings cannot create an unavailable execution profile or metric adapter.

## External runner protocol

The `service` runner requires `RESEARCH_RUNNER` and the server-only secret `RESEARCH_RUNNER_TOKEN`. The campaign must define a positive `runner.reservationUsd`. The adapter invokes only that service binding, with no caller-controlled origin or redirect.

| Operation | Binding request | Required behavior |
| --- | --- | --- |
| Capabilities | `GET /v1/capabilities` | Protocol `autoresearch.runner.v1`; `idempotentSubmit`, `statusByAssignment`, and `enforcesAllowance` are true |
| Submit | `POST /v1/trials/submit` | Persist the immutable assignment before starting bounded work; deduplicate its identity |
| Status | `POST /v1/trials/status` | Resolve by assignment identity even when the submit acknowledgement and provider handle were lost |
| Cancel | `POST /v1/trials/cancel` | Stop further actions cooperatively; do not claim that cancellation proves final billing |
| Usage | `POST /v1/trials/usage` | Cumulative charge, unique receipt identity and explicit final/unknown state |
| Checkpoint | `POST /v1/trials/checkpoint` | Return a content-addressed checkpoint bound to assignment and epoch |

Responses echo protocol, assignment ID and digest, epoch and attempt. A completed response includes an immutable result artifact and receipt. The adapter verifies contract/candidate identity and observation digest, requires measured objective values, and rejects a changed handle or incompatible result. Transport retries retain the assignment; an ambiguous submission triggers status reconciliation instead of a new trial or blind resubmission. Provider execution must obey the advertised allowance contract; local validation alone cannot enforce an external invoice ceiling.

This service protocol pins the owned retrieval candidate/scorer schemas and `userCode: false`. The installed module executor uses the separate repository protocol described above, with source/workload/environment identities and tree/patch artifacts. Additional repository runners must implement that boundary or a separately versioned compatible profile. Do not relabel arbitrary output as retrieval evidence or weaken its checks; the immutable evaluator capsule and stored retrieval receipts replay unchanged.

## Accounting and cancellation

Measurement completion and financial settlement are independent. A service result can finish while usage remains unknown. The engine records accounted charges and keeps the remaining reservation `unsettled`. Full stop and single-trial cancellation fence late scientific results while retaining unresolved financial authorization. A later authenticated cumulative receipt can settle accounting without rewriting the historical selection decision or inventing a cost observation.

Usage receipts are idempotent by identity and contents. Charges cannot move backwards. A late charge above the reservation is recorded as an accounting alert and stops admission; it is not silently discarded. Reconciliation is required before treating the overall invoice as complete.

The owned benchmark records zero **external** provider charge. Cloudflare CPU/storage charges are explicitly unpriced and excluded from that authorization balance. `usageSettlement.invoiceComplete` is false for this reason. The zero external charge is not inserted into a scientific `cost_usd` goal.

## Optional model proposer

`requestModelProposal` supports an OpenAI-compatible service binding `RESEARCH_PROPOSER`, its server secret, and the explicit `RESEARCH_PROPOSER_MODELS` allowlist. A pinned price schedule, conservative input bound, output cap and allowance check are required. The model receives allowed configuration fields and objective directions; it receives no development labels or held-out cases and cannot invoke tools or arbitrary code. Output is validated into a candidate artifact. Provider usage remains unreconciled until an authoritative charge is available.

This adapter is implemented and tested with an isolated binding. It is not automatically connected to Babbit or any paid model, and the owned benchmark does not invoke it implicitly. Deploying a receiver requires its matching protocol, credentials and price/usage reconciliation.

## Verification

`node scripts/check-runner.mjs` covers actual measurements, clean reruns, assignment/lease validation, cancellation, financial reservations, authenticated service behavior, ambiguous transport, receipt validation, overrun handling and the model allowlist. `node scripts/integration/check-workspace.mjs` exercises the owned benchmark through actual workerd, two concurrent lanes, persisted TrialDO state, the workspace feed, holdout gating and process restart. Existing synthetic engine checks are retained.

Repository contract/search/input/source checks cover protected mutations, pinned commands, scorer units and aggregation, full domains and serialized-size bounds. `scripts/integration/check-repository-execution.mjs` executes the module adapter in actual workerd; `scripts/integration/check-repository-runtime.mjs` exercises the new DO workflow, complete groups, holdout, approval, blocked delivery, pagination, cancellation and restart. The evaluator implementation manifest is checked during build. Use the release and qualification records for observed outcomes and environment limits.
