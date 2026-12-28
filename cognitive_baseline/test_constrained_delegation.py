import unittest

from cognitive_baseline import constrained_delegation as constrained


class FakeRunner:
    def __init__(self):
        self.calls = []

    def tokenize(self, text):
        if text == "\n":
            return [9]
        if text == "<|im_end|>":
            return [99]
        return [1, 99, 2] + [3] * (2 if "advisor" in text else 1) + [99, 4]

    def complete(self, tokens, limit, *, grammar=None, ignore_eos=False):
        self.calls.append((tokens, limit, grammar, ignore_eos))
        final = "FINAL: 7"
        return {"content": "short note" if ignore_eos else final,
                "tokens_evaluated": len(tokens), "tokens_predicted": limit if ignore_eos else 5,
                "truncated": False, "stop_type": "limit" if ignore_eos else "eos",
                "timings": {"prompt_n": len(tokens)}}


class ConstrainedDelegationTests(unittest.TestCase):
    def test_commonsenseqa_preserves_option_order_and_keeps_labels_out_of_prompts(self):
        choices = [{"label": label, "text": f"option {label}"} for label in "CBAED"]
        row = {"id": "case-1", "question": {"stem": "Which choice?", "choices": choices}, "answerKey": "D"}
        [case] = constrained.select_commonsense([row], 1)
        self.assertEqual(case[1], "Which choice?\n\n1. option C\n2. option B\n3. option A\n4. option E\n5. option D")
        self.assertEqual(case[2], "5")
        [relabeled] = constrained.select_commonsense([dict(row, answerKey="C")], 1)
        self.assertEqual(case[:2], relabeled[:2])
        self.assertEqual(relabeled[2], "1")
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            constrained.select_commonsense([row, row], 1)

    def test_commonsenseqa_final_grammar_rejects_out_of_range_answers(self):
        protocol = constrained.PROTOCOLS["commonsenseqa"]
        self.assertEqual(constrained.final_answer("FINAL: 5", "eos", protocol), "5")
        self.assertIsNone(constrained.final_answer("FINAL: 6", "eos", protocol))
        runner = FakeRunner()
        outcomes = constrained.run_task(runner, "Which choice?", "5", constrained.ARMS, protocol=protocol)
        self.assertTrue(all(arm["status"] == "invalid_final" for arm in outcomes.values()))
        self.assertEqual([call[2] for call in runner.calls if call[2]], [protocol["grammar"]] * 3)

    def test_padding_uses_tokens_and_preserves_the_chat_suffix(self):
        padded = constrained.equalize(([1, 99, 2, 99, 4], [1, 99, 2, 3, 99, 4]), 9, 99)
        self.assertEqual(padded, ([1, 99, 2, 9, 99, 4], [1, 99, 2, 3, 99, 4]))

    def test_three_arms_match_every_draft_token_and_final_input_token(self):
        runner = FakeRunner()
        outcomes = constrained.run_task(runner, "A public question", "7", constrained.ARMS)
        for arm in constrained.ARMS:
            self.assertTrue(outcomes[arm]["accepted"])
        drafts = [outcomes[arm]["calls"][0] for arm in constrained.TWO_PASS]
        finals = [outcomes[arm]["calls"][1] for arm in constrained.TWO_PASS]
        self.assertEqual(drafts[0]["prompt_tokens"], drafts[1]["prompt_tokens"])
        self.assertEqual(drafts[0]["generated_tokens"], constrained.DRAFT_CAP)
        self.assertEqual(drafts[0]["generated_tokens"], drafts[1]["generated_tokens"])
        self.assertEqual(finals[0]["prompt_tokens"], finals[1]["prompt_tokens"])
        self.assertEqual(finals[0]["completion_limit"], finals[1]["completion_limit"])
        self.assertEqual(sum(bool(call[2]) for call in runner.calls), 3)

    def test_common_budget_blocks_both_drafts_and_retains_failed_spend(self):
        runner = FakeRunner()
        outcomes = constrained.run_task(runner, "A public question", "99", constrained.ARMS, budget=70)
        self.assertEqual(outcomes["direct"]["status"], "wrong")
        self.assertGreater(outcomes["direct"]["total_tokens"], 0)
        for arm in constrained.TWO_PASS:
            self.assertEqual(outcomes[arm]["status"], "budget_blocked")
            self.assertEqual(outcomes[arm]["total_tokens"], 0)

    def test_grammar_requires_complete_canonical_integer_and_eos(self):
        self.assertEqual(constrained.final_answer("FINAL: -42", "eos"), "-42")
        self.assertIsNone(constrained.final_answer("FINAL: 42", "limit"))
        self.assertIsNone(constrained.final_answer("FINAL: 04", "eos"))
        self.assertIsNone(constrained.final_answer("FINAL: -0", "eos"))
        self.assertIsNone(constrained.final_answer("FINAL: 42 extra", "eos"))

    def test_common_final_admission_keeps_both_draft_receipts(self):
        runner = FakeRunner()
        outcomes = constrained.run_task(runner, "A public question", "7", constrained.ARMS, budget=74)
        for arm in constrained.TWO_PASS:
            self.assertEqual(outcomes[arm]["status"], "budget_blocked")
            self.assertEqual(outcomes[arm]["total_tokens"], 71)
        self.assertEqual(constrained.matching_metrics([outcomes])["both_finals_dispatched"], 0)
