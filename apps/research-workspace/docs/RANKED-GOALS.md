# Ranked research goals

Autoresearch supports an explicit ordered objective vector: **Primary**, **Secondary**, **Tertiary**, and **Quaternary**. Existing contracts with more objectives remain supported, using Priority 5 through Priority 16. Every objective has its own metric key, maximize/minimize direction, optional target and distinct rank. Presets and custom goals use the same representation.

## How selection works

The editor selects **Ordered priorities** when a second goal is added to a default single-goal contract. An explicitly chosen comparison mode is preserved. Under ordered priorities, a completed candidate must pass its hard constraints and provide measurements for every selection objective. The engine compares its primary metric to the current incumbent. If they tie exactly, it compares secondary, then tertiary, then quaternary, continuing through any remaining goals. The first unequal value decides. A lower-priority improvement cannot compensate for an earlier regression, and an identical vector does not replace the incumbent.

This is strict lexicographic comparison. Metric targets are optional desired outcomes; they are not weights or permission to sacrifice a higher-ranked result. Target-based stopping continues to refer explicitly to the primary target. There are no implicit tolerance bands, weighted sums or rounded-value ties. The comparison uses stored numeric measurements; UI formatting does not change selection. The statistics comparison includes exact values to make small differences inspectable.

For example, compare this candidate to the same incumbent:

| Rank | Goal | Direction | Incumbent | Candidate |
| --- | --- | --- | ---: | ---: |
| Primary | Task quality | Maximize | 87.6 | 87.6 |
| Secondary | Trial cost, USD | Minimize | 0.50 | 0.50 |
| Tertiary | p95 latency, ms | Minimize | 3500 | 3500 |
| Quaternary | Input tokens | Minimize | 14000 | 12500 |

The candidate wins on the quaternary goal after the first three tie. If its task quality were 87.5 instead, the primary regression would discard it despite its token saving. Improving tertiary latency can win even when quaternary token usage is worse, because tertiary has higher priority.

**Primary only** remains available for experiments that measure other metrics without using them in selection. **Pareto frontier** remains available for experiments that retain non-dominated tradeoffs across all configured objectives. Statistics labels two-axis plots as projections when the contract has additional dimensions; the displayed two-metric frontier is not presented as the full contract frontier.

## Contract and history

Objectives persist in the campaign contract with a one-based `rank` and a matching `priority` key (`primary`, `secondary`, `tertiary`, `quaternary`, then `priority-5`, etc.). The editor's priority selector moves a row and renumbers all objectives, so two goals cannot occupy the same rank. Custom metrics behave exactly like preset metrics.

Legacy contracts that marked every additional goal as secondary retain their listed order. Normalization assigns distinct ranks. Canonicalization alone does not fork an experiment; changing the actual ordering, goal definitions or selection strategy is a scientific contract change. After evidence exists, the UI creates a new campaign contract version and preserves the earlier evidence. The runtime rejects attempts to rewrite the scientific contract in place.

The same shared engine runs in browser simulation and the Cloudflare runtime. Selection, incumbent updates, parent choice and plateau accounting follow the configured ordering. The live dashboard and campaign workspace show the complete incumbent objective vector. The trial inspector, candidate evidence, event stream and statistics explain the deciding goal.

Each newly settled trial records `selectionDecision`, including strategy, outcome, reference candidate ID, decisive rank/metric, candidate/reference values, a reason and per-goal comparisons. The evidence JSON includes this as `selection_decision`; CSV includes the ranked objective values and decision fields. Earlier trials without a recorded decision are not assigned a fabricated historical decision; statistics explicitly identifies a current comparison when one is calculated.

## Scope and limits

The production CampaignDO and TrialDO coordination is real. Candidate proposals and measurements remain synthetic. Ranked goals specify which observed candidate the search prefers; a hill climb does not prove global optimality. Swarm lanes share the pinned selection contract while exploring candidate variants.

Strict ordering is deliberate in this release. Experiments that need statistically justified equivalence bands, bounded higher-priority degradation or multi-pass target attainment require explicit additional contract semantics. Those must not be silently inferred from rounded scores or metric targets.

## Reference

The hierarchy follows the standard distinction between lexicographic and Pareto/multiobjective optimization. Gurobi's primary documentation describes decreasing-priority optimization and separately configured degradation tolerances: https://docs.gurobi.com/projects/optimizer/en/current/features/multiobjective.html. Autoresearch's implementation is a candidate-search comparison rule, not an invocation of that solver or its proof guarantees.
