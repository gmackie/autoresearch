"""Local confirmation experiments with separate fixtures and case-level oracles."""

import os
from pathlib import Path
import subprocess
import tempfile

from . import data, evaluate


def fixtures():
    delegation = []
    for group, values in (
        ("inventory", (3, 7, 8)), ("finance", (8, 1, 12)), ("telemetry", (4, 9, 1)),
        ("release", (6, 6, 2)), ("storage", (8, 3, 7)), ("scheduling", (9, 4, 10)),
    ):
        for index, (target, hint, budget) in enumerate(((2, 2, 32), (1, 0, 48), (0, 0, 24), (2, None, 18))):
            sections = []
            for slot, value in enumerate(values):
                key = f"{group}-{slot}"
                notes = "pending owner review before next scan " * (slot + 1)
                sections.append(f"{key}\n{notes.strip()}\nvalue={value}\n")
            delegation.append({
                "id": f"{group}/{index}", "group": group, "split": "confirmation",
                "sections": sections, "target": f"{group}-{target}", "hint": hint,
                "budget": budget, "expected": values[target],
            })
    base = ["quota_a=6", "quota_b=8", "mode=on"]
    merge = []
    for group, changes, expected in (
        ("textual", ((0, "quota_a=9"), (0, "quota_a=10")), "textual"),
        ("semantic", ((0, "quota_a=12"), (1, "quota_b=14")), "semantic"),
        ("shared", ((0, "quota_a=9"), (0, "quota_a=9")), "clean"),
        ("disjoint", ((0, "quota_a=7"), (2, "mode=off")), "clean"),
        ("adjacent", ((0, "quota_a=7"), (1, "quota_b=9")), "clean"),
        ("malformed", ((0, "quota_a=oops"), (2, "mode=off")), "semantic"),
    ):
        merge.append({
            "id": group, "group": group, "split": "confirmation", "base": base,
            "edits": [{index: line} for index, line in changes], "expected": expected,
        })
    merge.append({
        "id": "separated-quota", "group": "separated-quota", "split": "confirmation",
        "base": ["quota_a=6", "mode=on", "quota_b=8"],
        "edits": [{0: "quota_a=12"}, {2: "quota_b=14"}], "expected": "semantic",
    })

    tokens = []
    for index, (group, scope, context, writer) in enumerate((
        ("catalog", 1, 1, 230), ("router", 1, 3, 460), ("planner", 2, 2, 430),
        ("schema", 2, 3, 480), ("diagnostic", 3, 2, 510), ("archive", 3, 3, 570),
    )):
        for variant, budget in enumerate((525, 850, 1000, 1500, 1800)):
            family = f"transfer-{group}"
            tokens.append({
                "id": f"{family}/{variant}", "group": family, "split": "confirmation",
                "features": {"scope": scope, "context": context, "budget": budget,
                             "coupling": index % 3, "independent": variant != 4},
                "writer_units": writer - 15 * variant, "consult_units": 165 + index * 5,
                "verify_first": (variant + index) % 3 == 0,
                "verify_retry": variant != 1,
            })
    return {"delegation": delegation, "merge": merge, "tokens": tokens}


def execute_route(case):
    sections = tuple(section.split() for section in case["sections"])
    target = case["target"]
    scan_cap = sum(map(len, sections))
    runs = {}
    for strategy in data.STRATEGIES:
        consult = strategy == "consult"
        hint = case["hint"] if consult else None
        # The first consultation uses a read-only preflight index entry. A stale
        # entry causes a retry against the original input, with the same writer.
        planning_units = 3 if consult else 0
        if hint is None:
            scopes = [(sections, planning_units)]
        else:
            scopes = [((sections[hint],), planning_units), (sections, 0)]
        writer_units = consult_units = attempts = 0
        answer = None
        status = "blocked"
        for candidates, overhead in scopes:
            reserve = scan_cap if candidates is sections else sum(map(len, candidates))
            if reserve + overhead > case["budget"] - writer_units - consult_units:
                status = "budget_exhausted" if attempts else "blocked"
                break
            attempts += 1
            consult_units += overhead
            for section in candidates:
                writer_units += len(section)
                if section[0] == target:
                    answer = int(section[-1].removeprefix("value="))
                    break
            if answer is not None:
                status = "answered"
                break
            status = "rejected"
        accepted = status == "answered" and answer == case["expected"]
        if status == "answered":
            status = "accepted" if accepted else "rejected"
        runs[strategy] = {
            "attempts": attempts, "status": status, "accepted": accepted, "answer": answer,
            "writer_units": writer_units, "consult_units": consult_units, "units": writer_units + consult_units,
        }
    return {"id": case["id"], "group": case["group"], "runs": runs, "expected": case["expected"]}


