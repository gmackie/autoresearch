"""Replay and score the public SCAM 2023 Euler merge fixtures on a CPU."""

import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

from . import data, external


MANIFEST = Path(__file__).with_name("semantic_merge_manifest.json")
MEMBER = re.compile(
    r"merge-validation-paper-data/mutants-eulerone-cross-sample/(\d+-\d+)/([oabm])"
    r"/src/main/java/be/wxm/twm/eulerone/Main\.java"
)
ROLES = {"o": "base", "a": "left", "b": "right", "m": "published"}
INPUTS = [(start, maximum) for start in range(-12, 49) for maximum in range(start, 49)]
SMOKE = {(0, 0), (0, 1), (0, 3), (0, 5), (0, 10), (0, 20), (1, 10), (5, 20)}
STATEMENT = re.compile(
    r"[{};]|int (tal|summa) = -?[01];|return (summa|0);|summa \+= tal;|continue;"
    r"|for\(tal = start; (tal (?:<|<=|!=) max|false); tal\+\+\)"
    r"|for\(;; tal < max; tal\+\+\)"
    r"|(?:else )?if\s*\((?:false|tal\s*[+*/%\-]\s*-?\d+\s*(?:==|<=|>=)\s*-?\d+)\)"
)
METHOD = "public int count_multiples(int max, int start) {"


def transform(source, name):
    """Extract only the known arithmetic method and never run archived entry points."""
    prefix, marker, tail = source.partition(METHOD)
    if not marker or not tail.rstrip().endswith("}"):
        raise ValueError("Invalid SCAM arithmetic fixture")
    statements = [line.strip() for line in tail.rstrip()[:-1].splitlines() if line.strip()]
    if not statements or any(not STATEMENT.fullmatch(line) for line in statements):
        raise ValueError("Unexpected statement in SCAM arithmetic fixture")
    return f"class {name} {{ static int score(int max, int start) {{\n" + "\n".join(statements) + "\n}\n"


def load(path, expected):
    external.verify(path, expected)
    cases = {}
    with tarfile.open(path, "r:gz") as archive:
        for member in archive:
            match = MEMBER.fullmatch(member.name)
            if not match:
                continue
            identity, role = match.groups()
            case = cases.setdefault(identity, {})
            if not member.isfile() or member.size > 4096 or ROLES[role] in case:
                raise ValueError("Invalid SCAM fixture archive membership")
            case[ROLES[role]] = archive.extractfile(member).read().decode("utf-8")
    if len(cases) != expected["cases"] or any(set(case) != set(ROLES.values()) for case in cases.values()):
        raise ValueError("Incomplete SCAM fixture set")
    return cases


