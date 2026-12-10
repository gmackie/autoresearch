# Repository optimization recipes and search methods

Updated December 10, 2026. This document distinguishes executable search behavior from repository experiment specifications. Product defaults and the rollout sequence below are application design decisions, not performance claims about the cited tools or algorithms.

## What the product supports

Autoresearch provides reusable frontend, backend, full-stack, and custom repository recipes. A recipe supplies ranked goals, required checks, a suggested search method, file scope, and a measurement plan. Users can customize those definitions, save them as durable workspace drafts, and export an explicit `not-executed` experiment specification.

Six search methods are implemented for owned retrieval configurations and **finite repository file alternatives**: greedy hill climb, best of N, coordinate sweep, random search, random restart and beam search. The separate `workerd-module-v1` profile compiles and evaluates an actual JavaScript ES module under an independent fixture harness. Selecting a recipe does not install a browser, load generator or database adapter.

Generic recipe plans retain `runner.kind: "repository-plan"`, `supportsExecution: false` and `status: "runner-required"`. They must be rejected by the retrieval campaign execution path. Repositories accepts a different `autoresearch.repository-execution-input.v1` bundle with verified files, immutable alternatives and a compatible workload; its capability endpoint advertises the module profile only when its Loader and DO bindings are configured. The original authenticated service-runner protocol remains retrieval-specific. [REPOSITORY-EXECUTION.md](REPOSITORY-EXECUTION.md) defines the installed execution boundary.

| Capability | Current behavior |
| --- | --- |
| Frontend/backend/full-stack recipes | Typed, editable definitions with metric semantics, checks, command suggestions, and readiness requirements |
| Repository draft | Saved through the workspace's authorized durable draft path |
| Repository export | Versioned JSON definition, expected measurements, evidence requirements, and explicit execution/readiness status |
| Six search methods | Executable on retrieval configurations and supplied file alternatives; persisted parent, domain and search-step identity |
| Goal priorities | Primary, secondary, tertiary, quaternary, and further ordered goals; single, lexicographic, or Pareto selection |
| Swarm controls | Separate lane count, concurrency, and island topology; not an assertion that model collaborators are configured |
| KanBanger, Source, Runway | Explicit durable references and immutable pins; live provider catalogs and deployment observations remain subject to [SYSTEM-LINKS.md](SYSTEM-LINKS.md) |
| JavaScript module execution | Installed isolated profile for pure modules from frontend, backend or shared repositories; independent assertions, gzip size and command timings |
| Broader repository execution | Package/shell, browser, API-load, database and additional-language profiles remain unavailable until installed and verified |

## Three independent choices

**A recipe defines the experiment.** Page speed, API latency, database efficiency, and a critical user journey need different fixtures, observations, and required checks. Selecting a recipe makes those assumptions visible. It does not identify a universal quality score.

**A search method decides where to look next.** It chooses a parent and a mutation or sample from the declared domain. Search parameters belong to the experiment's identity. Changing the method or seed can change the sequence of hypotheses and therefore must not silently rewrite an existing run.

**A selection policy decides which measured candidate is preferable.** Primary-only selection uses the primary metric. Ordered priorities compare primary, secondary, tertiary, then quaternary and later goals; a later goal decides only when every earlier selected goal ties exactly. Pareto selection retains eligible nondominated tradeoffs. Hard checks apply before selection in every mode.

Worker count is a fourth, operational choice. Four workers do not imply a beam of four parents, a batch of four alternatives, or an evolutionary population. A best-of-N cohort may finish sequentially when concurrency is one. Separate controls make those distinctions inspectable.

## Runnable search methods

The shared `src/search-policy.js` contract uses `autoresearch.search-policy.v1`. The methods below are bounded implementations, not wrappers around similarly named external optimization libraries.

