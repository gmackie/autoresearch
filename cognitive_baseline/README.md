# Synthetic cognitive baseline

Run from the repository root with Python 3.10 or later. The Python standard library is sufficient.

```sh
python3 -m unittest discover -s cognitive_baseline -t . -v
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

## Ten-suite CPU portfolio

Run from the repository root with standard-library Python and Git on PATH.

```sh
python3 -m cognitive_baseline --portfolio --output-dir results/cognitive-portfolio
```

The portfolio verifies [the pinned fixture manifest](portfolio_manifest.json) before executing. Git uses `merge-file --stdout` on temporary synthetic files. The command writes deterministic `dataset.json`, `manifest.json`, `observations.json`, `experiments.jsonl` and `report.json`. The JSONL groups each baseline and candidate by suite, seals each row and binds both rows to the same contract, confirmation cases and observations. All rows carry an ineligible promotion status. `fleet-profile.json` is a separate machine-dependent receipt with seven timed samples per arm and workload, linked to the contract and the exact-output parity checks. The report is the completion marker. Use a new output directory for retries.

The public confirmation fixtures have separate authored families from development. They were authored here, so confirmation measures behavior over a separate fixture set and does not provide external authorship or a blinded evaluation. Most methods are fixed rules. Token transfer alone carries fitted parameters from v1's verified training split into a new fixture recipe with no refit.

| Suite | CPU comparison | Confirmation result |
| --- | --- | --- |
| Delegation | Execute solo scans and read-only index lookups against the same text sections, fixed root cap and separately stored expected answers. Debit both readers and writers for charged whitespace-delimited word units; allow a stale-hint retry under the same budget. | Solo accepted 6/24 at 22.0 units per accepted root. Consultation accepted 12/24 at 22.5 units, with six budget stops. |
| Merge | Compare fixed-coordinate labels with Git and validate the textually compatible result against a quota and configuration-schema invariant. | Two of seven labels disagree. Git reports adjacent-line conflicts even where independent coordinate replacements are valid or would fail a semantic check. |
| Tokens | Replay new workload families under the same v1 budget guardrails. Score the frozen v1 bucket model and strategy constant on admitted arms. | MAE 157.2 → 145.8 on 38 admitted arms, 11 budget-exhausted. P90 coverage fell from 81.6% to 71.1%. |
| Progress | Compare a failure-count alarm and a repeated-action/unchanged-state rule using only the task prefix. Score against authored eventual outcomes. | 4/8 → 6/8 correct, with one miss and one false alarm for the candidate. |
| Context | Compare plain term overlap and rarity weighting; enforce access before ranking for both. | Recall 50% → 75%, zero access violations. |
| Tools | Compare lexical ranking and alias plus required-argument filtering on a synthetic tool registry. | Correct selections 0/6 → 6/6, including three valid abstentions. Tools are not invoked. |
| Reconcile | Compare flat and recursive three-way JSON-object reconciliation with abstention on incompatible edits. | 5/6 → 6/6 exact, zero unsafe outputs. |
| Compress | Compare whole-line prefix truncation and evidence-first extraction under the same word cap. | 0/12 → 8/12 evidence lines retained. The candidate fully preserved evidence on 2/6 cases. |
| IR | Compare strict JSON-to-IR translation and bounded digit-string repair with an explicit schema and duplicate-key rejection. | 7/8 → 8/8 exact, zero unsafe outputs. |
| Fleet | Compare repeated CPU JSON parsing and exact-input reuse on identical workload output, with a fresh cache for each pass. | 768 → 328 parses across three profiles, with exact output parity. Timings are local wall-clock samples. Energy, infrastructure cost and GPU crossover remain unmeasured. |

### AutoLab lineage

- The earlier AutoLab branch independently recomputed candidate checkpoint scores and defined paired seeds, a fixed evaluator and explicit eligibility checks. The portfolio carries over those evidence conventions using local synthetic inputs and separately scored outputs. [Checkpoint evaluator and paired-seed source](https://github.com/gmackie/autoresearch/commit/f0bc704be3ae92368d26224d3f0d6a4d1118b1e5)
- AutoLab preserved an interrupted paired baseline after contention invalidated the comparison. Two verified seeds yielded no completed baseline, champion, candidate or learning label. This portfolio retains unsuccessful cases and separates fixture observations from promotion eligibility. [Interrupted baseline record](https://github.com/gmackie/autoresearch/blob/304d760eb94c05b293f92be7eccf263b223759a5/docs/validation/2026-09-24-paired-interruption.json)
- Earlier compatibility work verified the Gentrellis runner protocol at a pinned source revision. Live dispatch still requires a recovered and pinned core, exact candidate and evaluator binding, a durable idempotency and cost-settlement boundary, and independent qualification. The portfolio runs locally and the history format is an Autoresearch artifact. [AutoLab recovery and compatibility findings](https://github.com/gmackie/autoresearch/blob/a5659f7f273fa3d24067c8f6dded3453b87bdc72/docs/autolab-recovery.md)

## Public-data validation

The external run uses independently authored test cases, evidence annotations and benchmark telemetry. It compares CPU methods on each source's observable targets. It does not fit the v1 synthetic model to benchmark test labels. The only fitted estimators in this run use other benchmark families' telemetry.

Use Python 3.12 and Git. Install the pinned CPU Parquet reader in an isolated environment, then fetch and score the sources.

```sh
python3.12 -m venv results/external-venv
results/external-venv/bin/python -m pip install --only-binary=:all: pyarrow==20.0.0
results/external-venv/bin/python -m cognitive_baseline.external \
  --fetch --data-dir results/external-data --output-dir results/external-validation
