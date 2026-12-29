"""Search pinned Python histories for runtime regressions introduced by clean merges."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from xml.etree import ElementTree

from . import data

MANIFEST = Path(__file__).with_name("clean_runtime_manifest.json")
ROLES = ("base", "left", "right")
TEST_PATH = re.compile(r"(^|/)(tests?/|test_[^/]*\.py$|[^/]*_test\.py$|tests?\.py$|conftest\.py$)")
GIT_ENV = {"PATH": os.environ.get("PATH", ""), "LC_ALL": "C",
           "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull}


def git(repo, *args, check=True):
    result = subprocess.run(["git", "-C", str(repo), *args], env=GIT_ENV, capture_output=True, timeout=120)
    if check and result.returncode:
        raise ValueError(f"git {args[0]} failed: {result.stderr.decode(errors='replace')[-2000:]}")
    return result


def text(repo, *args):
    return git(repo, *args).stdout.decode().strip()


def is_source(path):
    return path.endswith(".py") and not TEST_PATH.search(path) and not path.startswith(("docs/", "setup."))


def candidates(repo, head):
    """Yield two-sided source merges reachable from the pinned head, oldest first."""
    log = text(repo, "log", "--reverse", "--topo-order", "--merges", "--min-parents=2",
               "--max-parents=2", "--format=%H %P", head)
    for line in log.splitlines():
        merge, left, right = line.split()
        bases = text(repo, "merge-base", "--all", left, right).split()
        if len(bases) != 1 or bases[0] in (left, right):
            continue
        sides = [[path for path in text(repo, "diff", "--name-only", bases[0], side).splitlines()
                  if is_source(path)] for side in (left, right)]
        if all(sides):
            yield {"merge": merge, "base": bases[0], "left": left, "right": right,
                   "shared_source_paths": sorted(set(sides[0]) & set(sides[1]))}


def replay(repo, case):
    result = git(repo, "merge-tree", "--write-tree", f"--merge-base={case['base']}",
                 case["left"], case["right"], check=False)
    if result.returncode == 1:
        return None
    if result.returncode:
        raise ValueError(f"Git replay failed: {result.stderr.decode(errors='replace')}")
    return result.stdout.decode().strip()


def classify(junit):
    """Map test ids to passed/failed/skipped, keeping collection errors apart from test failures."""
    outcomes, broken = {}, set()
    for node in ElementTree.parse(junit).getroot().iter("testcase"):
        name = f"{node.get('classname', '')}::{node.get('name', '')}"
        kinds = {child.tag for child in node}
        if "error" in kinds:
            broken.add(name)
        else:
            outcomes[name] = ("failed" if "failure" in kinds else
                              "skipped" if "skipped" in kinds else "passed")
    return {"tests": outcomes, "errors": sorted(broken)}


class Runner:
    def __init__(self, python, work):
        if sys.platform != "darwin":
            raise ValueError("Historical test execution requires the macOS Seatbelt isolation path")
        self.python = str(Path(python).absolute())
        self.work = work.resolve()
        self.cache = {}
        self.profile = ("(version 1)(allow default)(deny network*)(deny file-write*)"
                        f"(allow file-write* (subpath {json.dumps(str(self.work))}) (literal \"/dev/null\"))"
                        "(deny file-read* (subpath \"/Users\"))")

    def sandboxed(self, args, folder, timeout):
        env = {"PATH": "/usr/bin:/bin", "HOME": str(folder), "TMPDIR": str(folder), "TZ": "UTC",
               "PYTHONHASHSEED": "0", "PYTHONDONTWRITEBYTECODE": "1", "LC_ALL": "en_US.UTF-8",
               "PYTHONPATH": os.pathsep.join([str(folder / "tree/src"), str(folder / "tree")])}
        return subprocess.run(["/usr/bin/sandbox-exec", "-p", self.profile, self.python, *args],
                              cwd=folder / "tree", env=env, capture_output=True, timeout=timeout)

    def verify_isolation(self):
        with tempfile.TemporaryDirectory() as outside, tempfile.TemporaryDirectory(dir=self.work) as temp:
            folder = Path(temp)
            (folder / "tree").mkdir()
            probe = ("import os,socket,sys\n"
                     "def denied(f):\n try: f()\n except PermissionError: return True\n return False\n"
                     "ok = denied(lambda: open(sys.argv[1], 'w')) and denied(lambda: os.listdir('/Users'))\n"
                     "ok = ok and denied(lambda: socket.create_connection(('1.1.1.1', 53), 2))\n"
                     "sys.exit(0 if ok else 1)\n")
            if self.sandboxed(["-c", probe, str(Path(outside) / "canary")], folder, 30).returncode:
                raise ValueError("Test sandbox did not deny external access")

    def extract(self, repo, tree, target):
        with tarfile.open(fileobj=BytesIO(git(repo, "archive", tree).stdout)) as archive:
            archive.extractall(target, filter="data")

    def run(self, repo, tree, tests_from=None):
        """Run one tree's suite, optionally swapping in another tree's test files."""
        key = (str(repo), tree, tests_from)
        if key in self.cache:
            return self.cache[key]
        with tempfile.TemporaryDirectory(dir=self.work) as temp:
            folder = Path(temp)
            target = folder / "tree"
            self.extract(repo, tree, target)
            if tests_from:
                donor = folder / "donor"
                self.extract(repo, tests_from, donor)
                for path in sorted(target.rglob("*")):
                    if path.is_file() and TEST_PATH.search(path.relative_to(target).as_posix()):
                        path.unlink()
                for path in sorted(donor.rglob("*")):
                    relative = path.relative_to(donor)
                    if path.is_file() and TEST_PATH.search(relative.as_posix()):
                        (target / relative).parent.mkdir(parents=True, exist_ok=True)
                        shutil.copyfile(path, target / relative)
            (folder / "pytest.ini").write_text("[pytest]\npython_files = test*.py *_test.py\n")
            try:
                ran = self.sandboxed(
                    ["-m", "pytest", "-q", "-c", str(folder / "pytest.ini"), "--rootdir", str(target),
                     "-p", "no:cacheprovider", "--continue-on-collection-errors", "--timeout=180",
                     "--hypothesis-seed=0", f"--junitxml={folder / 'junit.xml'}", "."], folder, 1800)
            except subprocess.TimeoutExpired:
                result = {"tests": {}, "errors": [], "status": "suite_timeout"}
            else:
                if (folder / "junit.xml").exists():
                    result = {**classify(folder / "junit.xml"), "status": "ran"}
                else:
                    result = {"tests": {}, "errors": [], "status": f"no_report_{ran.returncode}"}
        self.cache[key] = result
        return result


def judge(merged, own, transplanted):
    """Split the merged tree's failing tests into strict, weaker and unattributed groups."""
    strict, weak, other = [], [], []
    for name, outcome in sorted(merged["tests"].items()):
        if outcome != "failed":
            continue
        parents = [own[role]["tests"].get(name) for role in ("left", "right")]
        if all(transplanted[role]["tests"].get(name) == "passed" for role in ROLES):
            strict.append(name)
        elif ("passed" in parents and "failed" not in parents
              and own["base"]["tests"].get(name) != "failed"):
            weak.append(name)
        else:
            other.append(name)
    return {"strict": strict, "weak": weak, "unattributed": other}