| Method | Search behavior | Useful application |
| --- | --- | --- |
| Greedy hill climb | Make a local single-coordinate change from an eligible incumbent; preserve the best measured result | Small implementation or configuration changes with fast feedback |
| Best of N | Evaluate alternatives from one fixed parent; partial results remain selection-pending until the cohort resolves | Comparing alternative implementations or hypotheses without giving early completions a different parent |
| Coordinate sweep | Keep a parent fixed while evaluating the remaining allowed values of one coordinate, then move to the next coordinate | Explicit knobs such as bounded batch sizes or cache settings |
| Random search | Seeded independent samples from the declared domain, with the pinned baseline as their ancestry reference | An optimizer baseline and exploration of interacting knobs |
| Random restart | Preserve the global best while a lane begins a seeded new trajectory after its non-improvement patience is exhausted | Local plateaus that benefit from a different starting configuration |
| Beam search | Retain a continuous elitist archive of distinct eligible parents, including the baseline when competitive, and expand them in turn | Maintaining several promising approaches instead of repeatedly mutating one winner |

The retrieval domain remains title weight, stop-word removal, synonym expansion, top K, minimum score and length penalty. The repository domain declares one to eight distinct existing-file coordinates, baseline contents and exact replacement alternatives, with at most 64 supplied alternatives and 256 KiB of replacement content. Every admitted combination must satisfy protected-file rules and source/storage/execution size bounds. Repository recipe examples such as cache sizes become executable only when represented by valid files and an installed evaluator that measures their effect.

The policy includes `method`, `batchSize` (2–16), `beamWidth` (2–16), `restartAfter` (1–1,000), and a 32-bit unsigned `seed`. Only relevant controls appear for each method. Defaults are a four-alternative batch, a three-parent beam, eight non-improving trials before restart, and seed zero. A missing policy retains historical behavior and does not retroactively change old scientific evidence.

Each admitted search step binds method, seed, sequence, parent, lane/scope, and its mutation operator. Cohort methods also bind their cohort identity and membership position. Restart steps record trajectory identity and whether a restart occurred. Beam steps record the bounded parent set and the selected parent. Persisting this input before dispatch makes recovery and ancestry review possible; an agent count alone cannot provide those guarantees.

Best-of-N and coordinate groups share a scope for solo/parallel lanes and use separate island scopes. Admission records requested/admitted group sizes and any capacity truncation. Manual stop resolves retained evidence and marks genuinely incomplete groups; it does not invent missing results or truncate a fully finished repository group merely because stop arrived before resolution. Coordinate sweeps visit retrieval knobs or the declared file coordinates. Random-restart trajectories may explore below the global incumbent while preserving its best result. Beam search retains a bounded archive, not a generational population; its parent pool can be island-local.

These methods have not been benchmarked as universally superior to one another. A fair comparison needs the same evaluator, mutation domain, total candidate or spend allowance, and several independently seeded campaigns when appropriate. Completed trials, independent cases, repetitions, and search seeds remain different quantities. A larger swarm does not itself establish a better optimizer.

### Algorithms that are not claimed

The product does not claim a Bayesian optimizer, simulated annealing, differential evolution, genetic programming, GEPA, MAP-Elites, or population-based training. Those have additional mechanics and evidence requirements. For example, basin hopping combines perturbation with local minimization, while differential evolution maintains and replaces members of a population.[7–8] A future implementation should expose its own versioned method and checkpoint state after testing its actual behavior. The old `evolutionary` swarm label is not proof of such an implementation.

## Recipe catalog

Recipe objectives are starting points and all numeric targets begin unset. They use ordered priorities by default. The exact definitions live in `src/repository-recipes.js`; custom goals remain possible through the same goal editor.

| Recipe | Primary → secondary → tertiary → quaternary | Evaluator specification | Suggested method |
| --- | --- | --- | --- |
| Frontend: page speed | Lab LCP → lab TBT → lab CLS → transferred bytes | Lighthouse CI and pinned browser journeys | Greedy |
| Frontend: bundle size | Initial JS gzip bytes → transferred bytes → lab LCP → build duration | Build/asset manifest, pinned compression, and browser runs | Greedy |
| Frontend: accessibility | Serious/critical automated findings → keyboard failures → journey pass rate → component failures | axe, keyboard assertions, and separate manual assessment | Greedy |
| Frontend: visual consistency | Unapproved visual differences → component failures → lab CLS → journey pass rate | Pinned screenshot environment and approved baselines | Best of N |
| Backend: API latency | API p95 → API p99 → CPU/request → peak memory | Load generator, contract tests, and runtime telemetry | Greedy |
| Backend: throughput | Throughput → API p95 → request error rate → CPU/request | Pinned offered-load schedule and SLO checks | Coordinate sweep |
| Backend: database efficiency | Measured query p95 → buffer reads → rows examined → CPU/request | Fixed query/data corpus, actual plans, and result-equivalence assertions | Greedy |
| Backend: resource efficiency | CPU/request → peak memory → API p95 → throughput | Fixed workload and CPU/memory accounting | Coordinate sweep |
| Full stack: critical journeys | Journey pass rate → test failures → journey p95 → request errors | Browser/API/data assertions in an isolated preview | Greedy |
| Full stack: end-to-end performance | Journey p95 → API p95 → lab LCP → transferred bytes | Runway preview identity with browser and load evidence | Best of N |
| Any repo: test reliability | Test failures → flake rate → suite duration → component failures | Immutable required inventory and fresh repeated suites | Greedy |
| Custom experiment | User-defined measurable goals | Explicit metric definitions and an installed evaluator binding | Greedy initially |

