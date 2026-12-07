# Research plan: goals, constraints, statistics, and swarms

Sources checked December 6, 2026. Algorithm descriptions below are grounded in primary research or official documentation. Product mappings and defaults are design proposals; they do not establish that this prototype implements the cited algorithms or reproduces their reported results.

## What should be optimizable?

A reusable catalog should cover quality, efficiency, reliability, software performance, and collaboration. Each entry contains a metric definition, unit, aggregation, optimization direction, baseline, measurement method, suggested hard constraints, and meaningful effect threshold. Templates accelerate setup; custom entries use exactly the same schema.

| Goal family | Example primary measures | Constraints worth offering |
| --- | --- | --- |
| Task quality | Completion rate, rubric score, grounded answer quality | Critical failures = 0; permitted tool scope; cost/latency ceilings |
| Retrieval/context | Input tokens, retrieval precision/recall, redundant calls | Quality floor; citation coverage; decision retention |
| Cost | Cost per completed task, judge cost, compute spend | Non-inferiority margin for quality; critical tests; latency |
| Latency/throughput | Median/p95/p99 latency, tasks per second | Error rate; memory/CPU; result correctness |
| Reliability | Failure/timeout rate, recovery success, variance across repetitions | Correctness; cancellation compliance; maximum retries |
| Code/verification | Runtime, memory, test-selection time, defect detection | Semantic equivalence; mandatory contracts; no missed critical defect |
| Agent collaboration | End-to-end completion, redundant work, coordination cost | Shared decision retention; role/tool boundaries; review obligations |
| Scorer quality | Agreement with adjudicated labels, calibration, false-negative rate | Frozen calibration set; independent adjudication; subgroup checks |

Avoid a mysterious composite “agent score.” Show the primary objective with its unit, plus hard gates and separately visible tradeoffs. A Pareto mode can retain candidates that improve different objectives. A lexicographic policy can prioritize correctness before cost. If a weighted scalar objective is allowed, show normalization and weights explicitly; changes create a new objective version.

Free text such as “be more elegant” remains a qualitative instruction until operationalized. A custom goal should identify its evaluator and result type. A custom hard constraint must state how it is checked or remain visibly unbound. The system must not equate an agent's claim of compliance with an independent evaluation result.

## Search strategies and the evidence behind them

### Reflective candidate optimization

GEPA evaluates trajectories, reflects on failures in natural language, proposes prompt changes, and combines useful lessons from a Pareto set of attempts. It is directly relevant to optimizing prompts, tool policies, retrieval behavior, and agent configurations. Its paper's results belong to its evaluated tasks; they are not a promised improvement or speedup for this application.[1]

Proposed product mapping: retain the diagnostic trajectory and hypothesis beside each candidate; show lineage and objective tradeoffs; make a GEPA adapter selectable. Avoid relabeling an arbitrary “generate another prompt” loop as GEPA without using and testing its actual implementation.

### Asynchronous island search

FunSearch couples language-model-generated programs with a systematic evaluator, restricts mutation to a chosen program surface, and uses island-based evolution to preserve diversity. Its asynchronous, parallel search is a strong reference for a swarm of candidate generators with independent evaluation.[2]

Proposed mapping: separate lanes with distinct parents and search policies; explicit candidate migration; fixed harness; deduplication; recorded failures; independent evaluator. Do not let all lanes continually clone one current winner, because apparent parallelism then supplies little search diversity.

### Population training and quality diversity

Population Based Training asynchronously combines training and hyperparameter exploration, allowing workers to exploit better-performing checkpoints and explore modified settings. It is appropriate for an actual trainable population with checkpoint semantics, rather than every multi-agent conversation.[3]

MAP-Elites preserves diverse high-performing solutions across user-chosen behavioral dimensions. It motivates a research archive organized by traits, such as low cost versus low latency or different solution strategies, instead of storing only one winner.[4] Pareto selection and MAP-Elites are different mechanisms; the UI should name the configured one and explain its selection rule.

### Start simple and benchmark the optimizer