```

Repeat with a new output directory and omit `--fetch` for an offline run. The [public-input manifest](external_manifest.json) pins 15 files totaling 299 MB, including publisher checksums or frozen archive hashes, source revisions, licenses and split choices. SciFact publishes its release at a mutable URL, so the manifest rejects any archive bytes that differ. Keep the original public inputs in the data cache to replay that release if the publisher changes it.

The command writes `manifest.json`, `observations.json` and `report.json` deterministically. `fleet-profile.json` holds separate host timings. The observations include case identifiers, predictions and numeric results. Abstracts, claims, tool prompts, source snippets, trace messages and tool outputs stay out of exported evidence. No tool is invoked and no provider is contacted during scoring.

| Check | Result | Scope |
| --- | --- | --- |
| Delegation via SciFact | Both routes retrieved labeled evidence for 131/188 claims. Indexed lookup used 25,689 counted units per accepted claim, versus 91,751 for direct scan, including 633,514 one-time index-construction units. | Identical weighted ranking over 5,183 abstracts. Units count logical term probes or posting visits. Shared document normalization is outside the comparison. The retrieval subtask uses one writer and measures neither live agents nor billing. |
| Context via SciFact | Evidence-document recall at 2 rose from 55.0% to 63.2%. | Official labeled development claims. The 112 claims without positive evidence were outside the recall denominator. No relevance labels were used to fit either ranker. |
| Compression via SciFact | Claim-ranked extraction at 60 words raised evidence-sentence recall from 11.2% to 41.3% and complete evidence sets from 32 to 119 across 209 claim–document pairs. | Uses the annotated document as input. This measures excerpt selection conditional on retrieving the document. |
| Textual merge via Java Merge Conflicts | Git reproduced 379/402 published conflicts on the supplied fragments. The conservative overlap rule flagged 343/402. | Published test split across 30 held-out repositories. All cases are published positives. These counts measure sensitivity on fragments; the full merge context and non-conflict controls are absent. |
| Reconciliation via Java Merge Conflicts | The conservative merger abstained on 343/402 and matched the developer answer on 36/59 emitted results. Side A matched 22 on those same 59 cases and 120 across all 402. | Exact saved developer resolution is the label. No Java code was executed. Semantic correctness and safety remain unmeasured. |
| Token forecasts via Exgentic v2 | MAE rose from 1.50M to 6.62M tokens when scaling from first-call size. P90 coverage fell from 87.6% to 84.7%. The prefix forecast had worse MAE in all six held-out families. | 7,982 scored traces, 2,074 excluded for missing first-call or inconsistent usage. Each fold holds out an entire benchmark family. These are retained published chat-span totals; upstream v2 collapses some failed retries, so the dataset cannot recover unrestricted or fully billed costs. |
| Progress proxy via Exgentic v2 | The three-call repeated-volume alarm caught 1 of 2,878 unsuccessful sessions, with two false alarms. | Published session failure is a proxy. No independent stall annotation is supplied. Uses only numeric usage and timestamps in the prefix. |
| Tool selection via BFCL v3 | Descriptions improved correct choices from 165 to 188 of 200 multiple-choice cases. Correct abstentions fell from 181 to 170 of 240 irrelevant cases. | Offline function-name selection only. Argument generation and action safety remain unmeasured. |
| IR syntax via JSONTestSuite | Default JSON decoding accepted three invalid cases. The UTF-8 check with nonfinite constants disabled passed all 95 required-accept and 188 required-reject cases. | Tests the parser boundary. Implementation-defined cases and typed translation accuracy remain outside this result. |
| CPU fleet reuse via SciFact | Exact-reuse caching reduced 128 parses to 16 on repeated inputs and still ran 128 on unique inputs. | Exact outputs matched. The timing receipt retains seven samples per arm and workload. It has no energy measurements or GPU comparison. |

The paired run below adds matched local agent strategy executions and task-level token receipts. Qualification for live deployment still needs billed usage that includes failed work, stall annotations, non-conflict merge controls and independent tests of semantic resolutions. The transfer results favor the constant token estimator and require an abstention check alongside tool ranking accuracy.

## Paired delegation on public tasks

This experiment runs actual local model calls on 40 fixed questions from the public GSM8K main test split. The independent scorer reads only each dataset row's final integer and accepts a writer response containing exactly one valid `FINAL:` line. The writer sees the identical question and instructions in both arms. Consultation adds a read-only model call whose brief note is passed to the writer. The helper has no tools, reference answers, ability to dispatch other calls, or authority to submit the final result. Arm order alternates by task. The public split may have appeared in model training.

Each arm has a 512-token cap covering prompts and generated tokens, including consultation and the note re-entering the writer prompt. The writer has the same 128-generated-token ceiling in both arms, and the helper is capped at 64. Admission checks tokenized prompt length before each call. Token receipts account for rejected, length-limited and budget-blocked tasks. Each strategy runs without retries. One local model server runs with a single slot, four CPU threads, greedy sampling and fresh request contexts. This measures local token use and elapsed time. Provider cost is zero and infrastructure cost remains unpriced.

The [paired-input manifest](delegation_manifest.json) names the GSM8K JSONL, Qwen GGUF and llama.cpp source archive and pins their SHA-256 values. Download those URLs to the paths below and verify the three files against the manifest. The runner source is llama.cpp b6834. Build it with a CPU backend and the recorded version label.

```sh
# Set inputs to an absolute path holding the three pinned downloads.
# Prefer a local volume for the model if the repository is on shared storage.
inputs="/absolute/path/to/paired-delegation-inputs"
src="$(mktemp -d)"
tar -xzf "$inputs/llama-source.tar.gz" -C "$src" --strip-components=1
cmake -S "$src" -B "$src/out" \
  -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
  -DLLAMA_BUILD_NUMBER=6834 -DLLAMA_BUILD_COMMIT=55945d2 \
  -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF \
  -DLLAMA_BUILD_TOOLS=ON -DLLAMA_BUILD_SERVER=ON -DLLAMA_CURL=OFF \
  -DGGML_NATIVE=OFF -DGGML_METAL=OFF -DGGML_CUDA=OFF -DGGML_VULKAN=OFF \
  -DGGML_OPENCL=OFF -DGGML_RPC=OFF -DGGML_BLAS=OFF \
  -DGGML_ACCELERATE=OFF -DGGML_OPENMP=OFF
cmake --build "$src/out" --target llama-server --parallel 4
python3 -m cognitive_baseline.paired_delegation \
  --server "$src/out/bin/llama-server" \
  --dataset "$inputs/gsm8k-test.jsonl" \
  --model "$inputs/qwen2.5-0.5b-instruct-q4_k_m.gguf" \
  --output-dir results/paired-delegation
