# Cognitive model training and token efficiency research

Status: proposal, not measured results. This extends the fork's single-GPU training research into a heterogeneous, budget-aware research portfolio. Keep existing train.py, prepare.py and program.md behavior intact until implementation is separately reviewed.

## Objective
Minimize total cost per independently accepted task, subject to correctness, latency, privacy and budget constraints. Reduce frontier token consumption without degrading outcomes. Train on GPUs where useful, execute on the cheapest qualified substrate. Prefer deterministic algorithms and classical ML before SLMs.

## Priority portfolio
| Suite | Target | Initial data hypothesis | Baseline / candidate |
|---|---|---|---|
| DelegationBench | Predict cost, quality and latency of agent strategies | 2–10k task runs; hundreds of controlled comparisons | Rules, quantile regression, boosted trees |
| MergeBench | Predict textual and semantic integration complexity | 10–100k synthetic pairs; 1k historical events if available | Git, dependency overlap, trees |
| TokenBench | Predict token expenditure and tail risk | 20k task records | Quantile regression, censored-outcome models |
| ProgressBench | Detect stalls and repeated failures | 10–50k windows grouped by session | Rules, logistic regression, temporal MLP |
| ContextBench | Rank relevant artifacts | 5k pairs for head, 50k contrastive, 250k distillation | BM25/graph, pretrained encoder |
| ToolBench | Rank relevant tools | 10–50k pairs | Lexical baseline, shared encoder head |
| ReconcileBench | Resolve bounded semantic conflicts | 20k validated examples | Git/rerere, structured merge, SLM |
| CompressBench | Preserve evidence in compact context | 50k examples | Extractive baseline, SLM |
| IRBench | Typed generation, repair, translation | 100k synthetic/verified examples | Parser, constrained decoder |
| FleetBench | CPU/GPU crossover and training economics | Repeated hardware profiles | Measured latency, energy and cost |

Counts are hypotheses, not collection status or minimum requirements. Use learning curves and independent holdouts.

## Prevent runaway costs before training
Conserve root budgets across descendants, reserve maximum usage before dispatch, cap context and tool outputs, use pagination and references, avoid recursive delegation by default, use one writer per tightly coupled scope, integrate shared interfaces first, reserve explicit write scopes, deduplicate work, prefer events over polling, and stop repeated failures without new evidence. Proposed thresholds: two semantic rebase attempts, reassess after five stalled turns, review integration expenditure above 25% of task budget. Tune these against real traces; never bypass mandatory verification.

Use bounded reconciliation packets: base revision, change intent, upstream diff, conflicting symbols, relevant invariants, prior attempts, targeted tests and artifact references. Reuse prior conflict resolutions only after validating compatibility. Prefer fast-forward, three-way merge, structured merge and recorded resolutions before local or frontier inference.

## Evidence contract
Capture observable events with root task ID, parent event ID, agent/model/config version, timestamps, input/output artifact references, repository base and changesets, anticipated and actual read/write scopes, tool identity and result size, delegation strategy, merge attempts and fingerprints, verification outcomes, accepted/rejected/abandoned status, discarded work, wall time, budget and actual cost. Normalize cached/uncached input, output and reasoning accounting without double counting. Do not require private reasoning traces.

Collect failure and budget-exhausted runs; distinguish censored completion costs from observed expenditure. Separate observations from verified labels. Use only features available at prediction time. No production credentials, raw private traces, proprietary artifacts or personal data belong in this public repository.

## Dataset construction
Use authorized operational evidence, synthetic scenarios, controlled experiments and expert/validator labels. For delegation, replay comparable tasks from identical snapshots under single agent, single writer plus read-only researchers, independent writers and sequential specialists; randomize strategy and repeat seeds. Record quality and wall time as well as total descendant tokens. For merges, generate independent and overlapping changes from a shared base; label textual conflicts with Git and semantic conflicts with tests/invariants. For context, use verified relevant artifacts, hard negatives and omission experiments; absence of retrieval is not a negative label. For progress, label windows using eventual outcomes and expert review, not merely unchanged hashes.

Synthetic IRs should sample valid and invalid grammar productions, render varied descriptions, and derive targets from validators. Generative examples require evidence-backed outputs, not merely teacher agreement. Teacher outputs require explicit applicable training rights.

