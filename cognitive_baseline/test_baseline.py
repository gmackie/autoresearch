import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from cognitive_baseline import data, evaluate


class DatasetTests(unittest.TestCase):
    def test_manifest_pins_complete_grouped_splits(self):
        roots, merges = data.build()
        manifest = data.manifest(roots, merges)
        self.assertEqual(manifest, json.loads(Path(data.__file__).with_name("manifest.json").read_text()))
        self.assertEqual(manifest["splits"]["train"]["groups"], 24)
        self.assertEqual(manifest["splits"]["holdout"]["groups"], 12)
        for rows in (roots, merges):
            train, holdout = data.partition(rows)
            self.assertTrue({row["group"] for row in train}.isdisjoint(row["group"] for row in holdout))
            self.assertEqual(len({row["id"] for row in rows}), 864)
        with self.assertRaisesRegex(ValueError, "group crosses splits"):
            data.partition([roots[0], dict(roots[1], split="holdout" if roots[0]["split"] == "train" else "train")])
        self.assertEqual(len({data.merge_identity(row["fixture"]) for row in merges}), len(merges))
        roots[0]["features"]["scope"] += 1
        with self.assertRaisesRegex(ValueError, "manifest"):
            data.check_manifest(roots, merges)

    def test_guardrail_reserves_root_budget_before_attempt_and_counts_all_spend(self):
        features = {"scope": 2, "context": 2, "coupling": 0, "independent": True, "budget": 750}
        self.assertEqual(data.reservation(features, "consult"), 750)
        outcome = data.simulate(features, "consult", [(400, 100, False), (400, 100, True)])
        self.assertEqual(outcome, {"status": "budget_exhausted", "attempts": 1,
                                   "writer_tokens": 400, "consult_tokens": 100})
        self.assertIsNone(data.simulate(dict(features, budget=749), "consult", [(400, 100, True)]))
        with self.assertRaises(ValueError):
            data.simulate(features, "consult", [(700, 100, True)])
        with self.assertRaises(ValueError):
            data.simulate(features, "solo", [(200, 1, True)])
        self.assertIsNone(data.reservation(dict(features, independent=False), "consult"))
        self.assertIsNone(data.reservation(dict(features, coupling=2), "consult"))
        with self.assertRaises(ValueError):
            data.reservation(features, "parallel_writers")
        with self.assertRaises(ValueError):
            data.simulate(features, "consult", [(200, 100, False)] * 3)
        rejected = data.simulate(dict(features, budget=3000), "consult", [(200, 100, False)] * 2)
        self.assertEqual(rejected["status"], "rejected")
        self.assertEqual(rejected["attempts"], 2)

    def test_merge_label_handles_equal_edits_overlap_and_unseen_semantic_outcome(self):
        base = (2, 8, 0)
        self.assertEqual(data.merge_label(base, {0: 4}, {0: 4}), "clean")
        self.assertEqual(data.merge_label(base, {0: 4}, {0: 5}), "textual")
        self.assertEqual(data.merge_label((7, 8, 0), {0: 13}, {1: 14}), "semantic")

    def test_fit_rejects_holdout_rows_and_keeps_models_independent_of_holdout_labels(self):
        roots, merges = data.build()
        train, holdout = data.partition(roots)
        merge_train, merge_holdout = data.partition(merges)
        model = evaluate.fit(train, merge_train)
        with self.assertRaisesRegex(ValueError, "training"):
            evaluate.fit(train + holdout[:1], merge_train)
        with self.assertRaisesRegex(ValueError, "training"):
            evaluate.fit(train, merge_train + merge_holdout[:1])
        guess = evaluate.predict_attempt(model, holdout[0]["features"], "solo")
        holdout[0]["outcomes"].clear()
        self.assertEqual(evaluate.predict_attempt(model, holdout[0]["features"], "solo"), guess)


class ReportTests(unittest.TestCase):
    def test_economics_counts_failures_and_uses_null_when_nothing_is_accepted(self):
        outcomes = [
            {"status": "accepted", "attempts": 1, "writer_tokens": 55, "consult_tokens": 5},
            {"status": "budget_exhausted", "attempts": 1, "writer_tokens": 30, "consult_tokens": 10},
            None,
        ]
        result = evaluate.economics(outcomes)
        self.assertEqual(result["tokens_per_accepted"], 100)
        self.assertEqual(result["acceptance_rate"], 0.333333)
        self.assertEqual(result["budget_exhausted"], 1)
        self.assertIsNone(evaluate.economics(outcomes[1:])["tokens_per_accepted"])

    def test_cli_reproduces_full_evidence_and_refuses_to_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            dirs = [Path(tmp) / name for name in ("first", "second")]
            for path in dirs:
                command = [sys.executable, "-m", "cognitive_baseline", "--output-dir", str(path)]
                subprocess.run(command, check=True, capture_output=True)
            self.assertEqual({p.name for p in dirs[0].iterdir()}, {
                "dataset.json", "manifest.json", "model.json", "observations.json", "report.json"
            })
            for artifact in dirs[0].iterdir():
                self.assertEqual(artifact.read_bytes(), (dirs[1] / artifact.name).read_bytes())
            report = json.loads((dirs[0] / "report.json").read_text())
            self.assertEqual(report["routing"]["solo"]["roots"], 288)
            self.assertEqual(report["merge"]["fitted"]["cases"], 288)
            self.assertEqual(report["execution"]["provider_calls"], 0)
            self.assertEqual(report["routing"]["fitted"]["acceptance_gate_passed"],
                             report["routing"]["fitted"]["accepted"] >= report["routing"]["solo"]["accepted"])
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)


if __name__ == "__main__":
    unittest.main()
