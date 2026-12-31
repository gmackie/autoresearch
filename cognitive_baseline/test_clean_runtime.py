"""Attribution rules and report parsing for the clean-merge runtime search."""

from io import BytesIO
import os
from pathlib import Path
import tempfile
import unittest

from .clean_runtime import Runner, assess, candidates, classify, git, is_source, judge, text

PYTHON = os.environ.get("CLEAN_RUNTIME_PYTHON")


def run(**outcomes):
    return {"tests": outcomes, "errors": []}


class CleanRuntimeTests(unittest.TestCase):
    def test_strict_requires_every_transplanted_revision_to_pass(self):
        merged = run(a="failed", b="failed", c="failed", d="passed")
        own = {"base": run(), "left": run(b="passed"), "right": run()}
        transplanted = {"base": run(a="passed"), "left": run(a="passed"), "right": run(a="passed")}
        self.assertEqual(judge(merged, own, transplanted),
                         {"strict": ["a"], "weak": ["b"], "unattributed": ["c"]})

    def test_a_failing_parent_blocks_the_weaker_signal(self):
        own = {"base": run(), "left": run(a="passed"), "right": run(a="failed")}
        transplanted = dict.fromkeys(("base", "left", "right"), run())
        self.assertEqual(judge(run(a="failed"), own, transplanted)["unattributed"], ["a"])

    def test_collection_errors_are_not_test_failures(self):
        report = BytesIO(b'<testsuites><testsuite><testcase classname="m" name="ok"/>'
                         b'<testcase classname="m" name="bad"><failure/></testcase>'
                         b'<testcase classname="" name="broken"><error/></testcase></testsuite></testsuites>')
        self.assertEqual(classify(report), {"tests": {"m::ok": "passed", "m::bad": "failed"},
                                            "errors": ["::broken"]})

    def test_source_paths_exclude_tests(self):
        self.assertTrue(is_source("boltons/strutils.py"))
        for path in ("tests/test_a.py", "more_itertools/tests/test_more.py", "dateutil/test/test.py",
                     "test_more.py", "docs/conf.py", "setup.py", "README.rst"):
            self.assertFalse(is_source(path), path)


def commit(repo, message, **files):
    for name, body in files.items():
        (repo / f"{name}.py").write_text(body)
    git(repo, "add", "-A")
    git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", message)


def merged_case(repo, base, left, right):
    git(repo, "init", "-q", "-b", "main")
    commit(repo, "base", **base)
    git(repo, "checkout", "-qb", "side")
    commit(repo, "right", **right)
    git(repo, "checkout", "-q", "main")
    commit(repo, "left", **left)
    git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "merge", "-q", "--no-ff", "side")
    return next(candidates(repo, text(repo, "rev-parse", "HEAD")))


@unittest.skipUnless(PYTHON, "set CLEAN_RUNTIME_PYTHON to run planted merges")
class PlantedMergeTests(unittest.TestCase):
    def assess(self, base, left, right):
        with tempfile.TemporaryDirectory() as temp:
            repo, work = Path(temp) / "repo", Path(temp) / "work"
            repo.mkdir()
            work.mkdir()
            return assess(Runner(PYTHON, work), repo, merged_case(repo, base, left, right))

    def test_interacting_changes_are_a_strict_regression(self):
        row = self.assess(
            {"a": "A = 10\n", "b": "B = 10\n",
             "test_budget": "from a import A\nfrom b import B\ndef test_budget():\n    assert A + B <= 30\n"},
            {"a": "A = 20\n"}, {"b": "B = 20\n"})
        self.assertEqual(row["status"], "strict_regression")

    def test_a_new_caller_of_changed_behavior_is_only_a_weak_signal(self):
        row = self.assess(
            {"price": "def price():\n    return 5\n", "other": "",
             "test_price": "from price import price\ndef test_price():\n    assert price()\n"},
            {"price": "def price():\n    return 500\n"},
            {"other": "from price import price\ndef total():\n    return price() * 2\n",
             "test_total": "from other import total\ndef test_total():\n    assert total() == 10\n"})
        self.assertEqual(row["status"], "weak_signal")

    def test_a_merge_only_import_failure_is_not_hidden_as_unevaluable(self):
        row = self.assess(
            {"a": "A = 1\n", "b": "B = 1\n", "test_import": "import a\nimport b\nif a.A + b.B > 3:\n"
             "    raise ImportError\ndef test_ok():\n    pass\n"},
            {"a": "A = 2\n"}, {"b": "B = 2\n"})
        self.assertEqual(row["status"], "merge_only_setup_error")


if __name__ == "__main__":
    unittest.main()