```

The command verifies dataset and model bytes and refuses a runner that reports an accelerator or the wrong version. The runner binds to loopback and shuts down when the experiment ends. The output includes prompt and completion hashes, model token receipts, parsed answers, matched outcomes, analyzed totals and separate machine timings. A missing report indicates incomplete execution. Compare two fresh output directories on the same build while excluding timing and runner logs.

The initial 0.5B protocol accepted zero in both arms. The solo arm spent 4,206 tokens and the consultation arm spent 15,918. The strict parser rejected 40 solo outputs and 36 consultation outputs. The others were incorrect. Tokens per accepted task are undefined. Separate authored calibration examples exposed both formatting and arithmetic failures.

The [confirmation manifest](delegation_confirmation.json) pins Qwen2.5-1.5B-Instruct Q4_K_M and the next 40 questions in the same hash ordering. Pass `--confirmation` and the pinned 1.5B model path to run it. The confirmation keeps the prompts and budget fixed. Its parser permits an uppercase or lowercase final marker and one trailing period, while requiring one exact integer. The two model configurations are different experiments on disjoint task samples.

| Confirmation outcome | Solo | Read-only consultation |
| --- | ---: | ---: |
| Accepted tasks | 3/40 | 3/40 |
| Invalid final format | 18/40 | 32/40 |
| Budget-blocked tasks | 0/40 | 0/40 |
| Prompt and generated tokens | 5,934 | 16,177 |
| Tokens per accepted task | 1,978 | 5,392 |

Three questions improved with consultation and three regressed. The paired exact test returned `p = 1.0`. The exploratory paired 95% interval for the acceptance difference spans −12.5 to +12.5 percentage points. The interval for the token cost difference is wide because few questions were accepted. All 40 helper calls hit their completion cap, and the root cap reduced the consultation writer's allowance on four tasks. Under these exact prompts, the extra call increased total work with equal observed acceptance. The format failures and possible pretraining exposure limit generalization. An output-constrained protocol plus a token-matched two-pass solo control and a separately sourced task family would test whether consultation adds value beyond a second inference call.

### Constrained output and matched two-pass control

The [constrained-input manifest](delegation_constrained.json) selects GSM8K ranks 81–120 from the same question-hash ordering. It reuses the pinned 1.5B GGUF and CPU-only llama.cpp build described above. Run the constrained experiment with a fresh output directory.

```sh
python3 -m cognitive_baseline.constrained_delegation \
  --server "$src/out/bin/llama-server" \
  --dataset "$inputs/gsm8k-test.jsonl" \
  --model "$inputs/qwen2.5-1.5b-instruct-q4_k_m.gguf" \
  --output-dir results/constrained-delegation
```

The primary comparison is a private solo draft versus one read-only consultation. Both first calls use the same model and spend exactly 64 generated tokens. The two role instructions both request arithmetic and a tentative answer. Both final calls use identical instructions, the same work-note label, and a grammar that admits only `FINAL:` followed by a canonical signed integer of up to ten digits. The independent scorer requires a complete end-of-sequence result and exact numeric equality with the published reference. The one-pass direct arm uses the same final instruction and grammar without a draft.

The runner pads the shorter prompt in each two-pass stage with newline tokens immediately before the end of the user message. It charges this padding and requires equal prompt lengths, exactly matched draft generation and a common final decoding allowance up to 16 tokens within the 512-token root cap. EOS is allowed for final answers, so realized spend can still differ. The report records those discrepancies and every failure. The draft order follows the rotation of the two multi-pass arms and all final calls follow the full rotation. The two drafts run first so the runner can compute the shared final allocation before either writer starts.

This is a role-prompt comparison under matched allocation. It measures no coordination tooling, recursive dispatch or distinct model capability. Newline padding and fixed-length drafts affect model inputs. The one-pass baseline answers directly under the grammar, so it has no explicit space for free-form working. Results from the earlier unconstrained sample have different tasks and decoding rules.

| Arm | Accepted | Invalid final | Total tokens | Tokens per accepted |
| --- | ---: | ---: | ---: | ---: |
| One-pass solo | 2/40 | 0 | 4,587 | 2,294 |
| Two-pass solo | 0/40 | 0 | 14,127 | Undefined |
| Read-only consultation | 1/40 | 0 | 14,128 | 14,128 |

The two-pass arms matched each stage's prompt size and decoding allowance on all 40 tasks. Both received 11,292 prompt tokens and generated exactly 64 draft tokens per task. Realized spend matched on 20 tasks and differed by at most two tokens on any task, with a net difference of one token over the sample. Consultation improved one task against the solo draft and regressed none. The two-sided paired exact test returned `p = 1.0`. All 120 answers had valid syntax, but only three were correct. This sample gives little evidence of an accuracy benefit from either two-pass strategy.

### CommonsenseQA transfer run

Repeat the constrained comparison on [CommonsenseQA](https://huggingface.co/datasets/tau/commonsense_qa), a five-choice commonsense question benchmark. The [manifest](delegation_commonsenseqa.json) pins the publisher's labeled random-validation JSONL, the independently checked Hugging Face mirror and the 40 smallest salted question-ID digests. Choices retain their original order and appear as 1 through 5. The reference maps the source label to its numbered position and stays outside every prompt.

```sh
curl -fL https://s3.amazonaws.com/commensenseqa/dev_rand_split.jsonl -o "$inputs/commonsenseqa-dev.jsonl"
python3 -m cognitive_baseline.constrained_delegation \
  --suite commonsenseqa \
  --server "$src/out/bin/llama-server" \
  --dataset "$inputs/commonsenseqa-dev.jsonl" \
  --model "$inputs/qwen2.5-1.5b-instruct-q4_k_m.gguf" \
  --output-dir results/commonsense-delegation
