"""Compare constrained CPU delegation with an allocation-matched solo draft."""

import argparse
import http.client
from itertools import permutations
import json
from pathlib import Path
import re
import subprocess
from time import perf_counter_ns

from . import data, evaluate, paired_delegation as paired


MANIFEST = Path(__file__).with_name("delegation_constrained.json")
COMMONSENSE_MANIFEST = Path(__file__).with_name("delegation_commonsenseqa.json")
COMMONSENSE_PREFIX = "cognitive-delegation-commonsenseqa-v1\n"
TWO_PASS = ("two_pass", "consult")
ARMS = ("direct", *TWO_PASS)
ORDERS = tuple(permutations(ARMS))
DRAFT_CAP = 64
FINAL_CAP = 16
PROTOCOLS = {
    "gsm8k": {
        "grammar": 'root ::= "FINAL: " ("0" | "-"? [1-9] [0-9]{0,9})',
        "answer_pattern": r"FINAL: (0|-?[1-9][0-9]{0,9})",
        "writer": "Solve the math problem. Check any supplied work against the question. Return the integer as FINAL: <integer>.",
        "drafters": {
            "two_pass": "Work out a short private draft for your final answer. Include arithmetic and a tentative result.",
            "consult": "Work as a read-only advisor to another solver. Include arithmetic and a tentative result.",
        },
    },
    "commonsenseqa": {
        "grammar": 'root ::= "FINAL: " [1-5]',
        "answer_pattern": r"FINAL: ([1-5])",
        "writer": "Answer the commonsense question. Check any supplied work against the choices. Return the choice number as FINAL: <number>.",
        "drafters": {
            "two_pass": "Work out a short private draft for your final answer. Include a brief justification and a tentative choice number.",
            "consult": "Work as a read-only advisor to another solver. Include a brief justification and a tentative choice number.",
        },
    },
}


def select_commonsense(rows, limit):
    by_id = {}
    for row in rows:
        identity = paired.text_digest(COMMONSENSE_PREFIX + row["id"])
        if identity in by_id:
            raise ValueError("Duplicate CommonsenseQA question ID")
        by_id[identity] = row
    if not 0 < limit <= len(by_id):
        raise ValueError("Pinned CommonsenseQA selection is incomplete")
    selected = []
    for identity in sorted(by_id)[:limit]:
        row = by_id[identity]
        question = row["question"]
        choices = question["choices"]
        labels = [choice["label"] for choice in choices]
        if len(labels) != 5 or set(labels) != set("ABCDE") or row["answerKey"] not in labels:
            raise ValueError("Invalid CommonsenseQA choices or answer key")
        options = "\n".join(f"{i}. {choice['text']}" for i, choice in enumerate(choices, 1))
        selected.append((identity, f"{question['stem']}\n\n{options}", str(labels.index(row["answerKey"]) + 1)))
    return selected


def equalize(prompts, pad, end_marker):
    """Insert newline tokens before the final user end marker."""
    length = max(map(len, prompts))
    result = []
    for tokens in prompts:
        index = len(tokens) - 1 - tokens[::-1].index(end_marker)
        result.append(tokens[:index] + [pad] * (length - len(tokens)) + tokens[index:])
    return tuple(result)


def final_answer(text, stop_type, protocol=PROTOCOLS["gsm8k"]):
    match = re.fullmatch(protocol["answer_pattern"], text)
    return match[1] if stop_type == "eos" and match else None