def assess(runner, repo, case):
    tree = replay(repo, case)
    row = {**case, "replay_tree": tree,
           "published_tree": text(repo, "rev-parse", case["merge"] + "^{tree}")}
    if tree is None:
        return {**row, "status": "textual_conflict"}
    merged = runner.run(repo, tree)
    counts = {kind: list(merged["tests"].values()).count(kind) for kind in ("passed", "failed", "skipped")}
    row.update(counts=counts, collection_errors=merged["errors"])
    ran = counts["passed"] or counts["failed"]
    if ran and not counts["failed"] and not merged["errors"]:
        return {**row, "status": "tests_pass"}
    own = {role: runner.run(repo, case[role]) for role in ROLES}
    # Errors that no revision shows are a merge-only build or setup failure, not a runtime one.
    inherited = set().union(*(own[role]["errors"] for role in ROLES))
    row["merge_only_errors"] = sorted(set(merged["errors"]) - inherited)
    if counts["failed"]:
        transplanted = {role: runner.run(repo, case[role], tests_from=tree) for role in ROLES}
        row.update(judge(merged, own, transplanted))
    if row.get("strict"):
        row["status"] = "strict_regression"
    elif row.get("weak"):
        row["status"] = "weak_signal"
    elif row["merge_only_errors"]:
        row["status"] = "merge_only_setup_error"
    elif not ran:
        row.update(status="not_evaluable", run_status=merged["status"])
    else:
        row["status"] = "inherited_failures"
    return row


