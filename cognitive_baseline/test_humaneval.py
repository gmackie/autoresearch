from pathlib import Path
import sys
import unittest

from cognitive_baseline import constrained_delegation, humaneval


EXAMPLE = {
    "task_id": "example",
    "prompt": 'def increment(x):\n    """Return x plus one."""\n',
    "entry_point": "increment",
    "test": "def check(candidate):\n    assert candidate(4) == 5\n",
    "canonical_solution": "    return x + 1\n",
}


class HumanEvalTests(unittest.TestCase):
    def test_coding_output_requires_a_complete_single_fence(self):
        protocol = constrained_delegation.PROTOCOLS["humaneval"]
        code = "def increment(x):\n    return x + 1"
        submission = f"```python\n{code}\n```"
        self.assertEqual(constrained_delegation.final_answer(submission, "eos", protocol), code)
        self.assertIsNone(constrained_delegation.final_answer(submission, "limit", protocol))
        self.assertIsNone(constrained_delegation.final_answer(submission + "\nMore", "eos", protocol))

    def test_selection_hides_reference_code_and_test_from_prompt(self):
        [(identity, prompt, task)] = humaneval.select([EXAMPLE], 1)
        self.assertEqual(prompt, EXAMPLE["prompt"])
        self.assertEqual(task["test"], EXAMPLE["test"])
        self.assertNotIn("canonical_solution", task)
        self.assertEqual(identity, humaneval.paired.text_digest(humaneval.PREFIX + "example"))

    @unittest.skipUnless(
        sys.platform == "darwin"
        and (Path(sys.base_prefix) / "Resources/Python.app/Contents/MacOS/Python").is_file(),
        "macOS Seatbelt and a framework Python build are required",
    )
    def test_sandbox_isolates_and_distinguishes_candidate_failures(self):
        grader = humaneval.Grader(sys.executable)
        grader.verify_isolation()
        self.assertEqual(grader.grade("def increment(x): return x + 1", EXAMPLE), "accepted")
        self.assertEqual(grader.grade("def increment(x): return x", EXAMPLE), "test_failure")
        self.assertEqual(grader.grade("def increment(", EXAMPLE), "syntax_error")
        self.assertEqual(grader.grade("def increment(x): return 1 / 0", EXAMPLE), "runtime_error")
        self.assertEqual(grader.grade("import os\ndef increment(x): return x+1", EXAMPLE), "policy_blocked")
        self.assertEqual(grader.grade("def increment(x): return x.__class__", EXAMPLE), "policy_blocked")
