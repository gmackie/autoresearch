"""Merge pinned pull request heads into a later main and search for runtime regressions."""

import argparse
from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor
import ctypes
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
from time import monotonic, sleep

from . import clean_runtime as runtime, data

HORIZON_DAYS = 90
MEMORY_KIB = 2 * 1024 * 1024
SUITE_SECONDS = 300
PINS = Path(__file__).with_name("clean_pulls_manifest.json")


class SealedRunner(runtime.Runner):
    """Deny-by-default sandbox, because unmerged pull request code is unreviewed."""

    def __init__(self, python, work, *, exclude_benchmarks=False):
        super().__init__(python, work)
        self.exclude_benchmarks = exclude_benchmarks
        probe = "import json,sys; print(json.dumps([sys.base_prefix, sys.prefix]))"
        found = subprocess.run([self.python, "-I", "-c", probe], check=True, capture_output=True, text=True)
        base, prefix = (Path(path).resolve() for path in json.loads(found.stdout))
        roots = [base, prefix, self.work]
        allowed = " ".join(f"(subpath {json.dumps(str(path))})" for path in roots)
        self.profile = (
            '(version 1)(deny default)(import "system.sb")'
            f"(allow process-fork)(allow process-exec {allowed})(allow signal (target same-sandbox))"
            "(allow file-read-metadata)(allow sysctl-read)(allow ipc-posix-sem)"
            f"(allow file-read* file-map-executable {allowed} (literal \"/\")"
            " (subpath \"/usr/share/zoneinfo\") (subpath \"/private/var/db/timezone\") (subpath \"/private/etc\"))"
            f"(allow file-write* (subpath {json.dumps(str(self.work))}) (literal \"/dev/null\"))"
            "(deny network*)")

    def sandboxed(self, args, folder, timeout):
        """Run in a new process group and stop it when it exceeds the memory or time limit."""
        deadline = monotonic() + min(timeout, SUITE_SECONDS)
        # Output goes to junit.xml, so discard the streams; a lingering grandchild cannot hold a pipe open.
        with subprocess.Popen(
            ["/usr/bin/sandbox-exec", "-p", self.profile, self.python, *args], cwd=folder / "tree",
            env=self.environment(folder), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, start_new_session=True,
        ) as process:
            try:
                while True:
                    try:
                        return subprocess.CompletedProcess(args, process.wait(timeout=1))
                    except subprocess.TimeoutExpired:
                        if monotonic() > deadline:
                            raise
                        if group_memory(process.pid) > MEMORY_KIB:
                            stop(process.pid)
            finally:
                stop(process.pid)

    def environment(self, folder):
        env = {"PATH": "/usr/bin:/bin", "HOME": str(folder), "TMPDIR": str(folder), "TZ": "UTC",
               "PYTHONHASHSEED": "0", "PYTHONDONTWRITEBYTECODE": "1", "LC_ALL": "en_US.UTF-8",
               "PYTHONPATH": os.pathsep.join([str(folder / "tree/src"), str(folder / "tree")])}
        if self.exclude_benchmarks:
            env["PYTEST_ADDOPTS"] = "--ignore=bench --ignore=benchmarks"
        return env

    def verify_isolation(self):
        super().verify_isolation()
        with tempfile.TemporaryDirectory() as outside, tempfile.TemporaryDirectory(dir=self.work) as temp:
            canary = Path(outside) / "canary"
            canary.write_text("x")
            (Path(temp) / "tree").mkdir()
            probe = "import sys\ntry: open(sys.argv[1]).read()\nexcept PermissionError: sys.exit(0)\nsys.exit(1)"
            if self.sandboxed(["-c", probe, str(canary)], Path(temp), 30).returncode:
                raise ValueError("Sealed sandbox read a file outside its work folder")


