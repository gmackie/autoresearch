"""Controls for comparing default and all-fields serialization on four revisions."""

from pathlib import Path
import tempfile
import unittest
from unittest import mock

from . import asdict_check as check
from .clean_pulls import SealedRunner
from .method_screen import clean_cases
from .test_clean_pulls import pull_request
from .test_clean_runtime import PYTHON


def outcome(*default, filtered=()):
    return {"default": {"kept": list(default), "fast": []}, "filtered": {"kept": list(filtered), "fast": []}}


class DisagreementTests(unittest.TestCase):
    def test_agreement_on_a_previously_unconverted_proxy_can_still_diverge(self):
        before = outcome("proxy.field", filtered=["proxy.field"])
        runs = {"base": before, "left": outcome(), "right": before, "replay_tree": outcome("proxy.field")}
        self.assertEqual(check.introduced(runs), ["proxy.field"])

    def test_subtract_existing_disagreements_per_input_in_either_direction(self):
        for role in ("base", "left", "right"):
            runs = dict.fromkeys(("base", "left", "right"), outcome())
            runs[role] = outcome(filtered=["proxy.list"])
            runs["replay_tree"] = outcome("proxy.list", "proxy.field")
            self.assertEqual(check.introduced(runs), ["proxy.field"])

    def test_failed_probe_on_any_revision_prevents_attribution(self):
        for role in ("base", "left", "right", "replay_tree"):
            runs = dict.fromkeys(("base", "left", "right"), outcome())
            runs["replay_tree"] = outcome("proxy.dict")
            runs[role] = {"error": "timeout"}
            self.assertIsNone(check.introduced(runs))

    def test_missing_revision_does_not_imply_the_paths_agreed(self):
        runs = dict.fromkeys(("left", "right", "replay_tree"), outcome())
        self.assertIsNone(check.introduced(runs))

    def test_missing_or_unrecognized_results_cannot_count_as_agreement(self):
        for result in [{}, {"default": {}}, outcome("unknown"), outcome("proxy.field", "proxy.field")]:
            self.assertFalse(check.valid(result))
        self.assertTrue(check.valid(outcome()))


# The optimization and the change to proxy handling are on separate branches.
ATTR = """from settings import convert_proxies
def s(cls):
    cls.__init__ = lambda self, value: setattr(self, "value", value)
    return cls
def ib(): pass
def convert(v, proxies):
    if isinstance(v, list): return [convert(v[0], proxies)]
    if isinstance(v, dict): return {"item": convert(v["item"], proxies)}
    if proxies or type(v).__name__ == "Box": return {"value": v.value}
    return v
def _asdict_fast(inst): return {"value": convert(inst.value, False)}
def asdict(inst, filter=None):
    if False and filter is None: return _asdict_fast(inst)
    return {"value": convert(inst.value, convert_proxies)}
"""


@unittest.skipUnless(PYTHON, "set CLEAN_RUNTIME_PYTHON to run the sandboxed probe")
class ProbeTests(unittest.TestCase):
    @mock.patch("cognitive_baseline.clean_pulls.wait_for_host", lambda: None)
    def test_only_the_merged_optimization_loses_the_general_paths_proxy_fix(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, work = Path(tmp) / "repo", Path(tmp) / "work"
            repo.mkdir()
            work.mkdir()
            head = pull_request(repo, {"attr": ATTR, "settings": "convert_proxies = False"},
                                {"settings": "convert_proxies = True"}, {"attr": ATTR.replace("False and ", "")})
            runner = SealedRunner(PYTHON, work)
            runner.verify_isolation()
            report = check.evaluate(repo, clean_cases(repo, "main", {"7": head}), runner)
            case, = report["cases"]
            proxies = ["proxy.dict", "proxy.field", "proxy.list"]
            self.assertEqual(case["new"], proxies)
            results = report["revisions"]
            self.assertEqual(len(results), 4)
            self.assertEqual(results[case["left"]], outcome())
            self.assertEqual(results[case["base"]], outcome(*proxies, filtered=proxies))
            for role in ("right", "replay_tree"):
                self.assertEqual(sorted(results[case[role]]["default"]["fast"]), sorted(check.EXAMPLES))
                self.assertEqual(results[case[role]]["filtered"]["fast"], [])

    def test_import_failure_is_an_error_not_a_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, work = Path(tmp) / "repo", Path(tmp) / "work"
            repo.mkdir()
            work.mkdir()
            head = pull_request(repo, {"attr": "raise ImportError", "a": "", "b": ""},
                                {"a": "a = 1"}, {"b": "b = 2"})
            runner = SealedRunner(PYTHON, work)
            runner.verify_isolation()
            self.assertIn("error", check.probe(runner, repo, head))
