# Scientific contracts and measured retrieval evidence

Updated December 10, 2026. This document describes executable source in `src/scientific-contract.js` and `backend/scientific.js`. The built-in retrieval evaluator runs real deterministic retrieval over an owned example corpus. It does not call a language model, fabricate provider costs, or establish quality on a production population.

## Implemented boundary

The shared module contains public scorer definitions, contract validation, content addressing, bounded candidate configuration, the four-goal preset, and a deterministic neighborhood proposer. The server module contains the owned corpus, query splits, relevance labels, evaluator, baseline factory, and analysis. The browser must never import the server module. A scientific contract projects dataset identity, split digests and counts; it contains no held-out query text, relevance labels, or case IDs.

The built-in dataset consists of 20 authored support documents, 12 development queries, 8 selection queries, and 8 holdout queries. Two documents belong to different example tenants. The fixed evaluator checks authorization before ranking, so a configuration cannot choose to retrieve the other tenant's private document. These example tenants test the ranker's boundary; they do not implement application workspace membership.

The candidate is a data-only lexical-retrieval configuration. No uploaded JavaScript, expression, command, or filesystem path is evaluated. Model-backed proposers and external execution adapters can propose this schema, but they receive no authority to alter its evaluator or labels.

## Ready-to-run setup

`createBenchmarkCampaignInput(options)` returns a goal contract compatible with the existing campaign editor and engine. Its runner is `{kind: "benchmark", id: "owned-retrieval-v1"}`. It defines four ordered goals:

| Rank | Metric | Direction | Executable definition |
| --- | --- | --- | --- |
| Primary | `task_quality` | Maximize | Macro-average recall: `100 × retrieved relevant documents / authorized relevant documents` for each query. |
| Secondary | `retrieval_precision` | Maximize | Macro-average precision: `100 × retrieved relevant documents / retrieved documents`, with zero for an empty result. |
| Tertiary | `context_terms` | Minimize | Mean count of Unicode alphanumeric terms in the returned document titles and bodies. These are terms, not model-token counts. |
| Quaternary | `comparison_count` | Minimize | Mean number of query-term/document-field membership comparisons actually performed by the ranker. This excludes sorting, policy checks and infrastructure overhead. |

`retrieval_mrr` is also available as an installed scorer. It measures reciprocal rank of the first relevant result, scaled to points. A custom metric name can bind to an installed numeric scorer through `measurement.scorerId`; a free-text metric name alone cannot execute a scorer. The factory rejects an unbound objective, an incompatible unit, or an unbound hard guardrail. Paid cost, model input tokens and p95 latency are not measured by this harness and cannot be silently substituted for one of these metrics.

`createBenchmarkCampaignDefinition(raw, options)` constructs the scientific contract, hashes its baseline artifact, executes that baseline against the development split, and returns `baselineMetrics`, `baselineArtifact`, `scientificContract`, `scientificContractDigest`, case counts and runner identity. The coordinator should prepare this outside a storage transaction, then atomically persist the returned identity with campaign creation. It must preserve these fields after any legacy goal normalization.

## Immutable scientific identity

Scientific artifacts use a `sha256:` digest of canonical JSON. Canonicalization sorts object keys, preserves array order, rejects non-finite numbers and unsupported object/prototype values, and normalizes negative zero. Digests are computed over the artifact body excluding its own digest. A digest detects changes to content; it is not proof that a caller is authorized or that a measurement is scientifically valid.

A contract pins all of the following:

- Ordered objective definitions, directions, units, targets, scorer IDs/digests, aggregation, observation unit, measurement split and missing-data policy.
- Guardrails, thresholds, operators, severity and executable measurement binding.
- Selection strategy and exact numeric tie semantics. No tolerance or rounded display value silently changes selection.
- Dataset identity and version, complete dataset content digest, per-split digests/counts and document count.
- Baseline candidate artifact, bounded mutation keys and candidate schema.
- Evaluator implementation digest, fixed vocabulary, scorer-registry digest and numeric policy.

Names, descriptions, budgets, concurrency and iteration caps are execution/product metadata rather than inputs to the scientific digest. Changing an objective order, dataset content or baseline produces a different digest. A new version can name `parentDigest` to retain ancestry. Existing evidence remains pinned to its original contract.