def footprint_kib(pid):
    """Physical footprint, which unlike resident size still counts compressed and swapped pages."""
    usage = (ctypes.c_uint64 * 40)()
    if ctypes.CDLL("/usr/lib/libproc.dylib").proc_pid_rusage(pid, 2, ctypes.byref(usage)):
        return 0  # The process exited between the listing and this call.
    return usage[9] // 1024  # rusage_info_v2: a 16-byte uuid, then ri_phys_footprint is the eighth counter.


def group_memory(group):
    listing = subprocess.run(["/bin/ps", "-Ao", "pgid=,pid="], capture_output=True, text=True, timeout=60)
    rows = (line.split() for line in listing.stdout.splitlines())
    return sum(footprint_kib(int(pid)) for pgid, pid in rows if int(pgid) == group)


def stop(group):
    try:
        os.killpg(group, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


def wait_for_host():
    """Start no new case while the shared machine is overloaded."""
    while os.getloadavg()[0] > 2 * os.cpu_count():
        sleep(30)


def mainline(repo, head):
    """Return first-parent commits of the pinned head with nondecreasing times, oldest first."""
    rows = runtime.text(repo, "log", "--first-parent", "--reverse", "--format=%H %ct", head).splitlines()
    commits, times, latest = [], [], 0
    for row in rows:
        commit, stamp = row.split()
        latest = max(latest, int(stamp))
        commits.append(commit)
        times.append(latest)
    return commits, times


def target(repo, commits, times, pull_head):
    """Newest main commit within the horizon that does not already contain the pull head."""
    stamp = int(runtime.text(repo, "show", "-s", "--format=%ct", pull_head))
    low, high = 0, bisect_right(times, stamp + HORIZON_DAYS * 86400)
    # Containment is monotonic along first parents, so bisect for the first commit that has the head.
    while low < high:
        middle = (low + high) // 2
        if runtime.git(repo, "merge-base", "--is-ancestor", pull_head, commits[middle], check=False).returncode:
            low = middle + 1
        else:
            high = middle
    return commits[low - 1] if low else None


def candidate(repo, commits, times, pull_head):
    """Return a two-sided source merge case, or the reason there is none."""
    main = target(repo, commits, times, pull_head)
    if main is None:
        return None, "no_main_commit"
    bases = runtime.git(repo, "merge-base", "--all", main, pull_head, check=False).stdout.decode().split()
    if len(bases) != 1 or bases[0] in (main, pull_head):
        return None, "not_diverged"
    sides = [[path for path in runtime.text(repo, "diff", "--name-only", bases[0], side).splitlines()
              if runtime.is_source(path)] for side in (main, pull_head)]
    if not all(sides):
        return None, "one_sided_source"
    return {"merge": pull_head, "base": bases[0], "left": main, "right": pull_head,
            "shared_source_paths": sorted(set(sides[0]) & set(sides[1]))}, None


def finished(runner, repo, tree):
    return runner.run(repo, tree)["status"] == "ran"


def assess(runner, repo, case):
    tree = runtime.replay(repo, case)
    if tree and tree == runtime.text(repo, "rev-parse", case["left"] + "^{tree}"):
        return {**case, "status": "already_in_main"}
    row = runtime.assess(runner, repo, case)
    del row["published_tree"]
    if row["status"] == "weak_signal":
        # A parent that never reported has not shown that the failing tests pass there.
        silent = [role for role in runtime.ROLES if not finished(runner, repo, case[role])]
        if silent:
            row.update(status="incomplete", unfinished=silent)
    elif row["status"] == "not_evaluable" and row["run_status"] != "ran":
        # Host load can push a healthy suite past its limit, so the merged suite gets a second try.
        del runner.cache[(str(repo), row["replay_tree"], None)]
        if finished(runner, repo, row["replay_tree"]):
            return assess(runner, repo, case)
        # A suite that hangs or dies only after merging is a finding, not missing coverage.
        if all(finished(runner, repo, case[role]) for role in runtime.ROLES):
            row["status"] = "merge_only_suite_failure"
    return row


def pin(inputs, manifest):
    """Record the fetched pull heads so later runs do not depend on mutable refs."""
    return {spec["name"]: {
        ref.rsplit("/", 1)[1]: commit for commit, ref in (
            line.split() for line in runtime.text(
                inputs / f"{spec['name']}.git", "for-each-ref", "--format=%(objectname) %(refname)",
                "refs/pull").splitlines())
    } for spec in manifest["repositories"]}


def evaluate(inputs, manifest, pins, runner, workers, checkpoints):
    rows = []
    for spec in manifest["repositories"]:
        name = spec["name"]
        repo = inputs / f"{name}.git"
        commits, times = mainline(repo, spec["head"])
        cases, seen = [], set()
        for number, head in sorted(pins[name].items(), key=lambda item: int(item[0])):
            case, reason = (None, "duplicate_head") if head in seen else candidate(repo, commits, times, head)
            seen.add(head)
            if case:
                cases.append({"pull": int(number), **case})
            else:
                rows.append({"repository": name, "pull": int(number), "merge": head, "status": reason})

        def one(case):
            wait_for_host()
            try:
                return runtime.checkpointed(checkpoints / f"{name}-{case['pull']}.json",
                                            lambda: assess(runner, repo, case))
            except Exception as error:  # One unreviewed pull request must not end the search.
                print(f"{name} {case['pull']}: {error!r}", file=sys.stderr, flush=True)
                return {**case, "status": "harness_error", "error": type(error).__name__}

        with ThreadPoolExecutor(workers) as pool:
            for row in pool.map(one, cases):
                rows.append({"repository": name, **row})
                print(f"{name} {row['pull']} {row['status']}", file=sys.stderr, flush=True)
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs-dir", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--python", required=True)
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--manifest", type=Path, help="repository heads and suite settings")
    parser.add_argument("--pins", type=Path, help="pull head pins for this manifest")
    parser.add_argument("--pin", action="store_true", help="write pins from fetched refs/pull and exit")
    args = parser.parse_args()
    if args.manifest and not args.pins:
        parser.error("--manifest requires --pins")
    inputs = args.inputs_dir.resolve()
    manifest = json.loads((args.manifest or runtime.MANIFEST).read_bytes())
    pins_path = args.pins or PINS
    if args.pin:
        pins_path.write_bytes(data.encode(pin(inputs, manifest)))
        print(pins_path)
        return
    pins = json.loads(pins_path.read_bytes())
    probe = "import sys; print('%d.%d' % sys.version_info[:2])"
    version = subprocess.run([args.python, "-I", "-c", probe], check=True,
                             capture_output=True, text=True).stdout.strip()
    sources = {path.name: hashlib.sha256(path.read_bytes()).hexdigest()
               for path in (Path(__file__), Path(runtime.__file__))}
    identity = data.digest([manifest, pins, sources])
    checkpoints = args.output_dir / "rows" / f"{version}-{identity[:16]}"
    checkpoints.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output_dir) as work:
        runner = SealedRunner(args.python, Path(work), exclude_benchmarks=manifest.get("exclude_benchmarks", False))
        runner.verify_isolation()
        rows = evaluate(inputs, manifest, pins, runner, args.workers, checkpoints)
    observations = data.encode(rows)
    report = {"schema": "autoresearch.cognitive.clean-pulls.v1", "device": "cpu", "python": version,
              "manifest_sha256": data.digest(manifest),
              "horizon_days": HORIZON_DAYS, "pins_sha256": data.digest(pins), "source_sha256": sources,
              "observations_sha256": hashlib.sha256(observations).hexdigest(),
              "summary": runtime.summarize(rows)}
    (args.output_dir / "observations.json").write_bytes(observations)
    (args.output_dir / "report.json").write_bytes(data.encode(report))
    print(args.output_dir / "report.json")


if __name__ == "__main__":
    main()
