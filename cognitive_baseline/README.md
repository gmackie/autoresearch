# Synthetic cognitive baseline

Run from the repository root with Python 3.10 or later. The Python standard library is sufficient.

```sh
python3 -m unittest discover -s cognitive_baseline -v
python3 -m cognitive_baseline --output-dir results/cognitive-v1
```

Use a fresh output directory for each run. The CLI verifies the committed dataset manifest before fitting and writes the report last. It writes five canonical UTF-8 JSON files with sorted keys and a final newline. Compare directories with `diff -r` to check byte reproducibility.

| Artifact | Contract |
| --- | --- |
| `manifest.json` | Dataset identity, generator and label provenance, eligibility, seed, dataset SHA-256 and per-split counts, membership and content hashes. |
| `dataset.json` | One routing root and one independently generated merge case per template/variant ID. Each row carries `id`, `group`, `split` and a separate `features` object. Routing rows also have per-strategy `outcomes`. Merge rows carry the fixed-coordinate edits under `fixture` and a `label`. Edit coordinates serialize as JSON string keys. |
| `model.json` | Training-only per-strategy acceptance fraction, mean and nearest-rank P90 of observed spend, and merge-risk fractions. Feature buckets with fewer than 12 training samples fall back to the applicable overall estimate. |
| `observations.json` | Held-out decisions with paired outcomes, per-admitted-strategy token predictions, and per-case merge predictions and labels. |
| `report.json` | Held-out aggregates, hashes of the other four JSON files and source-code hashes for the generator, evaluator and CLI. |

## Design

The fixed seed assigns 36 templates to 24 train and 12 holdout groups, with 24 roots and 24 merge cases per group. Routing strategies share simulated writer jitter and verification draws. Template difficulty and edit overlap tendencies are hidden. Merge fixtures are deduplicated across both splits, including swapped left and right edits. Strategy, split, task and family identifiers have distinct roles. The model keys use scope, context and budget for routing/token prediction, and coarse shared scope and base quota for merge risk. No fit uses outcome-derived features or holdout labels.

Solo and optional consultation each allow one writer. The consultation arm models one bounded, read-only side task and requires independent work and low coupling. Every initial attempt and retry reserves the maximum simulated tokens from its root before admission. Actual writer and consultation tokens settle to that root. A budget-blocked initial attempt has a null outcome. An admitted outcome records attempts, writer and consultation tokens, and `accepted`, `rejected` or `budget_exhausted`. Acceptance comes from the synthetic verification draw. Spent tokens remain observed for all admitted attempts. Completion cost beyond a budget stop is unknown.

The delegation comparison uses always-solo, a fixed rule that consults on sufficiently scoped tasks with at least 950 budgeted tokens when admissible, and a fitted route that minimizes estimated tokens per acceptance among admissible arms. Each policy reports accepted roots divided by all roots and total tokens spent divided by accepted roots. A zero-acceptance ratio is null. The quality gate flags any observed shortfall in accepted roots against solo. Paired percentile intervals resample whole holdout templates and recompute the cost ratio. The intervals are exploratory.

Merge risk is binary for prediction. The separate textual and semantic labels remain available for missed-conflict counts. The labeler checks divergent replacements at one synthetic coordinate, followed by a cross-field quota check for textually compatible edits. A single side respects the quota by construction. This models a small subset of integration problems. Token scoring predicts observed spend per admitted arm. It compares a train-only per-strategy constant with bucketed estimates and measures MAE, P90 coverage and quantile loss.

## Frozen holdout results

| Measure | Baseline | Fitted |
| --- | ---: | ---: |
| Routing accepted roots out of 288 | 145 solo | 147 |
| Routing tokens per accepted root | 779.4 solo | 771.7 |
| Merge Brier score | 0.196 constant | 0.163 |
| Token MAE | 160.4 constant | 150.6 |
| Token P90 coverage | 88.6% constant | 90.2% |

The fixed routing rule accepted 147 roots at 785.9 tokens per acceptance. Fitted routing's exploratory 95% interval for the paired cost difference versus solo was −31.5 to +10.0 tokens per acceptance. The fitted merge policy missed 44 of 77 conflicts at the fixed 0.5 threshold, including 11 of 19 semantic conflicts.

These scores describe publicly reproducible synthetic fixtures. Tokens stand in for task cost, provider calls and charges are zero, and infrastructure is unpriced. The simulator measures no real quality, latency or tokenization. A next experiment can freeze independently authored cases, check textual merge labels against Git and semantic labels against project tests, then compare the same routing arms under a shared budget and an independent acceptance test.