Common checks preserve a successful build, the required inventory and allowed mutation scope. Applicable recipes add journeys, authorization behavior, API/data compatibility, result equivalence, workload SLOs or visual baselines. The installed module profile independently observes build, required tests, inventory, scope and response equivalence. Browser, database, authorization and journey checks listed by broader recipes remain specifications until their adapters are installed. Repair goals and final acceptance criteria must remain explicit.

### Framework and language suggestions

The plan supports JavaScript/TypeScript, Python, Go, Rust and custom command templates. Commands are exact argv arrays with a repository-relative working directory. These generic templates are not executed by the module profile, which requires its installed `autoresearch-js build`, `test` and `evaluate` commands and dispatches them without a shell.

| Template | Build suggestion | Test suggestion | Evaluation suggestion |
| --- | --- | --- | --- |
| JavaScript/TypeScript | `npm run build` | `npm test` | `npm run research:eval` |
| Python | `python -m compileall -q .` | `python -m pytest` | `python research/evaluate.py` |
| Go | `go build ./...` | `go test ./...` | `go run ./research/evaluate` |
| Rust | `cargo build --release` | `cargo test` | `cargo run --release --bin research-evaluate` |
| Custom | User-supplied argv | User-supplied argv | User-supplied argv |

These are editable suggestions. Package managers, scripts, test dependencies, monorepo package roots, build targets, and evaluation programs must be verified against the selected Source revision. Python bytecode compilation does not demonstrate packaging or behavioral correctness. An invented `research:eval` script is not an installed evaluator. No framework is auto-detected from an unverified project label.

Allowed/protected file paths are also plan suggestions. Before code execution, validate them against the checkout, including colocated tests, fixtures, snapshots, test selection configuration, symlinks, and generated files. The evaluator's independent inventory and mutation-scope checks must enforce the boundary; a visually plausible glob list does not establish containment.

## Durable plan and export contracts

`autoresearch.repository-plan.v1` is the definition under `optimization.repository` or the equivalent top-level goal contract. It includes repository kind, selected recipe and recipe version, stack, relative root, allowed/protected paths, command steps, and evaluation settings. The evaluator settings hold fresh repetitions, warmup runs, and optional harness, environment, and workload/dataset digests.

Draft editing may retain incomplete values. Validation identifies missing commands, malformed pins, invalid paths, or unsupported settings. The normalizer rejects unknown fields and does not accept credentials or executable scorer objects. A valid plan is still not executable evidence.

`autoresearch.repository-experiment.v1` is the exported envelope. It contains the plan and ranked goals, constraints, stop/swarm/search settings, linked provider context, measurement definitions, expected evidence, and readiness. Its `executionStatus` is `not-executed`. The export uses metric aggregation/sample-unit definitions where the recipe has them; a custom metric needs a separately specified evaluator binding. Hashing this file would establish its integrity, not turn it into an execution receipt.

Readiness is a collection of explicit requirements:

1. Valid file scope, command steps, and repetition settings. Goal and scorer validity remain separate checks; custom metric names do not create an evaluator.
2. Source repository ID, full immutable commit OID, tree OID, and snapshot manifest digest.
3. Evaluator/harness digest covering actual scoring and gate definitions.
4. Environment digest covering runner image/runtime, relevant browser/device, resource limits, network, and cache policy.
5. Workload digest covering routes, queries, tests, fixtures, load schedule, and failure/exclusion rules.
6. A pinned isolated Runway deployment for recipes that require a preview.
7. A compatible, authorized repository evaluator with verified execution capabilities.