```

The experiment preserves the CPU build, model, 512-token root budget, 64 draft tokens, 16-token final allowance, and paired token alignment. The writer and draft prompts use commonsense wording and the final grammar accepts only `FINAL:` followed by one digit from 1 through 5. The within-task comparison controls for the prompt lengths and allowances of the two-pass arms. The contrast with GSM8K also changes the dataset, response space and domain wording, so it cannot isolate which change explains a difference across datasets.

| CommonsenseQA outcome | Direct solo | Two-pass solo | Consultation |
| --- | ---: | ---: | ---: |
| Accepted | 30/40 | 25/40 | 21/40 |
| Invalid final | 0 | 0 | 0 |
| Total tokens | 3,285 | 11,692 | 11,690 |
| Tokens per accepted task | 109.5 | 467.7 | 556.7 |

The two-pass arms matched prompt sizes and decoding allowances for all 40 tasks. They spent exactly the same number of tokens on 38 tasks and differed by one on each of the other two. Compared with the private draft, consultation gained four correct answers and lost eight. Its paired exact test returned `p = 0.388`, and the exploratory paired 95% interval for the accuracy difference was −27.5 to +5.0 percentage points. Direct solo had the highest observed accuracy and lowest total spend under this protocol on both public samples. Each sample comprises 40 public tasks, and model training exposure is unknown.

### HumanEval coding transfer

The [HumanEval manifest](delegation_humaneval.json) pins the upstream MIT-licensed archive and a Parquet mirror checked field for field. The 24 cases with the lowest salted task-ID digests use the published prompt and designated function entry point. The grader keeps reference code and unit tests outside model prompts. The benchmark sample and reference labels are public, so possible model training exposure remains unknown.

```sh
curl -fL https://raw.githubusercontent.com/openai/human-eval/b9453e8f1865df0a0057a1383767caa400acfbcf/data/HumanEval.jsonl.gz -o "$inputs/humaneval.jsonl.gz"
mkdir -p results/humaneval-worker-tmp
TMPDIR="$PWD/results/humaneval-worker-tmp" python3 -m cognitive_baseline.constrained_delegation \
  --suite humaneval --grader-python "$(command -v python3.12)" \
  --server "$src/out/bin/llama-server" \
  --dataset "$inputs/humaneval.jsonl.gz" \
  --model "$inputs/qwen2.5-1.5b-instruct-q4_k_m.gguf" \
  --output-dir results/humaneval-delegation
```

This uses the same CPU model, arm rotation, prompt alignment and 64-token draft from the other constrained runs. Each arm gets a 768-token root cap and at most 160 generation tokens for the final response. The final grammar requires one completed Python code fence without embedded backticks. The scorer checks Python syntax and a conservative standard-library import policy. It then runs the public tests using the emitted function. A passing result is first-attempt correctness against those tests.

The grader uses fresh macOS Seatbelt workers with a Homebrew framework Python, no network or filesystem writes, no process creation, scrubbed environment, CPU and wall-time limits, and a sampled RSS limit. It verifies these isolation boundaries and all selected canonical solutions before model inference. Keep the same verified `--grader-python` binary for reruns. Deterministic artifacts carry completion hashes and outcome categories. Generated source and test transcripts stay out of the exported evidence.

| HumanEval outcome | Direct solo | Two-pass solo | Consultation |
| --- | ---: | ---: | ---: |
| Passed all published tests | 4/24 | 5/24 | 3/24 |
| Final answer exhausted its decoding allowance | 19 | 9 | 16 |
| Blocked before the final call | 0 | 1 | 1 |
| Total model tokens | 8,150 | 13,986 | 14,440 |
| Tokens per accepted solution | 2,037.5 | 2,797.2 | 4,813.3 |

Consultation passed three of the five tasks solved by the matched solo draft and added none. The exploratory paired comparison had two regressions and an exact two-sided `p = 0.5`. Both two-pass arms spent 10,040 prompt tokens and had the same draft generation and final allowances. Their realized totals differed by 454 tokens because final completions stopped at different lengths. The full-function output contract and frequent length stops limit how these rates transfer to different code-generation protocols.

The first execution stopped after 19 completed tasks when the host temporary volume filled. A full rerun using workspace-local temporary files reproduced those 19 receipts. A separate replay reproduced the last five, using the same grader and preserving the original arm order.

## Public semantic merge validation

This CPU-only check replays the 438 Euler mutant cases released with *Symbolic Execution to Detect Semantic Merge Conflicts* (SCAM 2023). The [manifest](semantic_merge_manifest.json) pins the published archive and paper. The archive has no identified standalone dataset license. Only derived counts and behavior witnesses are emitted. [Public source artifact](https://github.com/ward/semantic-merge-conflicts-scam2023/tree/3b002f0f5d9571de779c44ca4a088808a224cf25)

```sh
mkdir -p results/semantic-merge-inputs
curl -fL https://raw.githubusercontent.com/ward/semantic-merge-conflicts-scam2023/3b002f0f5d9571de779c44ca4a088808a224cf25/merge-validation-paper-data.tar.gz \
  -o results/semantic-merge-inputs/scam2023.tar.gz
python3 -m cognitive_baseline.semantic_merge \
  --archive results/semantic-merge-inputs/scam2023.tar.gz \
  --output-dir results/semantic-merge-validation
```

The evaluator runs Git three-way merge in scratch files and compares its output bytes with each published candidate. It extracts only the known arithmetic method and compiles unique versions with annotation processing disabled. The run used OpenJDK 26.0.1 targeting Java 17. It evaluates the base, both parents and merged method on all 1,891 integer pairs with `−12 ≤ start ≤ max ≤ 48`. The oracle compares returned values or arithmetic exceptions at each input. If a parent changes the base's behavior, the merged method must preserve that change. Agreement between the parents must also survive the merge. Competing parent changes are recorded separately, since both required outcomes cannot be satisfied for the same input.

| Outcome | Cases |
| --- | ---: |
| Published candidates reproduced byte for byte by Git | 438 |
| Skipped behavioral evaluation because a parent could not compile | 60 |
| Compilable cases with a behavioral conflict witness | 229 |
| Compilable cases with no witness in the tested domain | 149 |
| Behavioral conflicts detected by the eight-input smoke test | 197 of 229 |

Of the 229 witnessed conflicts, 175 had at least one violating input where the parent changes did not demand incompatible outcomes. The eight-input smoke test missed 32 cases. This is a finite-domain dynamic implementation of the paper's preservation rule. All fixtures derive from one arithmetic template, so these counts cannot estimate real-world conflict prevalence or prove semantic equivalence outside the tested domain.

### Historical public repository merges

The [pinned inputs](public_merge_manifest.json) cover one jsoup merge from the SAM study and one EditorConfig for NetBeans merge from the SCAM study. The runner fetches public Git objects by commit ID, checks tree IDs and parent order, and replays the full tree with the pinned merge base. It compiles exact upstream Java sources with annotation processing disabled and runs focused probes. For EditorConfig it uses checksum-pinned NetBeans RELEASE90 modules and headless preferences and UTF-8 services over the real filesystem. The historical project declared RELEASE80. This exercises plugin behavior outside the IDE.

Run with Python 3.12+, a Git version supporting `merge-tree --merge-base`, and JDK 17+.

```sh
python3 -m cognitive_baseline.public_merge --fetch \
  --inputs-dir results/public-merge-inputs \
  --output-dir results/public-merge-validation
