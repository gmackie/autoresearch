"""Pinned public-dataset validation, with CPU-only methods and aggregate evidence."""

import argparse
from collections import Counter
from difflib import SequenceMatcher
import gzip
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
from urllib.request import Request, urlopen

from . import data, evaluate, external_retrieval, external_telemetry, suite_methods


MANIFEST = Path(__file__).with_name("external_manifest.json")
STOP_WORDS = set("a an and are as at be by can could do for from how i in is it me my of on or please should that the to use using want was what when where which will with would you your".split())


def verify(path, entry):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    if path.stat().st_size != entry["bytes"] or digest.hexdigest() != entry["sha256"]:
        raise ValueError(f"Public input checksum mismatch: {path.name}")


def acquire(folder, manifest, fetch):
    if fetch:
        folder.mkdir(parents=True, exist_ok=True)
    paths = {}
    for entry in manifest["inputs"]:
        path = folder / entry["name"]
        if fetch and not path.exists():
            request = Request(entry["url"], headers={"User-Agent": "autoresearch-external-validation/1.0"})
            # Validate before publication. A broken download leaves no canonical input.
            with tempfile.TemporaryDirectory(dir=folder) as work:
                temporary = Path(work) / path.name
                with urlopen(request, timeout=45) as response, temporary.open("wb") as output:
                    remaining = entry["bytes"] + 1
                    while remaining:
                        block = response.read(min(remaining, 1024 * 1024))
                        if not block:
                            break
                        output.write(block)
                        remaining -= len(block)
                verify(temporary, entry)
                temporary.rename(path)
        verify(path, entry)
        paths[entry["name"]] = path
    return paths


def reconcile_lines(base, left, right):
    if left == right or right == base:
        return left
    if left == base:
        return right

    def edits(side):
        return [(start, end, side[a:b]) for op, start, end, a, b in
                SequenceMatcher(None, base, side, autojunk=False).get_opcodes() if op != "equal"]

    ours, theirs = edits(left), edits(right)
    for start, end, replacement in ours:
        for other_start, other_end, other_replacement in theirs:
            if (start, end, replacement) == (other_start, other_end, other_replacement):
                continue
            intersects = max(start, other_start) < min(end, other_end)
            insert_collision = (
                (start == end and other_start <= start <= other_end)
                or (other_start == other_end and start <= other_start <= end)
            )
            if intersects or insert_collision:
                return None
    combined = {(start, end, tuple(lines)) for start, end, lines in (*ours, *theirs)}
    result = base.copy()
    for start, end, lines in sorted(combined, reverse=True):
        result[start:end] = lines
    return result