The generic plan's `runner-required` status remains explicit even when user-entered pins have valid shapes. A separate module execution input can satisfy the installed profile's narrower requirements with verified source bytes and independently pinned fixtures. References alone do not prove current provider access, deployment health or command execution; only retained execution evidence establishes what actually ran.

## KanBanger → Source → Runway context

Use the existing [system-link contract](SYSTEM-LINKS.md), not another independent project or repository identity layer.

**KanBanger** identifies the workspace/project that owns the optimization work and acceptance intent. A KanBanger project ID is not a Source repository ID. Repo associations must be resolved through the permitted provider path and explicitly selected.

**Source** identifies the exact starting repository snapshot. Preserve repository ID, commit OID, tree OID, and snapshot manifest digest. The candidate produced by a search is a different immutable tree/patch artifact with its own ancestry; reusing the starting tree digest as the candidate digest would hide the change being measured.

**Runway** identifies the environment and isolated preview used to exercise a candidate. Record the plan revision and actual deployment/artifact identity when available. A deployment reference is not a successful deployment receipt, and a passed trial does not authorize production rollout. New preview requests require the existing exact-evidence review and delivery boundary, in addition to compatible receiver authorization.

Live catalog/authorization gaps from [SYSTEM-LINKS.md](SYSTEM-LINKS.md) still apply. These recipes do not fabricate connector eligibility, forward another Site's identity, or grant a repository runner permissions to merge or deploy.

## Measurement rules

### Frontend

The lab LCP, TBT, and CLS metrics refer to repeated measurements in a declared browser/device/network setup. They are not field p75 Core Web Vitals. Core Web Vitals field thresholds are evaluated at the 75th percentile of visits, with relevant segmentation; TBT is not INP.[1] Store raw run values and profile identity, not only a rounded composite Lighthouse score. Lighthouse CI can express numeric and resource-budget assertions, but the adapter must preserve the units and aggregation it actually used.[2]

Measure the same routes and asset set with pinned cache, compression, and build rules. Visual tests need stable OS, browser, fonts, viewport, and rendering conditions; Playwright documents the environment sensitivity of screenshots.[3] Approved images and comparison settings belong outside the candidate mutation surface.

Automated accessibility findings are useful but incomplete. Axe-backed checks and keyboard assertions should remain distinct from manual accessibility review and inclusive user testing.[4] A zero automated violation count is not a general conformance claim.

### Backend

Record offered load, concurrency/arrival schedule, warmup, duration, payload distribution, fixture state, resource allocation, and cache policy. A latency improvement cannot be earned by dropping slow requests or silently excluding timeouts. Preserve attempted/completed/failed/timed-out counts and define percentile treatment before searching. Load-test thresholds can couple percentiles and error-rate gates.[5]

A fixed offered load below capacity may make throughput insensitive to the change. A capacity campaign must specify a saturation/load-increase protocol and the latency/error constraints under which throughput is scored. Do not infer maximum capacity from one unsaturated run.

Database evidence should contain measured execution timings, actual plans, reads, query/parameter identities, and result-equivalence results. PostgreSQL estimated plan cost uses planner units; it is not elapsed milliseconds.[6] Schema/data versions and warm/cold cache policies must be explicit.

### Full stack and verification

An end-to-end journey spans a particular browser, candidate frontend and backend artifacts, API/data state, and deployment configuration. A frontend-only preview plus an unrelated backend revision is a different experiment. Record every artifact and the exact route/journey inventory.

Missing, skipped, removed, or deselected required tests cannot count as improved pass rate or faster verification. Protect assertion content and selection rules. Repeated suite runs can reveal flakiness; repetitions of one case are not new independent cases from a broader population.

### Research interpretation

The current retrieval evaluator's paired mean bootstrap is not automatically a valid uncertainty method for repository p95/p99, rate, or maximum metrics. Each installed repository metric needs an explicit estimator, sample unit, missing/failure policy, and any uncertainty method. Live descriptive charts are not evidence that repeated peeking or adaptive selection has been statistically corrected. Use independent final validation and retain all failed attempts and exclusions.