```

Omit `--fetch` to rerun using cached inputs. Use a fresh output directory for each run. Compare `observations.json` and `report.json` byte for byte and inspect `toolchain.json` separately. Replayed trees that match a tree already observed reuse that observation.

| Repository | Git replay | Behavioral result |
| --- | --- | --- |
| jsoup | Exact published tree | One of seven raw outputs flagged both parents. Measuring text whitespace and indentation independently showed that the merge preserved both changes in that probe. |
| EditorConfig for NetBeans | Exact published tree | The right parent and merge skipped inserting a requested newline. Base, left and the historical fix inserted it. The three controls kept their expected file bytes in all revisions. |

Both cases passed the pointwise parent-preservation check on the selected properties. The EditorConfig requirement still failed in the merge because the right parent had already disabled the rule. A future validation set should include independently specified requirements and known merge-introduced regressions, sampled by repository. These two hand-selected examples provide no precision or recall estimate. [SAM study](https://arxiv.org/abs/2310.02395) · [SCAM artifact](https://github.com/ward/semantic-merge-conflicts-scam2023/tree/3b002f0f5d9571de779c44ca4a088808a224cf25) · [Experiment plan](https://aokp9otrf59w.postplan.dev)

### Repository-grouped validation

The grouped evaluation re-scores **published** SAM outcomes against the authors’ manual labels for local interference. It joins the annotated CSV to the published appendix using repository, merge commit, class and declaration. It checks the published totals before excluding all jsoup rows from the holdout. EditorConfig for NetBeans, the other pilot repository, is absent from SAM. One known flaky alert counts as invalid and does not count as a confirmed detection.

```sh
python3 -m cognitive_baseline.grouped_merge --fetch \
  --inputs-dir results/grouped-merge-inputs --output-dir results/grouped-merge-validation
```

The holdout contains 81 declarations in 47 merges from 30 repositories. The published detector confirmed 9 of 25 labeled interferences (36% recall), in 5 of the 14 repositories with labeled positives. Giving each of those 14 repositories the same weight yields 30.4% recall. Of 12 published alerts, nine were confirmed, two were on manually negative cases and one was invalid due to flakiness. This is a reanalysis of external outcomes. SAM selected changes that touch the same Java declaration, and its labels measure local interference, which can include behavior changes that compose successfully.

For an independent check, the probe runner compiles the relevant exact upstream sources at the base, each parent, the published merge, the scratch Git replay if clean, and the fix where available. The Java probes use pinned supporting library releases. The Sass probe uses a locked Dart Sass installation. Set up the probes with Node/npm, JDK 17+, and Git with `merge-tree --merge-base`.

```sh
mkdir -p results/grouped-merge-inputs/sass
cp cognitive_baseline/grouped_merge_probes/package*.json results/grouped-merge-inputs/sass/
npm ci --prefix results/grouped-merge-inputs/sass --ignore-scripts --no-audit --no-fund
python3 -m cognitive_baseline.grouped_merge_probe --fetch \
  --inputs-dir results/grouped-merge-inputs --output-dir results/grouped-merge-probes \
  --sass results/grouped-merge-inputs/sass/node_modules/.bin/sass
```

| Repository | Scratch Git replay | Independent result |
| --- | --- | --- |
| ANTLR | Exact published tree | Both parent keyword additions survive in the Python 2 and 3 reserved-word sets. The `class` keyword was missing from the tested sets in every revision. |
| Retrofit | Exact published tree | The merge meets all four URL expectations, including preserving a static query while skipping a null dynamic query. Comparing against parent outputs can demand the malformed path from one parent and unwanted null parameter from the other. |
| U.S. Web Design System | Textual conflict | The historical merge introduces a Sass compilation failure. The base, both parents and the subsequent fix compile the checkbox package. |

The three independent cases were selected for requirements that can run locally with small dependencies. They yielded one merge-introduced build failure and zero confirmed merge-introduced runtime failures. Their outcomes do not estimate the prevalence of either kind of regression. [SAM study appendix](https://spgroup.github.io/papers/sam-semantic-merge-tool.html) · [USWDS fix](https://github.com/uswds/uswds/commit/34750603d0571392f3814cdbd43a39a24965d465) · [Experiment plan](https://0a6hj8f8a1qn.postplan.dev)

### Runtime regressions from clean merges

This search replays every two-sided source merge in three pinned Python histories: more-itertools, boltons and dateutil. A merge is eligible when it has two parents, one merge base distinct from both, and non-test `.py` changes on each side. When Git replays it without conflict, the replayed tree's test suite runs in a macOS Seatbelt sandbox with no network, no reads under `/Users` and no writes outside its scratch folder.

A **strict regression** is a test that fails on the replay while the same test files pass against the source of the base and both parents. A **weak signal** passes in at least one parent's own suite and fails in no other revision. Import and collection errors are tracked separately as setup failures.

| Repository | Eligible | Clean replay | Testable | Testable with a file changed on both sides | Strict or weak |
| --- | --- | --- | --- | --- | --- |
| more-itertools | 188 | 154 | 126 | 93 | 0 |
| boltons | 62 | 55 | 48 | 13 | 0 |
| dateutil | 80 | 74 | 65 | 27 | 0 |

Testable counts combine Python 3.9 and 3.12. Each interpreter runs separately. Newer more-itertools revisions need 3.10 or later, and older dateutil and boltons code needs aliases removed after 3.9. The other clean merges had no passing or failing test under either interpreter, mostly Python 2 sources.

No merge met either definition. This bounds only what the upstream tests observe. The histories hold merges that projects kept, often after CI ran, so they likely under-represent regressions that were caught before merging. Many trees also carry failures shared with their parents, and a test in that state cannot reveal a new fault. The strict rule cannot flag a new feature that has no counterpart in the base. Planted merges in `test_clean_runtime.py` check that the harness detects both tiers and a merge-only import failure.

The protocol changed during development, before the final runs: pytest moved to 7.4.4, the per-test limit rose from 30 to 180 seconds, Python 3.9 was added, and a bug that filed an all-failing suite as not testable was fixed.

```sh
for repo in more-itertools/more-itertools mahmoud/boltons dateutil/dateutil; do
  git clone --bare "https://github.com/$repo.git" "results/clean-runtime-inputs/history/${repo##*/}.git"