Split by root task, repository/change family, time and synthetic template; reserve a locked future-task evaluation set. Deduplicate across partitions. Track distribution drift, rare cases and label uncertainty. Store manifests with source references, preprocessing version, label method, eligibility, split, licenses and content hashes. Keep sensitive evidence in authorized storage; publish only synthetic examples or approved aggregate metrics. Dataset revocation may require retraining or retiring derived models.

## Training and runtime
Start with CPU scikit-learn/boosted-tree baselines and tiny MLPs. Compare frozen pretrained encoders plus heads, contrastive fine-tuning and distillation. Cache representations by encoder/preprocessing/input identity within authorization boundaries. For structured generation compare supervised fine-tuning, LoRA, full fine-tuning and small from-scratch transformers with constrained decoding and semantic validation. Investigate 10M–50M encoders, 135M–1.7B specialist decoders and smaller grammar-specific architectures; sizes are search hypotheses.

Use PyTorch and existing training frameworks as reference implementations. Export qualified models to native CPU/WASM or GPU runtimes; measure quantization equivalence. Explore Grad/FPGA only after evidence justifies it. CPU handles dataset generation, classical ML, tokenization and compilation; GPU handles neural training and batched inference. Compare 3090/5090 and rented 96GB hardware on measured cost per qualified improvement, not peak FLOPS. Avoid purchasing hardware before utilization and payback evidence. Schedule interruptible training around inference demand, with checkpoints and whole-GPU allocation initially.

## Experiment contract and economics
Each experiment specifies syscall contract, dataset/split hashes, candidate families, search space, seed, runtime, hardware, budget, quality constraints, stopping rule and objective. Use successive halving/Bayesian search, fixed evaluation protocols and independent qualification. Record weights, code, dependencies, checkpoints, metrics and cost receipts. Do not modify the held-out evaluator to improve scores. Report confidence intervals and failed runs.

Measure uncached/cached input, output, local tokens, agent turns, rebase and coordination tokens, discarded work, latency, accepted outcomes, rework and total dollars per accepted task. Include cache-write premiums, local hardware/energy and training costs. Compare ablations against the existing agent runtime. Initial 50% frontier-token reduction is a research target, not a forecast. A lower token count with worse task quality is not a win.

Illustrative monthly research envelope: 500 CPU worker-hours at $0.08, 200 GPU-hours at $0.60 and 20M authorized teacher tokens at $10/M = $360, excluding labor/storage. These are assumptions, not quotes or spend authorization. Reserve budget before jobs; stop at limits.

## Integration boundaries (proposed)
Autoresearch owns experiment search/training; Cog owns typed cognitive contracts, routing and runtime; Commons owns evidence and lineage; Source owns integration evidence; Bob/Stable own execution/lifecycle; Cloudfleet owns compute placement; Isobar owns budgets; Verify owns independent qualification; Veil/ATC own eligibility and governance. These integrations are proposed, not verified existing capabilities. Promote immutable versions via shadow evaluation, canary, monitoring and rollback; learned recommendations cannot waive deterministic authorization or required tests.

## 90-day roadmap
- Weeks 1–2: evidence schemas, accounting, eligibility and deterministic circuit breakers.
- Weeks 3–4: historical imports where authorized, synthetic merge lab, baseline splits.
- Weeks 5–6: CPU delegation, merge, cost and progress predictors.
- Weeks 7–8: context encoder and tool ranker.
- Weeks 9–10: controlled execution strategy comparisons and token ablations.
- Weeks 11–12: bounded reconciliation, compression and IR model experiments.
- Week 13: independent qualification, shadow/canary and economic review.

## Studio UX
Add a syscall-centric registry, dataset readiness and provenance view, active-learning inbox, budget-constrained experiment configuration, live CPU/GPU utilization, quality/cost Pareto frontier, behavioral diff review and rollout evidence. Label all simulated metrics. Show rebase/coordination expenditure separately and prioritize expensive pathways by measured frequency and avoidable cost.

## Acceptance for next implementation PR
Reproducible CPU baseline on synthetic public-safe data; immutable dataset manifest; fixed grouped holdout; budget and retry limits; quality and economic metrics; no paid jobs or production data access without separate authorization.
