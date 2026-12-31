"""Pinned HumanEval tasks and an isolated macOS test executor."""

import ast
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from time import monotonic

from . import paired_delegation as paired


PREFIX = "cognitive-delegation-humaneval-v1\n"
MANIFEST = Path(__file__).with_name("delegation_humaneval.json")
CPU_SECONDS = 2
WALL_SECONDS = 12
RSS_KIB = 256 * 1024
IMPORTS = frozenset({
    "bisect", "collections", "decimal", "fractions", "functools", "heapq", "itertools",
    "math", "operator", "re", "statistics", "string", "typing",
})
BLOCKED_NAMES = frozenset({"open", "exec", "eval", "compile", "globals", "locals", "getattr", "setattr"})
WORKER = """import json, os, resource, socket, subprocess, sys

fd = int(sys.argv[1])
resource.setrlimit(resource.RLIMIT_CPU, (2, 2))
resource.setrlimit(resource.RLIMIT_FSIZE, (1048576, 1048576))
resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
request = json.load(sys.stdin)
os.write(fd, b"ready\\n")

if "probe" in request:
    def connect():
        with socket.socket() as connection:
            connection.connect(("127.0.0.1", 9))

    for operation in (lambda: open(request["probe"], "rb"),
                      lambda: open(request["probe"], "ab"),
                      lambda: subprocess.run(["/usr/bin/true"], check=True),
                      connect):
        try:
            operation()
        except PermissionError:
            continue
        os.write(fd, b"isolation_failed")
        sys.exit(1)
    os.write(fd, b"isolated")
else:
    try:
        candidate = {"__name__": "candidate"}
        exec(compile(request["solution"], "<candidate>", "exec"), candidate)
        function = candidate.get(request["entry_point"])
        if not callable(function):
            outcome = "missing_entry_point"
        else:
            tests = {"__name__": "tests"}
            exec(compile(request["test"], "<tests>", "exec"), tests)
            tests["check"](function)
            outcome = "accepted"
    except AssertionError:
        outcome = "test_failure"
    except BaseException:
        outcome = "runtime_error"
    os.write(fd, outcome.encode("ascii"))
"""


def select(rows, count):
    by_id = {}
    for row in rows:
        identity = paired.text_digest(PREFIX + row["task_id"])
        if identity in by_id:
            raise ValueError("Duplicate HumanEval task")
        by_id[identity] = row
    if not 0 < count <= len(by_id):
        raise ValueError("Pinned HumanEval selection is incomplete")
    return [
        (identity, by_id[identity]["prompt"],
         {key: by_id[identity][key] for key in ("task_id", "entry_point", "test")})
        for identity in sorted(by_id)[:count]
    ]


def safe_syntax(program):
    try:
        tree = ast.parse(program)
    except SyntaxError:
        return "syntax_error"
    for node in ast.walk(tree):
        if isinstance(node, ast.Import) and any(alias.name not in IMPORTS for alias in node.names):
            return "policy_blocked"
        if isinstance(node, ast.ImportFrom) and (node.level or node.module not in IMPORTS):
            return "policy_blocked"
        if isinstance(node, ast.Attribute) and node.attr.startswith("_"):
            return "policy_blocked"
        if isinstance(node, ast.Name) and (node.id.startswith("__") or node.id in BLOCKED_NAMES):
            return "policy_blocked"
    return None


class Grader:
    def __init__(self, python):
        if sys.platform != "darwin":
            raise ValueError("HumanEval execution requires the verified macOS Seatbelt isolation path")
        probe = subprocess.run(
            [python, "-I", "-S", "-B", "-c",
             "import json,sys; print(json.dumps([sys.base_prefix,sys.version.split()[0]]))"],
            env={}, check=True, capture_output=True, text=True, timeout=10,
        )
        base_text, version = json.loads(probe.stdout)
        base = Path(base_text).resolve()
        self.python = base / "Resources/Python.app/Contents/MacOS/Python"
        self.profile = self.profile_for(base)
        self.identity = {
            "python": version, "binary_sha256": paired.file_digest(self.python), "sandbox": "macOS Seatbelt",
            "cpu_seconds": CPU_SECONDS, "wall_seconds": WALL_SECONDS, "rss_watchdog_kib": RSS_KIB,
            "profile_sha256": paired.text_digest(self.profile),
        }

    def profile_for(self, base):
        ancestors = " ".join(f"(literal {json.dumps(str(path))})" for path in base.parents)
        return f"""(version 1)
(deny default)
(import "system.sb")
(allow process-exec (literal {json.dumps(str(self.python))}))
(allow file-read-metadata {ancestors})
(allow file-read* file-test-existence file-map-executable (subpath {json.dumps(str(base))}))
(deny network*)
(deny process-fork)
(deny file-write*)"""

    def evaluate(self, request):
        with tempfile.TemporaryDirectory() as folder, tempfile.TemporaryFile() as payload:
            payload.write(json.dumps(request).encode("utf-8"))
            payload.seek(0)
            read_fd, write_fd = os.pipe()
            try:
                with subprocess.Popen(
                    ["/usr/bin/sandbox-exec", "-p", self.profile, self.python,
                     "-I", "-S", "-B", "-c", WORKER, str(write_fd)],
                    cwd=folder, env={"PATH": "/usr/bin:/bin"}, stdin=payload,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, pass_fds=(write_fd,),
                ) as process:
                    os.close(write_fd)
                    write_fd = None
                    limit = self.wait_bounded(process)
                receipt = os.read(read_fd, 64).decode("ascii", errors="replace")
            finally:
                os.close(read_fd)
                if write_fd is not None:
                    os.close(write_fd)
        ready, _, outcome = receipt.partition("\n")
        if ready != "ready":
            raise ValueError("Isolated HumanEval worker failed before execution")
        if limit is not None:
            return limit
        if outcome in {"accepted", "test_failure", "runtime_error", "missing_entry_point",
                       "isolated", "isolation_failed"}:
            return outcome
        return "worker_terminated"

    def wait_bounded(self, process):
        deadline = monotonic() + WALL_SECONDS
        try:
            while process.poll() is None:
                remaining = deadline - monotonic()
                if remaining <= 0:
                    return "timeout"
                try:
                    process.wait(timeout=min(remaining, 0.1))
                except subprocess.TimeoutExpired:
                    rss = subprocess.run(
                        ["/bin/ps", "-o", "rss=", "-p", str(process.pid)],
                        capture_output=True, text=True, timeout=2, env={},
                    ).stdout.strip()
                    if rss.isdecimal() and int(rss) > RSS_KIB:
                        return "memory_limit"
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
        return None

    def verify_isolation(self):
        with tempfile.NamedTemporaryFile() as canary:
            if self.evaluate({"probe": canary.name}) != "isolated":
                raise ValueError("Isolated HumanEval worker did not deny external access")

    def grade(self, program, task):
        status = safe_syntax(program)
        return status or self.evaluate({
            "solution": program, "entry_point": task["entry_point"], "test": task["test"],
        })