done
/usr/bin/python3 -m venv results/clean-runtime-inputs/venv39
results/clean-runtime-inputs/venv39/bin/pip install pytest==7.4.4 pytest-timeout==2.4.0 six==1.17.0 freezegun==1.5.5 hypothesis==6.141.1
python3 -m cognitive_baseline.clean_runtime --inputs-dir results/clean-runtime-inputs/history \
  --python results/clean-runtime-inputs/venv39/bin/python --output-dir results/clean-runtime
```

For 3.12, build a second environment with `hypothesis==6.179.0`. Add `--resume` to continue an interrupted run. Set `CLEAN_RUNTIME_PYTHON` to one of these interpreters to run the planted merges.

Some published leads did not qualify. In openapi2proto the merge commit's test file fails to compile, which is a build failure. CdrLogger's merge has the merge base as a parent. The SocialShare, tidepool and DistributedJobScheduling leads replay with textual conflicts. [Experiment plan and results](https://aeortmhykrs7.postplan.dev)

### Runtime regressions from unmerged pull requests

The history search only sees merges that projects kept. This search takes every fetched pull request head of the same three repositories, pinned in `clean_pulls_manifest.json`, and merges it into the newest first-parent main commit within 90 days of the head that does not already contain it. A case needs one merge base and non-test `.py` changes on both sides. Scoring and the strict and weak definitions match the history search.

Pull request code is unreviewed, so the sandbox here denies by default. Each suite is stopped above 2 GB of memory or after 300 seconds, and a suite that stops running only after merging is reported as its own status.

Python 3.9 and 3.12 each ran twice. Flags in this table appeared in all four runs.

| Repository | Eligible | Clean replay | With a passing or failing result | Strict | Weak |
| --- | --- | --- | --- | --- | --- |
| more-itertools | 359 | 239 | 187 | 0 | 1 |
| boltons | 320 | 174 | 112 | 0 | 1 |
| dateutil | 258 | 185 | 170 | 2 | 3 |

The two 3.9 runs differ in 2 of 2,531 rows and the two 3.12 runs in 3, so the output is not byte-identical as the history search is. None of those differences survived review:

| Pull request | Seen in one run | Rerun by hand |
| --- | --- | --- |
| more-itertools 1006 | 6 weak signals (3.12) | The PR's own head fails the same six tests |
| dateutil 1613 | 1 weak signal (3.12) | A property-based test that did not fail again |
| dateutil 1654 | suite fails only after merging (3.9) | The merged suite runs and matches its parents |
| more-itertools 1347 | suite fails only after merging (3.9) | All four revisions fail to import their tests |
| dateutil 225 | suite fails only after merging (3.12) | The PR's own head exceeds the time limit |

Every flag was reviewed by hand:

| Pull request | Tier | Finding |
| --- | --- | --- |
| dateutil 1624 (open) | strict | `parse()` raises `NameError`: the PR uses `text_type`, which main has since removed |
| dateutil 1560 (open) | strict | `rrule.between()` raises `NameError` on `integer_types`, removed the same way |
| dateutil 1553 (closed) | weak | Same `text_type` failure. Not strict because the PR's new test exhausts memory on revisions without its fix |
| dateutil 1604 (open) | weak | Only the PR's own new test fails, on the removed `PY2`. The library change works |
| boltons 532 | weak | Real, minor: PR and main each add `BarrelList.__imul__`, and main's definition silently shadows the PR's |
| more-itertools 345 | weak | Rejected: the PR's own head already fails |
| dateutil 896 | weak | Rejected: the PR's own head already fails |

The four dateutil findings share one cause: main removed Python 2 support on October 23, 2026. The checks GitHub shows as passing on pull requests 1560, 1604 and 1624 ran before that date.

Limits: these merges are constructed, not ones a maintainer attempted. Only upstream tests are observed. Many boltons cases carry failures shared with their parents, so those tests cannot reveal a new fault. The 3.12 environment lacks `attrs`, so two current dateutil test files do not import there; the 3.9 runs cover them.

Host load can change results. A suite that hits the time limit reports no tests, and the weak rule then reads a silent parent as not failing, which produced the more-itertools 1006 signal. Treat a weak signal as a lead until it is rerun by hand. The harness was changed after these runs: a weak signal now needs every parent suite to finish (otherwise the case is `incomplete`), and a silent merged suite gets a second try. The runs above were not repeated; rerunning their flagged cases kept every strict and weak result above and no longer flagged more-itertools 1006.

The memory limit in the reported runs measured resident size, which drops when macOS compresses or swaps pages. A test process holding 606 MiB read 6 MiB on a loaded host, so the limit could fail to stop a runaway suite. It now sums physical footprint.

The memory and time limits, the merge-only suite status and a pause under high host load were added after the first attempt stalled, and earlier checkpoints were discarded. The reported runs raised the pause threshold from a load of twice the core count to 150 with a local wrapper.

```sh
for name in more-itertools boltons dateutil; do
  git -C "results/clean-runtime-inputs/history/$name.git" fetch origin '+refs/pull/*/head:refs/pull/*'
done
python3 -m cognitive_baseline.clean_pulls --inputs-dir results/clean-runtime-inputs/history \
  --python results/clean-runtime-inputs/venv39/bin/python --output-dir results/clean-pulls
```

The environments are those of the history search. `--pin` rewrites the pull head pins from the fetched refs. Omit it to use the committed pins. A custom `--manifest` requires an explicit `--pins` path. [Protocol](https://eycdbovaox6v.postplan.dev)

### Screening merges for undefined names

Most findings above are names that one side removed or never imported. `name_screen.py` looks for that without running any code: for each clean merge it parses every `.py` file changed on both sides and reports global names that the merged file reads but never binds, and that neither side's version left unbound. Files with star imports or syntax the interpreter cannot parse are listed as unchecked. It does not follow imports between files, so a name removed from another module is missed.

| Repositories | Clean merges screened | Flagged | What the flags were |
| --- | --- | --- | --- |
| more-itertools, boltons, dateutil | 598 | 4 | dateutil 1553, 1560, 1604 and 1624: every missing-name failure found by running tests |
| attrs | 195 | 1 | pull request 1631, confirmed by running it |

The rule was written after the four dateutil failures were known. The first row measures how it fits those examples. It also includes 35 merges with at least one unchecked file. The rule stayed fixed for the attrs holdout, where no file was marked unchecked.

The initial spot check of attrs 1631 reproduced the strict regression on Python 3.9 and 3.12. The full holdout below uses Python 3.12 only.

```sh
python3 -m cognitive_baseline.name_screen --inputs-dir results/clean-runtime-inputs/history \
  --output results/name-screen.json