def run_task(runner, question, expected, order, budget=paired.ROOT_CAP, *,
             protocol=PROTOCOLS["gsm8k"], calls=None, timing=None):
    if calls is None:
        calls = {arm: [] for arm in ARMS}
    if timing is None:
        timing = {arm: 0 for arm in ARMS}
    problem = f"Problem:\n{question}"
    pair_order = [arm for arm in order if arm in TWO_PASS]
    [pad] = runner.tokenize("\n")
    [end_marker] = runner.tokenize("<|im_end|>")

    def prepare(arm, system, content):
        started = perf_counter_ns()
        tokens = runner.tokenize(paired.prompt(system, content))
        timing[arm] += perf_counter_ns() - started
        return tokens

    def dispatch(arm, role, tokens, limit, pad_tokens=0):
        spent = sum(row["total_tokens"] for row in calls[arm])
        if not 0 < limit <= budget - spent - len(tokens):
            raise ValueError("Attempt exceeds root token reservation")
        started = perf_counter_ns()
        options = {"ignore_eos": True} if role == "draft" else {"grammar": protocol["grammar"]}
        response = runner.complete(tokens, limit, **options)
        timing[arm] += perf_counter_ns() - started
        entry = paired.receipt(response, tokens, limit)
        calls[arm].append(dict(entry, role=role, prompt_tokens_sha256=data.digest(tokens),
                               padding_tokens=pad_tokens))
        if role == "draft" and (entry["generated_tokens"] != limit or entry["stop_type"] != "limit"):
            raise ValueError("The draft did not spend its matched generation allowance")
        return response["content"], entry["stop_type"]

    drafts = [prepare(arm, protocol["drafters"][arm], problem) for arm in pair_order]
    aligned_drafts = equalize(drafts, pad, end_marker)
    writer = protocol["writer"]
    finals = {"direct": prepare("direct", writer, problem)}
    limits = {"direct": min(FINAL_CAP, budget - len(finals["direct"]))}
    final_padding = {"direct": 0}
    draft_spend = len(aligned_drafts[0]) + DRAFT_CAP
    if draft_spend <= budget:
        notes = {}
        for arm, raw, aligned in zip(pair_order, drafts, aligned_drafts):
            notes[arm], _ = dispatch(arm, "draft", aligned, DRAFT_CAP, len(aligned) - len(raw))
        tokens = [prepare(arm, writer, f"{problem}\n\nWork note (may be wrong):\n{notes[arm].strip()}")
                  for arm in pair_order]
        aligned_finals = equalize(tokens, pad, end_marker)
        limit = min(FINAL_CAP, budget - draft_spend - len(aligned_finals[0]))
        for arm, raw, aligned in zip(pair_order, tokens, aligned_finals):
            finals[arm], limits[arm] = aligned, limit
            final_padding[arm] = len(aligned) - len(raw)

    outcomes = {}
    for arm in order:
        answer, status = None, "budget_blocked"
        if limits.get(arm, 0) > 0:
            completion, stop = dispatch(arm, "final", finals[arm], limits[arm], final_padding[arm])
            answer = final_answer(completion, stop, protocol)
            status = "invalid_final" if answer is None else "accepted" if answer == expected else "wrong"
        outcomes[arm] = {
            "answer": answer, "status": status, "accepted": status == "accepted",
            "calls": calls[arm], "total_tokens": sum(call["total_tokens"] for call in calls[arm]),
        }
    return outcomes


def matching_metrics(rows):
    deltas = []
    completed, reduced, padded = 0, 0, 0
    for row in rows:
        left, right = (row[arm] for arm in TWO_PASS)
        for a, b in zip(left["calls"], right["calls"], strict=True):
            fields = ("role", "prompt_tokens", "completion_limit")
            if any(a[field] != b[field] for field in fields):
                raise ValueError("Unmatched two-pass token allocation")
            if a["role"] == "draft" and a["generated_tokens"] != b["generated_tokens"]:
                raise ValueError("Unmatched two-pass draft generation")
        completed += len(left["calls"]) == 2
        reduced += len(left["calls"]) == 2 and left["calls"][-1]["completion_limit"] < FINAL_CAP
        padded += sum(call["padding_tokens"] for arm in (left, right) for call in arm["calls"])
        deltas.append(right["total_tokens"] - left["total_tokens"])
    return {
        "matched_allocation_tasks": len(deltas), "both_finals_dispatched": completed,
        "reduced_final_allowance_tasks": reduced, "padding_tokens_across_arms": padded,
        "equal_realized_tokens_tasks": deltas.count(0),
        "max_absolute_realized_difference": max(map(abs, deltas)),
        "mean_absolute_realized_difference": evaluate.ratio(sum(map(abs, deltas)), len(deltas)),
    }