Provide replay/baseline, random search, sequential hill climbing, reflective search, and island swarm as explicit strategies. Compare them using the same wall-clock/spend envelope, evaluation contract, and several independent campaign seeds where feasible. Measure best eligible objective over time and over total cost, success probability of reaching a threshold, failed-trial cost, duplicate proposals, and diversity. Report actual workload results rather than infer a speedup from worker count.

## A statistics contract for every campaign

The primary analysis must state the unit of observation, estimator, comparison, sample requirements, handling of missing results, uncertainty method, and stopping rules. Store those choices before the search where feasible. Distinguish:

- **Cases:** independent examples or clusters from the target population.
- **Repetitions:** repeated stochastic executions of a case/candidate.
- **Candidates:** hypotheses selected during search.
- **Agents:** collaborators or search workers, not statistical samples.

Matched baseline/candidate cases permit paired differences. If cases are grouped by user, repository, source document, or scenario family, preserve that clustering in resampling and inference. Repeating one case many times estimates execution variability; it does not establish broad generalization. Show missing/unmatched cases and failure rates beside scores, and state whether a failure is scored, censored, or excluded.

### Dashboard measures

| View | Required context |
| --- | --- |
| Objective over time/iteration/cost | All trials, eligible incumbent, blocked candidates, split, unit, contract boundary |
| Candidate comparison | Paired effect, baseline, case and repeat counts, missingness, critical regressions |
| Uncertainty | Method, assumptions, confidence level, sample unit, whether result is exploratory or confirmatory |
| Distributions | Histograms/ECDFs, median and tails, variation across repeats, affected case slices |
| Tradeoffs | Cost/latency/quality scatter and eligible Pareto frontier, not one unexplained scalar |
| Swarm activity | Queued/running/scoring agents and trials, reservations, completions, lane diversity, useful gain per spend |
| Research record | Hypothesis, evidence, cited motivation, disconfirming examples, decision, follow-up |

A progress animation is not a result. An unfinished trial should show partial observation counts and its analysis state; do not silently present its current mean as equivalent to a completed candidate's result. Cached analysis artifacts identify the observation cursor they cover, allowing the UI to display lag between the live stream and the latest computed interval.

### Fixed samples, continuous monitoring, and selection

Ordinary fixed-sample confidence intervals do not automatically justify stopping the moment a live chart looks favorable. Confidence sequences provide time-uniform coverage under their specified assumptions and are a suitable research direction for continuously monitored evidence.[5] Implement a named, reviewed method; a changing band around a mean is not itself an anytime-valid procedure. A confidence sequence for one comparison also does not, on its own, correct selection across an adaptive population of candidates.

For the first production version, use transparent descriptive dashboards during search, prespecified comparison policies, and a separate final evaluation. Offer sequential inference only once the method, assumptions, multiplicity policy, and implementation have been validated. A practical starting analysis can include paired case differences with a documented cluster-aware bootstrap, clearly labeled exploratory during adaptive search. Sample requirements should reflect the meaningful effect and observed variance; a universal “30 runs proves it” threshold is inappropriate.

Do not confuse a score on a finite benchmark with a guarantee about the deployment population. Report what the dataset represents, known coverage gaps, temporal/model/environment drift, and subgroup or task-family regressions. Aggregate success can conceal a required case failure.

## Holdout isolation and evaluator integrity

Use distinct development/reflection, selection/validation, and final holdout roles. Agents may learn from development traces. Selection evidence guides candidate choice. The final holdout is unavailable to the optimizer and is evaluated only under a recorded access policy. Once its feedback informs another candidate, it is no longer untouched final evidence.

Research on adaptive data analysis shows why repeatedly consulting the same holdout can create selection bias and unreliable benchmarks. Specialized reusable-holdout methods exist, but merely hiding individual examples while publishing repeated exact scores does not implement one.[6] Track access history and refresh or partition the holdout according to a stated policy.

The harness, scorers, and split membership are outside the candidate mutation surface. Evaluator improvement is a separate campaign, calibrated against adjudicated examples. Model-judge outputs should expose versioned rubric, configuration, disagreements, and human-review triggers. A validly hashed evidence artifact can still contain a flawed or biased measurement.

## Stop conditions and resource allocation

