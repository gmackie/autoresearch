"""Choosing the main commit a pull request head is merged into."""

import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from . import clean_pulls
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