def execute(selected, runner, folder, protocol):
    rows, timings = [], []
    with (folder / "observations.jsonl").open("xb") as journal:
        for index, (identity, question, expected) in enumerate(selected):
            order = ORDERS[index % len(ORDERS)]
            calls = {arm: [] for arm in ARMS}
            timing = {arm: 0 for arm in ARMS}
            try:
                outcome = run_task(runner, question, expected, order, protocol=protocol, calls=calls, timing=timing)
            except (OSError, ValueError, http.client.HTTPException):
                partial = {"id": identity, "incomplete": True, "settled_calls": calls}
                journal.write(json.dumps(partial, sort_keys=True).encode("utf-8") + b"\n")
                journal.flush()
                raise
            row = {"id": identity, "order": order, "expected_final": expected, **outcome}
            rows.append(row)
            timings.append({"id": identity, "arm_ns": timing})
            journal.write(json.dumps(row, sort_keys=True).encode("utf-8") + b"\n")
            journal.flush()
            print(f"Completed task {index + 1}/{len(selected)}", flush=True)
    return rows, timings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--server", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--suite", choices=tuple(PROTOCOLS), default="gsm8k")
    args = parser.parse_args()
    try:
        sources = (Path(__file__), Path(paired.__file__))
        code = {path.name: paired.file_digest(path) for path in sources}
        manifest = json.loads(paired.MANIFEST.read_bytes())
        manifest.update(json.loads(paired.CONFIRMATION.read_bytes()))
        overlay = COMMONSENSE_MANIFEST if args.suite == "commonsenseqa" else MANIFEST
        manifest.update(json.loads(overlay.read_bytes()))
        protocol = PROTOCOLS[args.suite]
        paired.verify_input(args.dataset, manifest["dataset"])
        paired.verify_input(args.model, manifest["model"])
        selection = manifest["selection"]
        dataset = [json.loads(line) for line in args.dataset.read_bytes().splitlines()]
        if args.suite == "commonsenseqa":
            selected = select_commonsense(dataset, selection["count"])
        else:
            selected = paired.select(dataset, selection["count"], selection["offset"])
        membership = paired.text_digest("\n".join(row[0] for row in selected) + "\n")
        if membership != selection["sha256"]:
            raise ValueError("Public task selection does not match the pinned manifest")
        args.output_dir.mkdir(parents=True, exist_ok=False)
        with paired.local_server(args.server.resolve(), args.model.resolve(), manifest["runner"],
                                 args.output_dir / "runner.log") as (runner, identity):
            rows, timings = execute(selected, runner, args.output_dir, protocol)
        report = {
            "schema": "autoresearch.cognitive.constrained-delegation.v1",
            "suite": args.suite,
            "manifest_sha256": data.digest(manifest), "selection_sha256": membership, "code_sha256": code,
            "observations_sha256": paired.file_digest(args.output_dir / "observations.jsonl"),
            "primary_consult_vs_two_pass": paired.analyze(rows, TWO_PASS),
            "descriptive_two_pass_vs_direct": paired.analyze(rows, ("direct", "two_pass")),
            "token_matching": matching_metrics(rows),
            "protocol": {
                "root_cap": paired.ROOT_CAP, "draft_tokens": DRAFT_CAP, "final_cap": FINAL_CAP,
                **protocol, "seed": paired.SEED,
            },
            "runtime": dict(identity, options=paired.SERVER_OPTIONS, device="cpu", provider_calls=0,
                            provider_usd=0, infrastructure_usd=None),
        }
        (args.output_dir / "manifest.json").write_bytes(data.encode(manifest))
        (args.output_dir / "timings.json").write_bytes(data.encode(timings))
        (args.output_dir / "report.json").write_bytes(data.encode(report))
    except (OSError, ValueError, subprocess.SubprocessError, http.client.HTTPException) as error:
        parser.exit(1, f"{error}\n")
    print(args.output_dir / "report.json")


if __name__ == "__main__":
    main()