def checkpointed(path, compute):
    """Reuse a finished row so an interrupted search can continue."""
    if path.exists():
        return json.loads(path.read_bytes())
    row = compute()
    partial = path.with_suffix(".partial")
    partial.write_bytes(data.encode(row))
    partial.replace(path)
    return row


def evaluate(inputs, manifest, runner, workers, checkpoints):
    rows = []
    for spec in manifest["repositories"]:
        repo = inputs / f"{spec['name']}.git"
        cases = list(candidates(repo, spec["head"]))
        with ThreadPoolExecutor(workers) as pool:
            def one(case):
                return checkpointed(checkpoints / f"{spec['name']}-{case['merge']}.json",
                                    lambda: assess(runner, repo, case))

            for row in pool.map(one, cases):
                rows.append({"repository": spec["name"], **row})
                print(f"{spec['name']} {row['merge'][:10]} {row['status']}", file=sys.stderr, flush=True)
    return rows


def summarize(rows):
    summary = {}
    for row in rows:
        statuses = summary.setdefault(row["repository"], {})
        statuses[row["status"]] = statuses.get(row["status"], 0) + 1
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs-dir", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--python", required=True, help="interpreter with the manifest's test packages")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--resume", action="store_true", help="continue an interrupted run with the same inputs")
    args = parser.parse_args()
    if args.output_dir.exists() and not args.resume:
        parser.exit(1, f"Output directory already exists: {args.output_dir}\n")
    manifest = json.loads(MANIFEST.read_bytes())
    probe = ("import importlib.metadata as m,json,sys;"
             "print(json.dumps(['%d.%d' % sys.version_info[:2], {n: m.version(n) for n in sys.argv[1:]}]))")
    names = sorted(set().union(*manifest["interpreters"].values()))
    listing = subprocess.run([args.python, "-I", "-c", probe, *names], check=True, capture_output=True, text=True)
    version, packages = json.loads(listing.stdout)
    if manifest["interpreters"].get(version) != packages:
        parser.exit(1, f"Test interpreter differs from the manifest: {listing.stdout}")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    source_sha256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    checkpoints = args.output_dir / "rows" / f"{version}-{data.digest(manifest)[:12]}-{source_sha256[:12]}"
    checkpoints.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output_dir) as work:
        runner = Runner(args.python, Path(work))
        runner.verify_isolation()
        rows = evaluate(args.inputs_dir.resolve(), manifest, runner, args.workers, checkpoints)
    observations = data.encode(rows)
    report = {"schema": "autoresearch.cognitive.clean-runtime.v1", "device": "cpu", "python": version,
              "manifest_sha256": data.digest(manifest),
              "source_sha256": source_sha256,
              "observations_sha256": hashlib.sha256(observations).hexdigest(),
              "summary": summarize(rows)}
    (args.output_dir / "observations.json").write_bytes(observations)
    (args.output_dir / "report.json").write_bytes(data.encode(report))
    print(args.output_dir / "report.json")


if __name__ == "__main__":
    main()