The implementation digest includes the actual ranking/scoring functions, numeric helpers, configuration validation, operators, stop-word list and synonym map. An evaluator checks this against the stored contract before running. An implementation or build transformation that changes the pinned function representation requires a new contract version; it must not silently reevaluate an old contract under changed code. A future release registry can retain older evaluator bundles to make historical reruns available across upgrades.

## Candidate artifacts and search

Candidate artifacts have schema `autoresearch.retrieval-candidate.v1`, benchmark identity, configuration, parent digest, trial identity, hypothesis and digest. The initial configuration is pinned as the baseline. Candidate identity includes ancestry and trial identity; equivalent configurations can therefore have different candidate digests. Search-level duplicate suppression should hash `configuration` separately.

The six permitted configuration fields are:

| Field | Accepted values | Meaning |
| --- | --- | --- |
| `topK` | Integers 1–5 | Maximum documents returned. |
| `titleWeight` | Finite numbers 0–4 | Additional score for matching query terms in titles. |
| `removeStopWords` | Boolean | Remove the fixed stop-word list from query terms. |
| `expandSynonyms` | Boolean | Expand query terms with the pinned vocabulary. |
| `minScore` | Finite numbers 0–4 | Require a score strictly above this value. |
| `lengthPenalty` | Finite numbers 0–1 | Divide relevance score by a bounded document-length factor. |

`proposeBenchmarkCandidate({seq, parent, lane, seed, trialId})` changes one configuration field using a deterministic neighborhood schedule. Different lanes vary the schedule. It receives only the parent artifact and search metadata, never an evaluation dataset or sealed split. It creates a real configuration proposal; it is not an LLM agent and does not promise a global optimum.

## Evaluation, guardrails and evidence

`evaluateBenchmarkCandidate({contract, candidate, split, ...})` first verifies candidate, contract, baseline, scorer, dataset and implementation identities. It then executes the fixed ranker on each permitted query and computes measurements from the retrieved document IDs. Results include:

| Field | Meaning |
| --- | --- |
| `metrics`, `baselineMetrics` | Recorded aggregate measurements for the selected split; custom installed-scorer aliases are included. |
| `observations`, `baselineObservations` | Finite, per-case numeric observations with split, repeat, contract/candidate/scorer/dataset/environment digests. |
| `caseScores`, `caseScoreMetric`, `caseScoreScale` | Matched baseline/candidate pairs for the primary objective, plus retrieved document identities. Scale is 1. |
| `gates`, `constraintResults` | Per-guardrail observed value, threshold, severity, pass/fail/unmeasured state and explanation. |
| `eligible`, `critical`, `regressions` | Hard-gate eligibility and retrieval regression counts. |
| `analysis` | Reproducible paired exploratory analysis for the primary metric. |
| `artifacts` | Digest, type and byte size of reconstructible observation/analysis artifacts. Full observation arrays appear once in the result. |
| `reproducibility` | Candidate, baseline, implementation and observation digests, deterministic status and actual repetition count. |
| `usage` | Zero model/provider calls, zero provider billing, and explicitly unpriced infrastructure usage. |

Required retrieval cases are designated in the dataset. A critical regression means a required query that the pinned baseline answered with full recall loses recall under the candidate. This does not claim that every critical query is solved by the baseline. The access-boundary gate checks every retrieved document against the independent tenant/public predicate. The harness gate is true only after all pinned identities verify.

Unknown hard guardrails are rejected when a contract is created. An unmeasured hard result cannot become eligible. Optional soft measurements may remain unmeasured, with that state retained visibly. These guarantees apply to the installed retrieval harness; external scorers must supply their own independently verified measurements.

The evaluator does not invent latency, token counts, or cloud billing. `usage.infrastructureUsd` remains `null` and billing state is `infrastructure-unpriced`. The runner/coordinator must handle actual infrastructure accounting, authorization and unsettled usage separately.

## Independent selection and holdout

The default evaluation split is development. Selection requires `authorizeSelection: true`; holdout requires `authorizeHoldout: true`. Those switches are server-internal capabilities: a public route must authorize the operation and choose the flag itself, never forward a caller's flag unchecked.