## Repository runner implementation plan

The bounded R1–R6 implementation below is separate from the retrieval protocol, preserving its evaluator capsule, contracts and receipts. Broader provider/application acceptance criteria remain open where indicated; the module slice does not close every recipe's execution requirements.

| Stage | Delivered module boundary | Remaining broader gate |
| --- | --- | --- |
| R1 | Complete Source native-export/snapshot byte and Git verification, finite input/domain bounds | Per-user catalogs, delegated provider authorization and automatic association |
| R2 | Versioned repository contracts, snapshots, patches, profiles, private workload manifests and artifact-derived eligibility | Additional independently defined scorers/profiles |
| R3 | Worker Loader plus separate campaign/trial DOs, immutable assignment, bounded lease/output, cancellation and recovery | Package/shell, browser, load, database and additional-language executors |
| R4 | Actual module compilation, independent assertions, required inventory, exact gzip bytes and fresh repetitions | Whole-application and runtime-specific measurement adapters |
| R5 | Six finite-file methods, complete comparison groups, parallel/island scopes and authorized live/detail evidence | Autonomous code proposers, external collaborators and large artifact offload |
| R6 | Independent held-out baseline/candidate comparison, locked selection, owner/admin review and exact durable Runway intent | Configured receiver and observed actual preview completion |

### R1 — Resolve and attest the experiment inputs

The installed import verifies a complete Source acquisition, exact raw commit and file contents, including membership, modes, blob/tree identities and manifest pins. Native acquisition can be performed separately through an authorized Source connector; byte verification inside Autoresearch is not that authorization. Material and worst-case assignment sizes fail before capacity reservation.

The broader provider rollout must install per-user catalogs, resolve the selected KanBanger association and Runway environment, verify the actor's access, and inspect manifests to select compatible commands. A project label cannot substitute for a Source identity or a provider access grant.

Acceptance: wrong workspace, missing Source pins, changed snapshot bytes, incomplete command configuration, and unavailable provider authorization fail before reserving execution. Repo and project labels cannot stand in for immutable IDs. A reference-only draft remains editable when these checks fail.

### R2 — Add a distinct repository scientific contract

Repository-specific contracts and candidate/evaluator schemas now pin Source baseline, search policy, command argv/cwd, mutation protection, required inventory, scorer definitions, workload, environment and final validation. A candidate carries its complete snapshot, exact parent/patch and admitted search step. Each custom objective and hard gate must bind an installed measurement; free text does not create a scorer. Further profiles must preserve these guarantees.

Acceptance: changing scientific inputs creates a new digest/version; protected evaluator changes cannot be smuggled into a candidate patch; unknown or unmeasured hard goals block execution/eligibility. Existing retrieval contracts and evidence replay unchanged.

### R3 — Build the isolated repository runner adapter

The installed runner uses Worker Loader and the distinct repository assignment protocol. RepositoryTrialDO owns each immutable execution with network-denied candidate isolates and host-owned expected answers. Additional authenticated runner bindings must explicitly identify supported contract versions, languages, measurements, cancellation, allowance and recovery; the retrieval assignment's `userCode:false` policy remains unchanged.

An immutable assignment must identify workspace/campaign/trial, epoch/attempt/deadline, source snapshot, exact parent and candidate artifacts, scientific contract and search-step digests, runner image, workload, resource limits, and allowance. Materialize a clean candidate checkout. Execute explicit argv without an interpolated shell by default; keep credentials out of commands, artifacts, and candidate-visible logs. Provision only the network and service capabilities the evaluated workload needs.

Persist assignment acceptance before work. Resolve status by assignment identity even if the submit acknowledgement is lost. Return immutable command receipts, exit codes, sample/log artifact digests, final result status, and cumulative usage. Cancellation requests halt further actions but do not prove final billing or undo completed work.

Acceptance: duplicate submit, process crash, lost acknowledgement, timeout, cancellation, stale callback, and changed candidate artifacts cannot duplicate admitted work or settle a different assignment. Unsettled charges remain reserved; actual overruns remain visible and stop admission.

### R4 — Install metric adapters and baseline replay

