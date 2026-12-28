import unittest

from cognitive_baseline import paired_delegation as paired


class PairedDelegationTests(unittest.TestCase):
    def test_selection_is_stable_without_using_answers(self):
        rows = [{"question": f"task {index}", "answer": f"#### {index}"} for index in range(8)]
        forward = paired.select(rows, 4)
        backward = paired.select(list(reversed(rows)), 4)
        self.assertEqual(forward, backward)
        changed = paired.select([dict(row, answer="#### 99") for row in rows], 4)
        self.assertEqual([row[0] for row in forward], [row[0] for row in changed])
        next_sample = paired.select(rows, 4, offset=4)
        self.assertTrue({row[0] for row in forward}.isdisjoint(row[0] for row in next_sample))

    def test_independent_integer_scorer_requires_one_final_line(self):
        self.assertEqual(paired.parse_final("Work.\nFINAL: -1,234"), "-1234")
        self.assertIsNone(paired.parse_final("FINAL: 1\nFINAL: 2"))
        self.assertIsNone(paired.parse_final("FINAL: 3 apples"))
        self.assertIsNone(paired.parse_final("FINAL: 1,23"))
        self.assertIsNone(paired.parse_final("FINAL: 1\nFINAL: not sure"))
        self.assertEqual(paired.parse_final("Final: 1,234.", normalize=True), "1234")
        self.assertIsNone(paired.parse_final("Final: 12.5", normalize=True))

    def test_root_admission_counts_helper_prompt_and_generation(self):
        class Runner:
            def tokenize(self, prompt):
                return [0] * (110 if "Advisory" in prompt else 100)

            def complete(self, tokens, limit):
                return {"content": "Hint text", "tokens_evaluated": len(tokens),
                        "tokens_predicted": min(limit, 12), "truncated": False,
                        "timings": {"prompt_n": len(tokens)}}

        runner = Runner()
        calls = []
        result = paired.probe(runner, "consult", "A public task", calls, 250)
        self.assertIsNotNone(result)
        self.assertEqual(len(calls), 2)
        self.assertEqual(sum(call["total_tokens"] for call in calls), 234)
        self.assertEqual(calls[-1]["completion_limit"], 28)
        blocked = []
        self.assertIsNone(paired.probe(runner, "consult", "A public task", blocked, 100))
        self.assertEqual(blocked, [])

    def test_invalid_receipt_is_never_counted_as_acceptance(self):
        with self.assertRaisesRegex(ValueError, "token receipt"):
            paired.receipt({"content": "FINAL: 7", "tokens_evaluated": 2, "tokens_predicted": 5,
                            "timings": {"prompt_n": 2}}, [1, 2], 4)

    def test_economics_include_all_matched_failures(self):
        pairs = [
            {"solo": {"accepted": False, "total_tokens": 40}, "consult": {"accepted": True, "total_tokens": 70}},
            {"solo": {"accepted": True, "total_tokens": 30}, "consult": {"accepted": False, "total_tokens": 60}},
        ]
        report = paired.analyze(pairs)
        self.assertEqual(report["arms"]["solo"]["tokens_per_accepted"], 70)
        self.assertEqual(report["arms"]["consult"]["tokens_per_accepted"], 130)
        self.assertEqual((report["improved"], report["regressed"]), (1, 1))
        self.assertEqual(report["paired_exact_p"], 1)