```

For another repository, pass `--manifest` and `--pins` files shaped like the committed ones.

### Checking the name screen on attrs

**The screen caught one of the two strict regressions.** It missed a shadowed method and a third, weaker case where a fast path bypassed a fix on main. Neither creates an undefined global. Keep running the upstream tests even when the screen finds nothing.

The [attrs manifest](attrs_runtime_manifest.json) fixes main at `ccf846f3`. Both the screen and the test search use the same [888 pull request pins](attrs_pulls_manifest.json) and 90-day target rule. Of 450 eligible cases, 255 had textual conflicts and 195 merged cleanly. Of those 195, 69 yielded the exact tree already on main. The other 126 changed the tree and went to the test runner.

| Pull request | Screen | Runtime evidence | Review |
| --- | --- | --- | --- |
| [1631](https://github.com/python-attrs/attrs/pull/1631) (open) | Flagged | 76 strict failures | The PR removed the last use and import of `PY_3_11_PLUS` on its branch. [Main added a use](https://github.com/python-attrs/attrs/commit/bc28ba9b990378ae74de9243aba5adcad562f9f7). Defining a class with `@attr.define` now raises `NameError` on the replay. |
| [1514](https://github.com/python-attrs/attrs/pull/1514) (closed) | Missed | 197 strict failures | Both sides added `FrozenError.__init__`. The second definition shadows the first and reads `self.msg` before it exists. Assigning or deleting a frozen field raises plain `AttributeError` instead of `FrozenInstanceError`. |
| [1660](https://github.com/python-attrs/attrs/pull/1660) (open) | Missed | 1 weak signal, confirmed | The default `attr.asdict()` fast path leaves `weakref.proxy` values in fields, lists and dictionaries. [Main added proxy conversion](https://github.com/python-attrs/attrs/pull/1678) after the branch point. The base and PR head also leave proxies in place, so this loses a fix from main and falls outside the strict definition. |
| [1357](https://github.com/python-attrs/attrs/pull/1357) | No flag | 4 weak signals, rejected | [Main renamed a test](https://github.com/python-attrs/attrs/commit/1921da6eac6231b7bc058b076c0648b2d1b5c042). The PR head fails all four cases under the old name with the same `list.update` error as the replay. |

In isolated copies, restoring the import in 1631 and removing the second constructor in 1514 made every strict failure pass. Only packaging tests still failed. In 1660, using `v.__class__` and `val.__class__` for the two fast-path attrs checks made `TestAsDict.test_weakref_proxy` pass. The filtered path and `attrs.asdict()` already handled these proxies. Both open findings also reproduced against the newer main at `23fde017` on December 31, 2026. These diagnostic runs stay separate from the scores.

**Coverage.** The merged suites returned at least one passing or failing test for 124 of 126 changed trees. Of those, 29 also reported collection or setup errors, including a merge-only error in `tests.test_next_gen` on 1631. In 1498 and 1499, importing `attr` raised the same `_OptionalValidator` constructor error on the PR head and the replay, leaving no test results. Partial suites, existing failures, and untested behavior limit the comparison. The three reviewed findings come from a single repository.

#### Reproduction

The first attempt picked up a performance benchmark that sleeps 1,000 times for 0.1 seconds per suite. The [attrs pytest configuration](https://github.com/python-attrs/attrs/blob/ccf846f335f666b29c09c98b38b302221849d4c1/pyproject.toml#L175) selects `tests/`. The 271 input commits and 126 replays produced 392 distinct Git trees because five pairs of commits had identical contents. Across those trees, the only test files outside `tests/` were `bench/test_benchmarks.py` and `benchmarks/test_benchmarks.py`.

The attrs manifest sets `exclude_benchmarks` to omit those directories on every revision, including when transplanting tests. Both passes started fresh with this setting. All 352 earlier checkpoints agreed with the first pass on status. Only passing test counts changed.

Two independent Python 3.12.13 runs produced byte-identical reports and observations across all 888 rows. A fresh clone also reproduced the original screen byte for byte. The [experiment record](https://eycdbovaox6v.postplan.dev) includes the earlier repositories.

| Artifact | SHA-256 |
| --- | --- |
| Screen | `5684af47f038394a7d39ceac0f9b0a53fe0143c1faead8d7c3e34b7d6c539566` |
| Observations, either pass | `3e3f387ff398ec4337a6b286adcb17ebebadceecd91b8c194c8d3ec568727b6d` |
| Report, either pass | `0521c912f487d6f719ac78753a189cd3d38c49d6b5b17d4eef05c00dafd5746e` |

Run on macOS with Git supporting `merge-tree --write-tree --merge-base` (tested with Git 2.56.1) and Python 3.12. Use a fresh input directory and keep the two outputs separate. The sandbox checks run before any upstream suite. Repeating an interrupted command reuses its completed rows.

```sh
inputs=results/attrs-inputs
manifest=cognitive_baseline/attrs_runtime_manifest.json
pins=cognitive_baseline/attrs_pulls_manifest.json
git clone --bare https://github.com/python-attrs/attrs.git "$inputs/attrs.git"
git -C "$inputs/attrs.git" fetch origin '+refs/pull/*/head:refs/pull/*'
python3.12 -m venv "$inputs/venv"
"$inputs/venv/bin/python" -m pip install pytest==7.4.4 pytest-timeout==2.4.0 \
  six==1.17.0 freezegun==1.5.5 hypothesis==6.179.0
python3.12 -m cognitive_baseline.name_screen --inputs-dir "$inputs" \
  --manifest "$manifest" --pins "$pins" --output results/attrs-screen.json
for pass in a b; do
  nice -n 15 python3.12 -m cognitive_baseline.clean_pulls --inputs-dir "$inputs" \
    --manifest "$manifest" --pins "$pins" --python "$inputs/venv/bin/python" \
    --output-dir "results/attrs-holdout-$pass"