The first installed slice measures actual module compilation, required-case outcomes, entry-module gzip bytes, build/suite elapsed time and flakiness across fresh repetitions. Raw artifacts reproduce scores and eligibility; candidate output cannot self-certify required checks. Browser adapters still need Lighthouse/Playwright/axe artifacts under a fixed environment; API adapters need raw load samples/counters; DB adapters need actual plans and result equivalence, with their own versioned parsers and units.

Run the pinned baseline before candidate search. Verify that the installed scorer can reproduce metrics from its raw artifacts and that required inventory is complete. Failed builds, invalid output, incomplete samples, and missing gates produce explicit ineligible results.

Acceptance: a small hand-checkable fixture agrees with computed metrics; corrupt/tampered artifacts and wrong units are rejected; repeat behavior and measurement noise are recorded; no synthetic fallback occurs when a tool is unavailable.

### R5 — Connect search and live evidence

RepositoryCampaignDO and RepositoryTrialDO supply separate repository admission/execution authority. The installed planner materializes exact candidate trees from finite file alternatives, retains parent/operator identities, and persists complete groups, restart trajectories and eligible beam/island scopes. Protected harness and final-validation fixtures remain outside candidate control. Automatic Source branches and model-generated edits remain extensions needing authorized provider/proposer adapters.

Project compact summaries through WorkspaceDO and the existing authorized streams. Keep large logs, traces, screenshots, request samples, and build artifacts in content-addressed storage with authorization and retention rules. Expose current analysis coverage so a live status update is not mistaken for fully analyzed evidence.

Acceptance: concurrent lanes preserve pinned ancestry and budget; restart/replay does not change cohort membership; incomplete batches do not masquerade as fully compared groups; every candidate, including failures, is inspectable; cross-workspace reads and streams are denied.

### R6 — Validate and hand off through Runway

The installed workflow nominates an exact eligible improvement, locks selection, reevaluates it and the baseline on held-out cases, and requires owner/admin approval of exact candidate/contract/development/final-validation/link digests. It persists one immutable Runway preview intent, including across retries by another actor, and verifies returned identities. Missing receiver configuration remains blocked. Actual preview completion requires the authorized receiver and separate observed deployment evidence.

Acceptance: changed candidate, environment, evidence, or plan revision invalidates the handoff; ambiguous deployment acknowledgement reconciles by existing intent identity; no automatic merge or production rollout follows from a better benchmark number. The result links back to the KanBanger project and exact Source and Runway records.

### Release evidence required for the first repository slice

The initial release gate is one complete authorized repository experiment: baseline checkout, two real candidate changes, independent build/test/measurement artifacts, a rejected regression, an eligible improvement, live state recovery after disconnect/restart, and an exact preview/review handoff. Record actual configured providers, commands, source/evaluator/deployment versions, measured resource usage, and verification limits. A recipe catalog, passing schema tests, or a compatible mock receiver alone does not satisfy that gate.

The delivered local qualification uses actual Source-acquired bytes, module execution and durable recovery, and reaches a blocked exact Runway intent. [REPOSITORY-QUALIFICATION.md](REPOSITORY-QUALIFICATION.md) records that evidence and its limits. The broader gate requiring an actual preview receiver/deployment remains open; [DEPLOYMENT.md](DEPLOYMENT.md) separately records hosted publication.

## Primary references

Checked December 10, 2026. References support tool and measurement behavior; implementation status is established by the source and release verification record.

1. Google, [Web Vitals](https://web.dev/articles/vitals).
2. GoogleChrome, [Lighthouse CI configuration and assertions](https://github.com/GoogleChrome/lighthouse-ci/blob/main/docs/configuration.md).
3. Microsoft Playwright, [Visual comparisons](https://playwright.dev/docs/test-snapshots).
4. Microsoft Playwright, [Accessibility testing](https://playwright.dev/docs/accessibility-testing).
5. Grafana k6, [Thresholds](https://grafana.com/docs/k6/latest/using-k6/thresholds/).
6. PostgreSQL, [Using EXPLAIN](https://www.postgresql.org/docs/current/using-explain.html).
7. SciPy, [Basin hopping](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.basinhopping.html).
8. SciPy, [Differential evolution](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.differential_evolution.html).
