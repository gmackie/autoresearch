import unittest

from cognitive_baseline import semantic_merge as experiment


class SemanticMergeTests(unittest.TestCase):
    def test_checks_both_branch_changes_and_agreement(self):
        self.assertEqual(experiment.violations("0", "1", "0", "1"), [])
        self.assertEqual(experiment.violations("0", "1", "0", "0"), ["left"])
        self.assertEqual(experiment.violations("0", "0", "1", "0"), ["right"])
        self.assertEqual(experiment.violations("0", "1", "1", "arithmetic"), ["left", "right", "agreement"])
        self.assertEqual(experiment.violations("0", "1", "2", "1"), ["right"])
        self.assertEqual(experiment.violations("0", "0", "0", "2"), ["agreement"])

    def test_invalid_parents_are_not_behavioral_negatives(self):
        sources = {"base": "o", "left": "a", "right": "b"}
        row = experiment.measure(sources, "m", {"o": ["0"], "a": None, "b": ["0"], "m": ["0"]}, [(0, 1)])
        self.assertEqual(row["status"], "parent_compile_failure")
        self.assertEqual(row["invalid_parents"], ["left"])

    def test_candidate_compile_failure_is_a_separate_outcome(self):
        sources = {"base": "o", "left": "a", "right": "b"}
        row = experiment.measure(sources, "m", {"o": ["0"], "a": ["0"], "b": ["0"], "m": None}, [(0, 1)])
        self.assertEqual(row["status"], "merge_compile_failure")

    def test_dense_witness_can_be_outside_smoke_inputs(self):
        sources = {"base": "o", "left": "a", "right": "b"}
        trace = {"o": ["0", "0"], "a": ["0", "1"], "b": ["0", "0"], "m": ["0", "0"]}
        row = experiment.measure(sources, "m", trace, [(0, 0), (-12, -12)])
        self.assertEqual(row["status"], "behavioral_conflict")
        self.assertEqual(row["violating_inputs"], 1)
        self.assertFalse(row["smoke_witness"])
        self.assertEqual(row["first_witness"]["start"], -12)

    def test_source_gate_rejects_arbitrary_java_code(self):
        with self.assertRaisesRegex(ValueError, "arithmetic fixture"):
            experiment.transform("class Main { void run() { new Object(); } }", "Case1")
