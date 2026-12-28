"""Keep the parent rule, raw comparison, and independent requirements distinct."""

import unittest

from .public_merge import EDITOR_EXPECTED, compare


def observed(outputs):
    return {"status": "observed", "outputs": outputs}


class PublicMergeTests(unittest.TestCase):
    def test_editor_requirement_can_fail_with_no_parent_violation(self):
        passing = observed(EDITOR_EXPECTED)
        failing = observed({**EDITOR_EXPECTED, "missing_newline": "text"})
        roles = dict(base=passing, left=passing, right=failing, published=failing, fix=passing)
        result = compare("editorconfig-netbeans", roles, "published")
        self.assertEqual(result["status"], "no_parent_preservation_violation")
        self.assertEqual(result["requirement_failures"]["published"], ["missing_newline"])
        self.assertEqual(result["requirement_failures"]["fix"], [])

    def test_jsoup_composition_flags_only_raw_serialization(self):
        base = {"nested_pre_default": "a   b", "nested_pre_forced": "a   b",
                **dict.fromkeys(("shallow_pre_default", "nested_pre_compact", "inline_ins_default",
                                 "tail_forced", "simple_default"), "unchanged")}
        left = {**base, "nested_pre_default": "a b", "nested_pre_forced": "a b"}
        right = {**base, "nested_pre_forced": "\n a   b"}
        candidate = {**left, "nested_pre_forced": "\n a b"}
        roles = dict(base=observed(base), left=observed(left), right=observed(right), replay=observed(candidate))
        result = compare("jsoup", roles, "replay")
        self.assertEqual(result["violations"], {})
        self.assertEqual(result["raw_serialization_flags"], {"nested_pre_forced": ["left", "right"]})