done
cmp results/attrs-holdout-a/observations.json results/attrs-holdout-b/observations.json
cmp results/attrs-holdout-a/report.json results/attrs-holdout-b/report.json
shasum -a 256 results/attrs-screen.json results/attrs-holdout-a/observations.json results/attrs-holdout-a/report.json
```

### Duplicate methods and serialization fast paths

The name screen missed a shadowed constructor and a lost conversion fix. We used those two attrs cases and boltons 532 to develop the following checks. The [protocol](https://eycdbovaox6v.postplan.dev/v/6#follow-up) fixes the inputs and comparisons. Both checks reconstruct the 90-day targets from the same 3,419 pins without reading prior test results. These are development results on familiar repositories. The original name screen and runtime labels are unchanged.

#### Which method wins?

[The method screen](method_screen.py) looks at Python source files changed on both sides. It flags a qualified method name defined more than once directly in a single merged class body when neither parent had that duplicate. It reports the definition lines in order, so reviewers can see which implementation Python binds last. The check includes async methods and nested classes, skips overload declarations and same-name property updates, and ignores conditional and function-local definitions. It cannot follow arbitrary decorators, rebinding or renames across files.

| Repository | Clean merges | At least one file checked | Merges flagged | Duplicated methods |
| --- | ---: | ---: | ---: | ---: |
| more-itertools | 239 | 200 | 0 | 0 |
| boltons | 174 | 114 | 5 | 11 |
| dateutil | 185 | 116 | 0 | 0 |
| attrs | 195 | 183 | 1 | 1 |
| Total | 793 | 613 | 6 | 12 |

Of the 180 remaining merges, 176 had no shared source path. In more-itertools 23, 26, 33 and 35, Python 3.12 could not parse an old tuple parameter in a lambda. The output marks these files unchecked.

**Use the flag to request a review.** Each parent supplied one implementation of every flagged method. The PR's definition won in attrs 1514, the only alert with a strict failure in the earlier suites. Main's definition won for all 11 boltons methods. Those five replays affected the same class on the same main commit, so they provide little independent evidence.

| Replay | What the later definition changed |
| --- | --- |
| [attrs 1514](https://github.com/python-attrs/attrs/pull/1514) | `FrozenError.__init__` at line 22 hides the one at line 17, causing 197 strict test failures. |
| [boltons 532](https://github.com/mahmoud/boltons/pull/532) | `BarrelList.__imul__` copies the list before converting the count. An append in `__index__` disappears. The two tests added by the PR fail on the replay. |
| [boltons 530](https://github.com/mahmoud/boltons/pull/530) and [544](https://github.com/mahmoud/boltons/pull/544) | The two `clear` implementations differ only in documentation. All six comparison operators agreed on the tested equal lists. |
| [boltons 540](https://github.com/mahmoud/boltons/pull/540) and [827](https://github.com/mahmoud/boltons/pull/827) | Both addition methods and `__mul__` are shadowed. Ordinary addition and repetition agreed. Custom operands exposed dispatch differences between the PR and main, and the replay followed main in both cases. |

For the last row, isolated probes evaluated `BarrelList([1, 2]) + Other([3])` with a list subclass whose `__radd__` returns a marker. The PR returned `[1, 2, 3]` and the replay returned the marker. With a count whose `__index__` returns 2 and `__rmul__` returns a marker, multiplication returned the marker on the PR and `[1, 2, 1, 2]` on the replay. Neither difference establishes which behavior is intended.

#### Does the optimized call still agree with the general call?

[The sandboxed probe](asdict_probe.py) compares default `attr.asdict()` with `attr.asdict(..., filter=lambda a, v: True)`. It puts an ordinary attrs object and its weak-reference proxy in three places each — a field, a list and a dictionary. It records whether the original object survived (`kept`) and which calls entered `_asdict_fast` (`fast`). A converted object must have the expected dictionary contents. [The runner](asdict_check.py) reports a new disagreement per example only when the calls agreed on the base and both parents. A failed or unrecognized result on any revision yields `new: null`.

Of the 126 changed attrs merges, 124 had complete comparisons. The PR and replay probes failed on 1498 and 1499, the two earlier import failures. **Only [attrs 1660](https://github.com/python-attrs/attrs/pull/1660) exercised the optimized helper**, on the PR head and replay. The other 123 complete comparisons give no direct evidence about the optimization.

| Revision of 1660 | Default call, all three proxy placements | Filter accepts all fields |
| --- | --- | --- |
| Base | Kept proxy | Kept proxy |
| Main | Converted to dict | Converted to dict |
| PR head | Kept proxy | Kept proxy |
| Replay | Kept proxy | Converted to dict |

All ordinary instances converted correctly. This comparison detects the lost fix even though the base also kept proxies. Agreement alone cannot establish correctness.

#### Reproduce both checks

Use Python 3.12 on macOS with Git supporting `merge-tree --write-tree --merge-base`. The method screen only reads source. The serialization probe runs in the existing network-denied sandbox, once per distinct Git tree, with a 30-second limit. Neither command runs the upstream suites.

```sh
inputs=results/merge-check-inputs
mkdir -p "$inputs"
for repo in more-itertools/more-itertools mahmoud/boltons dateutil/dateutil python-attrs/attrs; do
  bare="$inputs/${repo##*/}.git"
  git clone --bare "https://github.com/$repo.git" "$bare"
  git -C "$bare" fetch origin '+refs/pull/*/head:refs/pull/*'
done
python3.12 -m venv "$inputs/venv"
"$inputs/venv/bin/python" -m pip install pytest==7.4.4 pytest-timeout==2.4.0 \
  six==1.17.0 freezegun==1.5.5 hypothesis==6.179.0
CLEAN_RUNTIME_PYTHON="$inputs/venv/bin/python" python3.12 -m unittest discover -s cognitive_baseline -t .
python3.12 -W ignore::SyntaxWarning -m cognitive_baseline.method_screen \
  --inputs-dir "$inputs" --output results/methods.json
python3.12 -m cognitive_baseline.asdict_check --inputs-dir "$inputs" \
  --python "$inputs/venv/bin/python" --output results/asdict.json
shasum -a 256 results/methods.json results/asdict.json
```

Both checks produced byte-identical JSON on repeat. The serialization repeat used a second clone. All 793 clean replay trees matched the earlier study, including the 126 changed attrs cases. The 72 baseline tests passed on Python 3.12 and 3.14 with the sandbox tests enabled.

| Python 3.12.13 artifact | SHA-256 |
| --- | --- |
| `methods.json` | `2cee29cec779d00b84394de2a87ed421944e9625b876365b5738e1a99c4b8448` |
| `asdict.json` | `fbbabfdd9eeff74adfc21ba8364cb26fe2ce72e2aba7ba65ea7ae0d28c5498c1` |