Maximum iterations is optional. Other independent policies can stop or pause on target reached, spend ceiling, deadline, plateau, failure rate, missing evidence, or human instruction. Express plateau tolerance in the primary metric's unit and distinguish “no observed improvement” from statistical evidence that no useful improvement exists.

Parallelism requires reservation before dispatch. Keep each lane's reserved/actual usage, pending trials, and outstanding provider bills visible. Reallocating resources to a promising lane must preserve the global policy. A target discovered by one lane closes new admission; in-flight work is drained or canceled according to the chosen rule and remains in the record.

For multiple objectives, expose the target policy: satisfy all thresholds, improve one without violating others, or expand the eligible frontier. Do not treat a single primary-objective gain as success when a hard restraint fails.

## Cloudflare implementation implications

The campaign/trial DO design keeps state transitions and reservations close to their authoritative state, while expensive evaluations run in isolated workers/containers or external compute. The official platform limits describe resource ceilings, not experiment throughput. Keep raw evidence outside the coordinating object's hot database and load-test representative traffic.[7]

An Agents SDK state synchronization layer can support realtime UI state, and hibernating WebSockets avoid keeping idle dashboard objects active. Event sequence/replay, authorization, analysis freshness, and typed commands remain application responsibilities; the transport does not supply scientific validity.[8]

Braintrust remains an optional adapter for experiments, datasets, scorers, traces, and annotations. Autoresearch retains the campaign contract, budget, scheduler, swarm policy, lineage, and promotion evidence. A provider integration should not change what counts as a comparable run.

## Implementation order and acceptance criteria

1. **Goal contract and presets:** custom/maximize/minimize/threshold modes; optional iteration cap; separate hard and soft constraints; versioned scorer binding. Verify that uncapped count never becomes zero or a hidden finite default.
2. **Durable execution protocol:** CampaignDO/TrialDO storage, outboxes, leases, fencing, reservations, and terminal reconciliation. Demonstrate crash/retry/cancel recovery with no duplicated admission or accepted stale callback.
3. **Live evidence:** authenticated hibernating subscriptions, snapshot/replay, exact case observations, lag indicators, and analysis artifacts. Demonstrate reconnection without lost or double-counted results.
4. **Swarm execution:** independently controllable search lanes and per-trial agents, bounded concurrency, duplicate detection, isolated mutation surfaces, and explicit migrations. Verify budget conservation under simultaneous admissions.
5. **Research and inference:** independent baselines, repeated evaluation, descriptive comparisons, validated uncertainty, sealed final evaluation, and exported reproducible evidence. Benchmark optimization strategies before claiming the swarm improves search efficiency.

### Primary sources

1. Agrawal et al., [GEPA: Reflective Prompt Evolution Can Outperform Reinforcement Learning](https://proceedings.iclr.cc/paper_files/paper/2026/hash/0e9e708b6f48e14fd0ac29e167413f76-Abstract-Conference.html), ICLR 2026; [implementation](https://github.com/gepa-ai/gepa).
2. Romera-Paredes et al., [Mathematical discoveries from program search with large language models](https://www.nature.com/articles/s41586-023-06924-6), Nature, 2023.
3. Jaderberg et al., [Population Based Training of Neural Networks](https://arxiv.org/abs/1711.09846), 2017.
4. Mouret and Clune, [Illuminating search spaces by mapping elites](https://arxiv.org/abs/1504.04909), 2015.
5. Howard et al., [Time-uniform, nonparametric, nonasymptotic confidence sequences](https://projecteuclid.org/journals/annals-of-statistics/volume-49/issue-2/Time-uniform-nonparametric-nonasymptotic-confidence-sequences/10.1214/20-AOS1991.pdf), Annals of Statistics, 2021.
6. Hardt, [The reusable holdout: Preserving validity in adaptive data analysis](https://research.google/blog/the-reusable-holdout-preserving-validity-in-adaptive-data-analysis/), Google Research, 2015, describing the authors' Science research.
7. [Cloudflare Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/).
8. [Cloudflare Agents State](https://developers.cloudflare.com/agents/agent-class/state/), [WebSockets capability](https://developers.cloudflare.com/agents/runtime/capabilities/websockets/), and [Durable Objects WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/).
