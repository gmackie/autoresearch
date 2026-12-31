import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from cognitive_baseline import data, followups, portfolio, suite_cases, suite_methods


class FollowupsTests(unittest.TestCase):
    def test_paired_execution_counts_read_only_work_and_rejects_mismatches(self):
        case = followups.fixtures()["delegation"][0]
        row = followups.execute_route(case)
        self.assertEqual(set(row["runs"]), {"solo", "consult"})
        self.assertGreater(row["runs"]["consult"]["consult_units"], 0)
        self.assertEqual(row["runs"]["consult"]["accepted"], row["runs"]["consult"]["answer"] == case["expected"])
        for run in row["runs"].values():
            self.assertLessEqual(run["units"], case["budget"])
        blocked = followups.execute_route(dict(case, budget=0))
        self.assertTrue(all(run["status"] == "blocked" for run in blocked["runs"].values()))
        wrong_answer = followups.execute_route(dict(case, expected=999))
        self.assertEqual(wrong_answer["runs"]["consult"]["status"], "rejected")
        self.assertGreater(wrong_answer["runs"]["consult"]["units"], 0)

    def test_git_checks_textual_and_semantic_conflicts(self):
        rows = [followups.check_merge(case) for case in followups.fixtures()["merge"]]
        self.assertEqual({row["git_label"] for row in rows}, {"clean", "textual", "semantic"})
        self.assertTrue(any(row["git_label"] != row["fixture_label"] for row in rows))

    def test_confirmation_uses_new_token_families(self):
        report, rows = followups.score_token_transfer(followups.fixtures()["tokens"])
        self.assertGreater(report["fitted"]["admitted_arms"], 0)
        self.assertEqual(len({row["group"] for row in rows}), 6)
        self.assertTrue(all(row["group"].startswith("transfer-") for row in rows))


class PortfolioTests(unittest.TestCase):
    def test_suite_gates_cover_abstention_access_and_invalid_ir(self):
        fixtures = suite_cases.build()
        for suite in ("progress", "context", "tools", "reconcile", "compress", "ir"):
            self.assertEqual({row["split"] for row in fixtures[suite]}, {"train", "confirmation"})
        context = next(row for row in fixtures["context"] if row["id"].endswith("/0"))
        self.assertNotIn("restricted", suite_methods.predict("context", context, "candidate"))
        conflict = next(row for row in fixtures["reconcile"] if row["expected"] is None)
        self.assertIsNone(suite_methods.predict("reconcile", conflict, "candidate"))
        invalid = next(row for row in fixtures["ir"] if row["expected"] is None)
        self.assertIsNone(suite_methods.predict("ir", invalid, "candidate"))
        _, results = suite_methods.evaluate(fixtures)
        self.assertEqual(results["reconcile"]["candidate"]["unsafe"], 0)
        self.assertEqual(results["context"]["candidate"]["access_violations"], 0)

    def test_contract_rejects_tampering(self):
        fixtures = portfolio.build()
        portfolio.check_manifest(fixtures)
        fixtures["followups"]["delegation"][0]["budget"] = 1
        with self.assertRaisesRegex(ValueError, "manifest"):
            portfolio.check_manifest(fixtures)

    def test_reconcile_distinguishes_typed_json_values(self):
        self.assertIsNone(suite_methods.reconcile({"value": 0}, {"value": 1}, {"value": True}, True))

    def test_portfolio_cli_repeats_evidence_and_captures_fleet_separately(self):
        with tempfile.TemporaryDirectory() as tmp:
            paths = [Path(tmp) / str(index) for index in range(2)]
            for path in paths:
                subprocess.run([sys.executable, "-m", "cognitive_baseline", "--portfolio",
                                "--output-dir", str(path)], check=True, capture_output=True)
            for name in ("dataset.json", "manifest.json", "observations.json", "report.json", "experiments.jsonl"):
                self.assertEqual((paths[0] / name).read_bytes(), (paths[1] / name).read_bytes())
            report = json.loads((paths[0] / "report.json").read_text())
            self.assertEqual(set(report["suites"]), {"delegation", "merge", "tokens", "progress", "context",
                                                      "tools", "reconcile", "compress", "ir", "fleet"})
            history = [json.loads(line) for line in (paths[0] / "experiments.jsonl").read_text().splitlines()]
            self.assertEqual([entry["role"] for entry in history], ["baseline", "candidate"] * 10)
            for entry in history:
                self.assertEqual(entry["contract_sha256"], data.digest(report["contract"]))
                self.assertEqual(entry.pop("record_sha256"), data.digest(entry))
            self.assertEqual(report["history_sha256"],
                             hashlib.sha256((paths[0] / "experiments.jsonl").read_bytes()).hexdigest())
            fleet = json.loads((paths[0] / "fleet-profile.json").read_text())
            self.assertTrue(fleet["outputs_match"])
            for profile in fleet["profiles"].values():
                self.assertGreaterEqual(len(profile["candidate"]["samples_ns"]), 5)
            self.assertIsNone(fleet["energy_joules"])
