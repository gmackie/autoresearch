"""Choosing the main commit a pull request head is merged into."""

from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

from . import clean_pulls, data
from .clean_pulls import SealedRunner, assess, candidate, mainline
from .clean_runtime import git, text
from .test_clean_runtime import PYTHON, commit

AUTHOR = ("-c", "user.name=t", "-c", "user.email=t@example.invalid")


def pull_request(repo, base, main, pull):
    git(repo, "init", "-q", "-b", "main")
    commit(repo, "base", **base)
    git(repo, "checkout", "-qb", "pull")
    commit(repo, "pull", **pull)
    head = text(repo, "rev-parse", "HEAD")
    git(repo, "checkout", "-q", "main")
    commit(repo, "main", **main)
    return head


class TargetTests(unittest.TestCase):
    def run_cli(self, root, *args):
        argv = ["clean_pulls", "--inputs-dir", str(root), "--output-dir", str(root / "out"),
                "--python", PYTHON or sys.executable, "--manifest", str(root / "manifest.json"), *args]
        with mock.patch.object(sys, "argv", argv), mock.patch.object(clean_pulls, "wait_for_host", lambda: None):
            with redirect_stdout(StringIO()), redirect_stderr(StringIO()) as error:
                try:
                    clean_pulls.main()
                except SystemExit as exc:
                    return exc.code, error.getvalue()
        return 0, error.getvalue()

    def test_pinning_another_repository_requires_an_explicit_destination(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "manifest.json").write_text('{"repositories": []}')
            default = root / "default.json"
            with mock.patch.object(clean_pulls, "PINS", default):
                code, error = self.run_cli(root, "--pin")
            self.assertEqual(code, 2)
            self.assertIn("--manifest requires --pins", error)
            self.assertFalse(default.exists())

    @unittest.skipUnless(PYTHON, "set CLEAN_RUNTIME_PYTHON to run planted merges")
    def test_custom_pins_and_benchmark_exclusion_apply_to_the_whole_replay(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            repo, output = root / "example.git", root / "out"
            for folder in ("tests", "bench", "benchmarks"):
                (repo / folder).mkdir(parents=True)
            test = "from a import A\nfrom b import B\ndef test_sum():\n    assert A + B < 4\n"
            head = pull_request(repo, {"a": "A = 1", "b": "B = 1", "tests/test_sum": test,
                                       "bench/test_old": "def test_old(): assert False",
                                       "benchmarks/test_new": "def test_new(): assert False"},
                                {"a": "A = 2"}, {"b": "B = 2"})
            git(repo, "update-ref", "refs/pull/17", head)
            manifest = {"repositories": [{"name": "example", "head": text(repo, "rev-parse", "main")}],
                        "exclude_benchmarks": True}
            spec, pins = root / "manifest.json", root / "pins.json"
            spec.write_bytes(data.encode(manifest))
            code, error = self.run_cli(root, "--pins", str(pins), "--pin")
            self.assertEqual(code, 0, error)
            self.assertEqual(json.loads(pins.read_bytes()), {"example": {"17": head}})
            git(repo, "update-ref", "-d", "refs/pull/17")
            code, error = self.run_cli(root, "--pins", str(pins))
            self.assertEqual(code, 0, error)
            row, = json.loads((output / "observations.json").read_bytes())
            self.assertEqual((row["pull"], row["status"], row["counts"]["failed"]), (17, "strict_regression", 1))
            report = json.loads((output / "report.json").read_bytes())
            self.assertEqual(report["manifest_sha256"], data.digest(manifest))
            self.assertEqual(report["pins_sha256"], data.digest({"example": {"17": head}}))

            # Restoring default discovery must invalidate the checkpoint in the same directory.
            del manifest["exclude_benchmarks"]
            spec.write_bytes(data.encode(manifest))
            code, error = self.run_cli(root, "--pins", str(pins))
            self.assertEqual(code, 0, error)
            row, = json.loads((output / "observations.json").read_bytes())
            self.assertEqual(row["counts"]["failed"], 3)

    def test_a_merged_pull_is_applied_to_main_just_before_its_merge(self):
        with tempfile.TemporaryDirectory() as temp:
            repo = Path(temp)
            head = pull_request(repo, {"a": "", "b": ""}, {"a": "A = 1\n"}, {"b": "B = 1\n"})
            before = text(repo, "rev-parse", "main")
            git(repo, *AUTHOR, "merge", "-q", "--no-ff", "pull")
            case, reason = candidate(repo, *mainline(repo, "HEAD"), head)
            self.assertIsNone(reason)
            self.assertEqual(case["left"], before)

    @unittest.skipUnless(PYTHON, "set CLEAN_RUNTIME_PYTHON to run planted merges")
    def test_an_unmerged_pull_can_expose_a_strict_regression_in_the_sealed_sandbox(self):
        with tempfile.TemporaryDirectory() as temp:
            repo, work = Path(temp) / "repo", Path(temp) / "work"
            repo.mkdir()
            work.mkdir()
            test = "from a import A\nfrom b import B\ndef test_budget():\n    assert A + B <= 30\n"
            head = pull_request(repo, {"a": "A = 10\n", "b": "B = 10\n", "test_budget": test},
                                {"a": "A = 20\n"}, {"b": "B = 20\n"})
            runner = SealedRunner(PYTHON, work)
            runner.verify_isolation()
            case, _ = candidate(repo, *mainline(repo, "main"), head)
            self.assertEqual(assess(runner, repo, case)["status"], "strict_regression")

    @unittest.skipUnless(PYTHON, "set CLEAN_RUNTIME_PYTHON to run planted merges")
    def test_a_merge_only_memory_blowup_is_stopped_and_reported(self):
        with tempfile.TemporaryDirectory() as temp:
            repo, work = Path(temp) / "repo", Path(temp) / "work"
            repo.mkdir()
            work.mkdir()
            test = ("import time\nfrom a import A\nfrom b import B\ndef test_memory():\n"
                    "    if A + B > 30:\n        held = bytearray(600 * 1024 * 1024)\n        time.sleep(60)\n")
            head = pull_request(repo, {"a": "A = 10\n", "b": "B = 10\n", "test_memory": test},
                                {"a": "A = 20\n"}, {"b": "B = 20\n"})
            case, _ = candidate(repo, *mainline(repo, "main"), head)
            with mock.patch.object(clean_pulls, "MEMORY_KIB", 300 * 1024):
                row = assess(SealedRunner(PYTHON, work), repo, case)
            self.assertEqual(row["status"], "merge_only_suite_failure")

    @unittest.skipUnless(PYTHON, "set CLEAN_RUNTIME_PYTHON to run planted merges")
    def test_a_weak_signal_needs_every_parent_suite_to_finish(self):
        with tempfile.TemporaryDirectory() as temp:
            repo, work = Path(temp) / "repo", Path(temp) / "work"
            repo.mkdir()
            work.mkdir()
            test = "from a import A\nfrom b import B\ndef test_budget():\n    assert A + B <= 30\n"
            head = pull_request(repo, {"a": "A = 10\n", "b": "B = 10\n", "test_budget": test},
                                {"a": "A = 20\n"}, {"b": "B = 20\n"})
            case, _ = candidate(repo, *mainline(repo, "main"), head)
            runner = SealedRunner(PYTHON, work)
            run = runner.run

            def silent_right(repo, tree, tests_from=None):
                if tree == case["right"]:
                    return {"tests": {}, "errors": [], "status": "suite_timeout"}
                return run(repo, tree, tests_from)

            with mock.patch.object(runner, "run", silent_right):
                row = assess(runner, repo, case)
            self.assertEqual((row["status"], row["unfinished"]), ("incomplete", ["right"]))


if __name__ == "__main__":
    unittest.main()
