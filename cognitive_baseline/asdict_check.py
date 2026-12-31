"""Compare default and all-fields attr.asdict calls on pinned attrs replays."""

import argparse
import json
from pathlib import Path
import subprocess
import tempfile

from . import clean_pulls, clean_runtime as runtime, data
from .method_screen import ATTRS_MANIFEST, ATTRS_PINS, clean_cases

PROBE = Path(__file__).with_name("asdict_probe.py").read_text()
EXAMPLES = {f"{kind}.{place}" for kind in ("plain", "proxy") for place in ("dict", "field", "list")}


def valid(result):
    """Accept only the two complete observations from the sandbox."""
    if not isinstance(result, dict) or set(result) != {"default", "filtered"}:
        return False
    for observation in result.values():
        if not isinstance(observation, dict) or set(observation) != {"kept", "fast"}:
            return False
        for names in observation.values():
            if not isinstance(names, list) or not all(isinstance(n, str) and n in EXAMPLES for n in names):
                return False
            if len(names) != len(set(names)):
                return False
    return True


def probe(runner, repo, revision):
    with tempfile.TemporaryDirectory(dir=runner.work) as directory:
        folder = Path(directory)
        runner.extract(repo, revision, folder / "tree")
        try:
            result = runner.sandboxed(["-c", PROBE], folder, 30)
        except subprocess.TimeoutExpired:
            return {"error": "timeout"}
        if result.returncode:
            return {"error": "probe_failed"}
        output = folder / "outcomes.json"
        if output.is_symlink() or not output.is_file() or output.stat().st_size > 4096:
            return {"error": "invalid_output"}
        try:
            observed = json.loads(output.read_bytes())
        except (ValueError, RecursionError):
            return {"error": "invalid_output"}
        return observed if valid(observed) else {"error": "invalid_output"}


def introduced(runs):
    """Compare within each revision. Both paths may have agreed on older behavior."""
    if not all(valid(runs.get(role)) for role in (*runtime.ROLES, "replay_tree")):
        return None
    differences = {role: set(result["default"]["kept"]) ^ set(result["filtered"]["kept"])
                   for role, result in runs.items()}
    return sorted(differences["replay_tree"] - differences["base"] - differences["left"] - differences["right"])


def evaluate(repo, cases, runner):
    revisions, rows = {}, []
    for case in cases:
        trees = {role: runtime.text(repo, "rev-parse", case[role] + "^{tree}") for role in runtime.ROLES}
        if trees["left"] == case["replay_tree"]:
            continue
        trees["replay_tree"] = case["replay_tree"]
        for tree in trees.values():
            if tree not in revisions:
                clean_pulls.wait_for_host()
                revisions[tree] = probe(runner, repo, tree)
        new = introduced({role: revisions[tree] for role, tree in trees.items()})
        rows.append({"pull": case["pull"], **trees, "new": new})
    return {"cases": rows, "revisions": revisions}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs-dir", required=True, type=Path)
    parser.add_argument("--python", required=True)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    spec, = json.loads(ATTRS_MANIFEST.read_bytes())["repositories"]
    pins = json.loads(ATTRS_PINS.read_bytes())["attrs"]
    repo = args.inputs_dir / "attrs.git"
    with tempfile.TemporaryDirectory(dir=args.output.parent) as work:
        runner = clean_pulls.SealedRunner(args.python, Path(work))
        runner.verify_isolation()
        report = evaluate(repo, clean_cases(repo, spec["head"], pins), runner)
    args.output.write_bytes(data.encode(report))
    rows, revisions = report["cases"], report["revisions"]
    for row in rows:
        if row["new"] is None or row["new"]:
            print(row["pull"], "unchecked" if row["new"] is None else row["new"])
    complete = [row for row in rows if row["new"] is not None]
    fast = sum(bool(revisions[row["replay_tree"]]["default"]["fast"]) for row in complete)
    print(f"{len(revisions)} distinct trees, {len(complete)}/{len(rows)} complete comparisons, "
          f"{fast}/{len(complete)} complete replays called _asdict_fast by default")


if __name__ == "__main__":
    main()
