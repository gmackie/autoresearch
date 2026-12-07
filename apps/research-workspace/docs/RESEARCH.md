# Research grounding

Sources accessed December 6, 2026. This note separates verified existing capabilities from recommendations for the proposed Autoresearch console.

## Existing repository

The accessible `gmackie/autoresearch` repository is public and uses `master`. Its [README](https://github.com/gmackie/autoresearch/blob/master/README.md) describes the original single-GPU nanochat training loop: an agent changes `train.py`, trains within a five-minute budget, measures validation bits per byte (`val_bpb`, lower is better), and keeps or discards the change. `prepare.py` supplies fixed data preparation and evaluation; the human edits `program.md`.

The [program instructions](https://github.com/gmackie/autoresearch/blob/master/program.md) record commit, metric, peak memory, outcome, and description in `results.tsv`. Outcomes are keep, discard, or crash. The README explicitly cautions that results from different compute platforms are not directly comparable. These files do not establish a generalized experiment service, web console, Braintrust integration, or production approval pipeline. Those are extensions proposed by this project.

## Braintrust capabilities worth reusing

| Verified capability | Product implication | Official source |
| --- | --- | --- |
| Baseline comparisons align test cases, show score deltas and output differences, and support configurable comparison keys. | Provide case-level regressions and unmatched-case counts, not only averages. | [Compare experiments](https://docs.braintrust.dev/evaluate/compare-experiments) |
| Versioned datasets contain input, optional expected result, metadata, and tags; records can reference traces. | Pin dataset versions and preserve provenance from production evidence. | [Datasets](https://docs.braintrust.dev/annotate/datasets) |
| Evaluators include custom code, prebuilt scorers and LLM judges; scorers return numeric values while classifiers return categories. | Separate objective metrics, deterministic requirements, and descriptive labels. | [Scorers and classifiers](https://docs.braintrust.dev/evaluate/write-scorers) |
| Human review supports inspection and annotation. | Route ambiguity and evaluator disagreement to a review surface. | [Human review](https://docs.braintrust.dev/annotate/human-review) |
| Loop helps investigate failures, propose changes, and create evaluation assets. | Agent assistance is a useful workflow, not a substitute for evidence. | [Evaluation best practices](https://docs.braintrust.dev/evaluate/best-practices) |
| Documented Cloudflare integrations include AI Gateway tracing and Cloudflare Agents export over OpenTelemetry. | An optional evidence adapter fits the proposed Cloudflare control plane. | [Cloudflare integration](https://docs.braintrust.dev/integrations/sdk-integrations/cloudflare) |

This supports integrating Braintrust before rebuilding its entire experiment and annotation stack. It does not prove account access, an active connection, feature availability under a particular plan, or correctness of our future adapter. The prototype uses illustrative records without contacting Braintrust.

## Recommendations for credible hill climbing

**Separate search feedback from final evaluation.** DSPy's [GEPA guide](https://dspy.ai/current/getting-started/gepa-optimization/) distinguishes training examples used for reflective changes, validation examples used to select candidates, and a final test set that influences neither. It warns that omitting a separate validation set reuses training examples and permits overfitting. Represent development, selection, and final holdout roles explicitly. A result used to guide another search step is no longer untouched final evidence. Repeated adaptive reuse can undermine ordinary holdout interpretation; see [Google Research on adaptive analysis](https://research.google/blog/the-reusable-holdout-preserving-validity-in-adaptive-data-analysis/).

**Freeze the measurement contract.** Proposed campaigns pin their harness, dataset, scorer, and acceptance thresholds before search. Optimizers cannot silently edit the judge or delete hard cases. Improving the evaluator is a separate campaign that requires calibration against known examples and human judgments before adoption.

**Treat uncertain gains as uncertain.** Braintrust's [best practices](https://docs.braintrust.dev/evaluate/best-practices) recommend representative cases, scorer validation, repeated trials or more examples, and segment-level inspection. Report sample and trial counts with uncertainty appropriate to the metric; do not invent confidence intervals from demo values. Avoid selecting a winner from one noisy execution. Compare equivalent environments and account for changed model versions or hardware.

**Make constraints explicit.** Proposed campaign budgets include candidate generation, reflection, inference, judging, tool work, compute, and retries. Reserve spend before parallel dispatch. Stop on the first exhausted hard limit; also support maximum attempts, elapsed time, and lack of improvement. Show quality/cost/latency tradeoffs separately and keep mandatory failures visible even when average quality rises.

**Separate search decisions from release authority.** Keep/discard answers whether to continue from a candidate. Promotion requires an exact evidence envelope, required Verify checks, and an authorized open-approval outcome before Flightdeck deployment. No higher score should silently expand the optimizer's authority.
