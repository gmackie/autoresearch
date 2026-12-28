import unittest

from .grouped_merge import summarize
from .grouped_merge_probe import EXPECTED, score


class GroupedMergeTests(unittest.TestCase):
    def test_repository_macro_recall_counts_only_groups_with_positives(self):
        rows = [
            {"repository": "a", "merge": "one", "interference": True, "published_decision": "detected"},
            {"repository": "a", "merge": "one", "interference": True, "published_decision": "invalid_flaky_alert"},
            {"repository": "b", "merge": "two", "interference": True, "published_decision": "not_reported"},
            {"repository": "b", "merge": "two", "interference": True, "published_decision": "not_reported"},
            {"repository": "b", "merge": "two", "interference": True, "published_decision": "not_reported"},
            {"repository": "c", "merge": "three", "interference": False, "published_decision": "detected"},
        ]
        results = summarize(rows)
        self.assertEqual(results["recall"], 0.2)
        self.assertEqual(results["repository_macro_recall"], 0.25)
        self.assertEqual(results["validated_alert_fraction"], 0.333333)

    def test_merge_introduced_build_failure_is_separate_from_replay_conflict(self):
        passing = {"checkbox_compiles": True}
        roles = dict(base=passing, left=passing, right=passing, published={"checkbox_compiles": False},
                     replay=None, fix=passing)
        report = score("uswds", roles, "published")
        check = report["requirements"]["checkbox_compiles"]
        self.assertEqual(check["status"], "merge_introduced_build_failure")
        self.assertTrue(check["passes"]["fix"])
        self.assertEqual(score("uswds", roles, "replay")["status"], "textual_conflict")

    def test_independent_requirements_can_pass_despite_parent_flags(self):
        merged = EXPECTED["retrofit"]
        right = {**merged, "fixed_null": "http://example.invalid/pagefixed=1"}
        left = {**merged, "fixed_null": merged["fixed_null"] + "&q=null"}
        base = {**left, "fixed_null": right["fixed_null"] + "&q=null"}
        roles = dict(base=base, left=left, right=right, published=merged)
        result = score("retrofit", roles, "published")
        self.assertEqual(result["raw_flags"], {"fixed_null": ["left", "right"]})
        self.assertTrue(all(row["status"] == "satisfied" for row in result["requirements"].values()))