Development output contains no selection/holdout case inputs. Selection and holdout results retain distinct split identity and never overwrite development observations. The coordinator must record which candidate digest was nominated before opening holdout and count/limit repeated access. This module supplies the independent evaluator boundary; it does not by itself implement a durable nomination policy or prevent a privileged server operator from accessing its own source.

The example corpus and evaluator are open source. “Sealed” therefore means excluded from the runtime optimizer interface, not secret against a source-code reader. The held-out split can demonstrate system behavior, but its publicly available labels cannot support a claim of blind evaluation. Production confirmation should use separate datasets and an evaluator principal that cannot disclose inputs to search.

## Importing datasets and observations

`parseScientificImport(value, "dataset" | "observations")` accepts a JSON object/array or JSON text and validates it before it can be used. `importBenchmarkDataset` adds the content-addressed manifest. The limits are 256 KiB encoded JSON, 100 documents, 200 cases across splits, and 2,000 imported observations. Larger research datasets need a paginated artifact-backed importer; they are not truncated silently.

Dataset imports require explicit document access labels and disjoint case identities. Relevance labels must refer to documents the case is permitted to read. Duplicate query identities are rejected. Related clusters may not cross splits. Dataset manifests project digests and counts; raw imported cases should remain in an evaluator-owned store. A custom dataset must be supplied again to evaluation through that store and must match its pinned digest exactly.

Observation imports require a case ID, split, metric, repeat index, candidate digest, contract digest and scorer digest. Values are finite measurements or explicit `missing` values with a reason. Duplicate scientific identities are rejected rather than counted twice. Imported data is not automatically trusted as an execution receipt; an authorized runner/evaluator still has to establish its provenance.

## Statistical interpretation

`analyzeObservations` requires the same contract and scorer on both sides and one candidate identity per side. It pairs by case identity, with matching repeat indices. Repeats are averaged within each case; they do not inflate the number of independent samples. If related cases carry a cluster ID, cases are averaged within that cluster and the cluster is resampled. Different case/repeat membership or an explicit missing value excludes the pair/cluster with the omission recorded.

The analysis computes a paired percentile bootstrap with a deterministic seed, 2,000 resamples by default, and 95% interval endpoints. Fewer than two independent pairs produces no interval. It records the method, seed, resampling unit, sample count, missing identities, direction, mean difference, and improved/regressed counts. The paired results reproduce from their pinned observations.

These are exploratory intervals. They are not adjusted for adaptive search, repeated peeking, multiple objectives, or repeated holdout use. A small, authored benchmark does not establish external validity or a production reliability target. Deterministic reruns confirm reproducibility; they do not create additional independent evidence.

## Verification

Run from the workspace package root:

```sh
node scripts/check-scientific-contract.mjs
```

The suite exercises 18 behavior scenarios: hand-computed retrieval and access filtering; immutable identity and reruns; scientific forks versus operational changes; four-goal definitions; custom scorer binding and unit validation; unknown hard measurements; tampered candidate/contract/dataset/scorer/harness; critical regressions; selection/holdout authorization; bounded proposals; import limits and split leakage; missing observations; cluster pairing; and repeated measurements without inflated sample counts.

The coordinator and runner integration tests separately verify persistence, admission, cancellation, usage reconciliation, authorization and event propagation. Passing this pure evaluator suite alone is not a production deployment gate.

## References

The implementation uses its own fixed bootstrap routine and retains explicit limitations. The research rationale is covered by the existing [research plan](IMPLEMENTATION-PLAN.md#7-research-validity-statistics-and-artifacts) and these primary references:

- [SciPy bootstrap documentation](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.bootstrap.html): paired resampling and interval interpretation.
- [Dwork et al., Generalization in Adaptive Data Analysis and Holdout Reuse](https://arxiv.org/abs/1506.02629): adaptive analysis and reusable-holdout risks.
- [Howard et al., Time-uniform, nonparametric, nonasymptotic confidence sequences](https://arxiv.org/abs/1810.08240): sequential methods; these are not implemented by the fixed exploratory interval.