def valid_config(contents):
    lines = [line.split("=", 1) for line in contents.splitlines()]
    if len(lines) != 3 or any(len(line) != 2 for line in lines):
        return False
    config = dict(lines)
    if set(config) != {"quota_a", "quota_b", "mode"} or config["mode"] not in ("on", "off"):
        return False
    try:
        quotas = [int(config[key]) for key in ("quota_a", "quota_b")]
    except ValueError:
        return False
    return min(quotas) >= 0 and sum(quotas) <= 24


def check_merge(case):
    """Use Git's textual engine on scratch files, then run an independent config check."""
    base = case["base"]
    left, right = case["edits"]
    rendered_sides = []
    for edits in (left, right):
        lines = base.copy()
        for index, line in edits.items():
            lines[int(index)] = line
        rendered_sides.append(lines)

    textual = any(left[index] != right[index] for index in left.keys() & right.keys())
    combined = dict(enumerate(base)) | {int(i): line for i, line in left.items()} | {
        int(i): line for i, line in right.items()
    }
    fixture_label = "textual" if textual else "clean" if valid_config("\n".join(combined.values())) else "semantic"

    with tempfile.TemporaryDirectory() as directory:
        for name, lines in zip(("left", "base", "right"), (rendered_sides[0], base, rendered_sides[1])):
            (Path(directory) / name).write_text("\n".join(lines) + "\n", encoding="utf-8")
        result = subprocess.run(
            ["git", "-c", "merge.conflictStyle=merge", "merge-file", "--stdout", "left", "base", "right"],
            cwd=directory, capture_output=True, text=True, encoding="utf-8", timeout=10,
            env={**os.environ, "LC_ALL": "C", "GIT_CONFIG_NOSYSTEM": "1",
                 "GIT_CONFIG_GLOBAL": os.devnull},
        )
    # For these bounded fixtures at most two conflict blocks are possible.
    if result.returncode not in (0, 1, 2) or result.stderr:
        raise ValueError(f"git merge-file failed for {case['id']}: {result.stderr.strip()}")
    git_label = ("textual" if result.returncode else
                 "clean" if valid_config(result.stdout) else "semantic")
    return {
        "id": case["id"], "group": case["group"], "fixture_label": fixture_label,
        "git_label": git_label, "expected_fixture_label": case["expected"],
        "git_config_valid": valid_config(result.stdout) if result.returncode == 0 else None,
    }


def score_token_transfer(cases):
    roots, merges = data.build()
    data.check_manifest(roots, merges)
    model = evaluate.fit(data.partition(roots)[0], data.partition(merges)[0])
    rows = []
    for case in cases:
        features = case["features"]
        for strategy in data.STRATEGIES:
            consult = strategy == "consult"
            writer = case["writer_units"] - (65 if consult else 0)
            side = case["consult_units"] if consult else 0
            outcome = data.simulate(features, strategy, [
                (writer, side, case["verify_first"]), (writer - 40, side, case["verify_retry"]),
            ])
            if outcome is not None:
                rows.append({
                    "id": case["id"], "group": case["group"], "strategy": strategy,
                    "actual_tokens": evaluate.spend(outcome), "status": outcome["status"],
                    "predictions": {
                        "constant": model["attempts"][strategy]["overall"],
                        "fitted": evaluate.predict_attempt(model, features, strategy),
                    },
                })
    metrics = {key: evaluate.token_errors(rows, key) for key in ("constant", "fitted")}
    return metrics, rows


def run(cases):
    delegation = [execute_route(case) for case in cases["delegation"]]
    merge = [check_merge(case) for case in cases["merge"]]
    token_metrics, tokens = score_token_transfer(cases["tokens"])
    routing = {}
    for role, strategy in (("baseline", "solo"), ("candidate", "consult")):
        runs = [row["runs"][strategy] for row in delegation]
        accepted = sum(row["accepted"] for row in runs)
        units = sum(row["units"] for row in runs)
        routing[role] = {
            "roots": len(runs), "accepted": accepted, "observed_units": units,
            "consult_units": sum(row["consult_units"] for row in runs),
            "blocked": sum(row["status"] == "blocked" for row in runs),
            "budget_exhausted": sum(row["status"] == "budget_exhausted" for row in runs),
            "rejected": sum(row["status"] == "rejected" for row in runs),
            "units_per_accepted": evaluate.ratio(units, accepted),
        }
    merge_metrics = {}
    for role, field in (("baseline", "fixture_label"), ("candidate", "git_label")):
        merge_metrics[role] = {
            "cases": len(merge),
            "agrees_with_authored_semantics": sum(row[field] == row["expected_fixture_label"] for row in merge),
            "label_counts": {label: sum(row[field] == label for row in merge)
                             for label in ("clean", "textual", "semantic")},
        }
    merge_metrics["disagreements"] = sum(row["fixture_label"] != row["git_label"] for row in merge)
    metrics = {"delegation": routing, "merge": merge_metrics,
               "tokens": {"baseline": token_metrics["constant"], "candidate": token_metrics["fitted"]}}
    return {"delegation": delegation, "merge": merge, "tokens": tokens}, metrics