def merge(sources, folder):
    for role, filename in (("base", "base.java"), ("left", "left.java"), ("right", "right.java")):
        (folder / filename).write_bytes(sources[role].encode("utf-8"))
    result = subprocess.run(
        ["git", "-c", "merge.conflictStyle=merge", "merge-file", "--stdout", "left.java", "base.java", "right.java"],
        cwd=folder, capture_output=True, timeout=10,
        env={**os.environ, "LC_ALL": "C", "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull},
    )
    if result.stderr or not 0 <= result.returncode < 128:
        raise ValueError("Git could not replay a pinned SCAM fixture")
    return result.stdout.decode("utf-8") if result.returncode == 0 else None


def behavior(programs, folder):
    """Compile unique arithmetic methods, then run all valid methods in one JVM."""
    names = {f"V{i}": program for i, program in enumerate(sorted(programs))}
    for name, program in names.items():
        (folder / f"{name}.java").write_text(transform(program, name), encoding="utf-8")
    paths = [f"{name}.java" for name in names]
    classes = folder / "classes"
    classes.mkdir()
    javac = ["javac", "-J-Xmx384m", "-proc:none", "--release", "17", "-XDrawDiagnostics",
             "-Xmaxerrs", "2000", "-d", "classes"]
    rejected = set()
    while paths:
        compiled = subprocess.run([*javac, *paths], cwd=folder, capture_output=True, text=True, timeout=60)
        if compiled.returncode == 0:
            break
        failures = set(re.findall(r"^(V\d+\.java):\d+:\d+: compiler\.err\.", compiled.stderr, re.MULTILINE))
        if not failures or not failures <= set(paths):
            raise ValueError(f"Unexpected Java compiler failure: {compiled.stderr[:600]}")
        rejected.update(failures)
        paths = [path for path in paths if path not in failures]
    if not paths:
        raise ValueError("No compilable fixture programs")
    qualified = [Path(path).stem for path in paths]
    methods = ",".join(f"{name}::score" for name in qualified)
    driver = """
import java.util.function.IntBinaryOperator;
class Runner {
    public static void main(String[] args) {
        IntBinaryOperator[] methods = { METHODS };
        for (IntBinaryOperator method : methods) {
            StringBuilder row = new StringBuilder();
            for (int start = -12; start <= 48; start++) {
                for (int max = start; max <= 48; max++) {
                    try {
                        int value = method.applyAsInt(max, start);
                        row.append(value);
                    } catch (ArithmeticException ignored) {
                        row.append("arithmetic");
                    }
                    row.append(' ');
                }
            }
            System.out.println(row);
        }
    }
}
""".replace("METHODS", methods)
    (folder / "Runner.java").write_text(driver, encoding="utf-8")
    subprocess.run([*javac, "-classpath", "classes", "Runner.java"], cwd=folder, check=True,
                   capture_output=True, timeout=25)
    ran = subprocess.run(["java", "-Xmx192m", "-cp", "classes", "Runner"],
                         cwd=folder, check=True, capture_output=True, text=True, timeout=30)
    outputs = [line.split() for line in ran.stdout.splitlines()]
    if len(outputs) != len(paths) or any(len(row) != len(INPUTS) for row in outputs):
        raise ValueError("Incomplete fixture behavior receipt")
    return {**{names[Path(path).stem]: None for path in rejected},
            **{names[name]: row for name, row in zip(qualified, outputs, strict=True)}}


def violations(base, left, right, merged):
    return [name for name, required in (("left", left != base and merged != left),
                                        ("right", right != base and merged != right),
                                        ("agreement", left == right and merged != left)) if required]


def measure(sources, candidate, outputs, domain):
    invalid = [role for role in ("base", "left", "right") if outputs[sources[role]] is None]
    if invalid:
        return {"status": "parent_compile_failure", "invalid_parents": invalid}
    merged = outputs[candidate]
    if merged is None:
        return {"status": "merge_compile_failure"}
    base, left, right = (outputs[sources[role]] for role in ("base", "left", "right"))
    count, competing, smoke, first = 0, 0, False, None
    for (start, maximum), o, a, b, m in zip(domain, base, left, right, merged, strict=True):
        broken = violations(o, a, b, m)
        if not broken:
            continue
        count += 1
        competing += a != o and b != o and a != b
        smoke |= (start, maximum) in SMOKE
        if first is None:
            first = {"start": start, "max": maximum, "base": o, "left": a, "right": b, "merged": m,
                     "violations": broken}
    return {"status": "behavioral_conflict" if count else "bounded_clean",
            "violating_inputs": count, "competing_parent_inputs": competing,
            "first_witness": first, "smoke_witness": smoke}


def summarize(rows, candidate):
    statuses = Counter(row[candidate]["status"] for row in rows)
    return {**dict(statuses), "smoke_detected": sum(row[candidate].get("smoke_witness", False) for row in rows),
            "only_outside_smoke": sum(row[candidate]["status"] == "behavioral_conflict"
                                      and not row[candidate]["smoke_witness"] for row in rows),
            "conflicts_with_noncompeting_witness": sum(
                row[candidate].get("violating_inputs", 0) > row[candidate].get("competing_parent_inputs", 0)
                for row in rows)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    args = parser.parse_args()
    try:
        manifest = json.loads(MANIFEST.read_bytes())
        cases = load(args.archive, manifest["dataset"])
        with tempfile.TemporaryDirectory() as temporary:
            temp = Path(temporary).resolve()
            replays = {key: merge(case, temp) for key, case in sorted(cases.items())}
            programs = {source for case in cases.values() for source in case.values()}
            programs.update(source for source in replays.values() if source is not None)
            outputs = behavior(programs, temp)
        rows = []
        for key, replay in replays.items():
            source = cases[key]
            old = measure(source, source["published"], outputs, INPUTS)
            fresh = measure(source, replay, outputs, INPUTS) if replay is not None else {"status": "textual_conflict"}
            rows.append({"case": key, "same_candidate_bytes": replay == source["published"],
                         "published": old, "git_replay": fresh})
        observations = data.encode(rows)
        report = {
            "schema": "autoresearch.cognitive.semantic-merge.v1",
            "device": "cpu", "manifest_sha256": data.digest(manifest),
            "observations_sha256": hashlib.sha256(observations).hexdigest(),
            "code_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            "fixtures": len(rows), "unique_sources": len(programs), "inputs": len(INPUTS),
            "smoke_inputs": sorted(SMOKE), "replay_same_candidate_bytes": sum(row["same_candidate_bytes"] for row in rows),
            "same_outcome": sum(row["published"]["status"] == row["git_replay"]["status"] for row in rows),
            "published": summarize(rows, "published"), "git_replay": summarize(rows, "git_replay"),
        }
        args.output_dir.mkdir(parents=True, exist_ok=False)
        (args.output_dir / "observations.json").write_bytes(observations)
        (args.output_dir / "manifest.json").write_bytes(data.encode(manifest))
        (args.output_dir / "report.json").write_bytes(data.encode(report))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"{error}\n")
    print(args.output_dir / "report.json")


if __name__ == "__main__":
    main()