def git_merge(base, left, right, directory):
    for name, lines in (("base", base), ("left", left), ("right", right)):
        (directory / name).write_bytes("".join(lines).encode("utf-8"))
    result = subprocess.run(
        ["git", "-c", "merge.conflictStyle=merge", "merge-file", "--stdout", "left", "base", "right"],
        cwd=directory, capture_output=True, timeout=10,
        env={**os.environ, "LC_ALL": "C", "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull},
    )
    if result.stderr or not 0 <= result.returncode < 128:
        raise ValueError("Git could not replay a pinned Java fixture")
    return result.returncode != 0


def mergers(path):
    observations = []
    with gzip.open(path, "rt", encoding="utf-8") as stream, tempfile.TemporaryDirectory() as temporary:
        for line in stream:
            row = json.loads(line)
            base, left, right = row["base"], row["side_a"], row["side_b"]
            candidate = reconcile_lines(base, left, right)
            observations.append({
                "id": row["id"], "group": row["repository"],
                "git_conflict": git_merge(base, left, right, Path(temporary)),
                "coordinate_conflict": candidate is None,
                "side_a_exact": row["answer"] == left,
                "candidate_exact": row["answer"] == candidate,
                "candidate_abstained": candidate is None,
            })
    count = len(observations)
    groups = len({row["group"] for row in observations})
    conflict_results = {
        "published_conflicts": count, "repositories": groups,
        "git_reproduced": sum(row["git_conflict"] for row in observations),
        "coordinate_rule_detected": sum(row["coordinate_conflict"] for row in observations),
    }
    reconcile = {
        "cases": count, "repositories": groups,
        "side_a_exact": sum(row["side_a_exact"] for row in observations),
        "side_a_exact_on_candidate_cases": sum(
            row["side_a_exact"] and not row["candidate_abstained"] for row in observations
        ),
        "candidate_exact": sum(row["candidate_exact"] for row in observations),
        "candidate_abstained": sum(row["candidate_abstained"] for row in observations),
    }
    return {"merge_textual": conflict_results, "reconcile": reconcile}, observations


def lines(path):
    return [json.loads(line) for line in path.read_bytes().splitlines()]


def select_tool(row, candidate):
    query = set().union(*(suite_methods.terms(message["content"]) for turn in row["question"]
                          for message in turn if message["role"] == "user")) - STOP_WORDS
    descriptions = {}
    for tool in row["function"]:
        name = tool["name"]
        key = suite_methods.terms(name) - STOP_WORDS
        if candidate:
            params = tool["parameters"].get("properties", {})
            described = suite_methods.terms(tool["description"] + " " + " ".join(params)) - STOP_WORDS
            descriptions[name] = 2 * len(key & query) + len((described - key) & query)
        else:
            descriptions[name] = len(key & query)
    best = sorted(descriptions, key=lambda name: (-descriptions[name], name))
    return best[0] if best and descriptions[best[0]] >= (2 if candidate else 1) else None


def tools(paths):
    expected = {row["id"]: set().union(*(set(answer) for answer in row["ground_truth"]))
                for row in lines(paths["bfcl-multiple-answers.jsonl"])}
    observations, metrics = [], {}
    for subset in ("multiple", "irrelevance"):
        cases = []
        for row in lines(paths[f"bfcl-{subset}.jsonl"]):
            targets = expected[row["id"]] if subset == "multiple" else {None}
            if len(targets) != 1:
                raise ValueError("Expected one BFCL target in each selected row")
            cases.append({
                "id": row["id"], "subset": subset, "expected": next(iter(targets)),
                "name_only": select_tool(row, False), "description": select_tool(row, True),
            })
        metrics[subset] = {
            "cases": len(cases),
            **{method: sum(row["expected"] == row[method] for row in cases)
               for method in ("name_only", "description")},
        }
        observations.extend(cases)
    return metrics, observations


def reject_constant(value):
    raise ValueError(f"Non-JSON constant: {value}")


def parse_json(raw, strict):
    try:
        if strict:
            json.loads(raw.decode("utf-8"), parse_constant=reject_constant)
        else:
            json.loads(raw)
    except (ValueError, RecursionError):
        return False
    return True


def syntax(path):
    observations = []
    with tarfile.open(path, "r:gz") as archive:
        for member in archive:
            name = Path(member.name)
            if not member.isfile() or name.parent.name != "test_parsing" or name.suffix != ".json":
                continue
            if name.name.startswith(("y_", "n_")):
                raw = archive.extractfile(member).read()
                observations.append({
                    "id": name.name, "valid": name.name.startswith("y_"),
                    "default": parse_json(raw, False), "utf8_strict": parse_json(raw, True),
                })
    observations.sort(key=lambda row: row["id"])
    return {
        "valid_cases": sum(row["valid"] for row in observations),
        "invalid_cases": sum(not row["valid"] for row in observations),
        **{method: {
            "false_accept": sum(row[method] and not row["valid"] for row in observations),
            "false_reject": sum(not row[method] and row["valid"] for row in observations),
        } for method in ("default", "utf8_strict")},
    }, observations


def run(paths, manifest):
    with tarfile.open(paths["scifact.tar.gz"], "r:gz") as archive:
        corpus = [json.loads(line) for line in archive.extractfile("data/corpus.jsonl")]
        claims = [json.loads(line) for line in archive.extractfile("data/claims_dev.jsonl")]
    metrics, observations = external_retrieval.score(corpus, claims)
    metrics["fleet"], timings = external_retrieval.fleet(corpus)
    merge_metrics, observations["java_conflicts"] = mergers(paths["java-test.jsonl.gz"])
    metrics.update(merge_metrics)
    telemetry, trace_observations = external_telemetry.score(
        [path for name, path in sorted(paths.items()) if name.startswith("traces-")]
    )
    metrics.update(telemetry)
    observations.update(trace_observations)
    metrics["tools"], observations["tools"] = tools(paths)
    metrics["ir_syntax"], observations["json_syntax"] = syntax(paths["json-test-suite.tar.gz"])
    verification = ("external.py", "external_retrieval.py", "external_telemetry.py", "data.py",
                    "evaluate.py", "portfolio.py", "suite_methods.py")
    report = {
        "schema": "autoresearch.cognitive.external-validation.v1",
        "manifest_sha256": data.digest(manifest), "observations_sha256": data.digest(observations),
        "code_sha256": {name: hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest()
                        for name in verification},
        "execution": {"device": "cpu", "provider_calls": 0, "provider_usd": 0},
        "metrics": metrics,
    }
    timings["observations_sha256"] = report["observations_sha256"]
    return {
        "manifest.json": manifest, "observations.json": observations,
        "fleet-profile.json": timings, "report.json": report,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--fetch", action="store_true", help="fetch missing files from pinned public sources")
    args = parser.parse_args()
    if args.output_dir.exists():
        parser.error("Use a fresh output directory")
    try:
        manifest = json.loads(MANIFEST.read_bytes())
        artifacts = run(acquire(args.data_dir, manifest, args.fetch), manifest)
        args.output_dir.mkdir(parents=True, exist_ok=False)
        for name, value in artifacts.items():
            (args.output_dir / name).write_bytes(data.encode(value))
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(args.output_dir / "report.json")


if __name__ == "__main__":
    main()
