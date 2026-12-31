import tempfile
from pathlib import Path
import unittest

from cognitive_baseline import external, external_retrieval, external_telemetry


class ExternalTests(unittest.TestCase):
    def test_pin_verification_refuses_different_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sample"
            path.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "checksum"):
                external.verify(path, {"bytes": 7, "sha256": "0" * 64})

    def test_index_parity_and_cost_include_shared_build(self):
        docs = [
            {"doc_id": 1, "title": "north", "abstract": ["warm air", "cold water"]},
            {"doc_id": 2, "title": "south", "abstract": ["dry air"]},
        ]
        claims = [
            {"id": 1, "claim": "north cold", "evidence": {"1": [{"sentences": [1]}]}},
            {"id": 2, "claim": "unknown", "evidence": {}},
        ]
        metrics, rows = external_retrieval.score(docs, claims)
        routing = metrics["delegation"]
        self.assertEqual(routing["labeled_claims"], 1)
        self.assertEqual(routing["excluded_without_evidence"], 1)
        self.assertEqual(rows["retrieval"][0]["scan"], rows["retrieval"][0]["indexed"])
        self.assertGreater(routing["indexed"]["build_units"], 0)
        self.assertGreaterEqual(routing["indexed"]["total_units"], routing["indexed"]["build_units"])

    def test_nonoverlapping_changes_and_ambiguous_insert_abstention(self):
        edits = external.reconcile_lines(["a\n", "b\n"], ["A\n", "b\n"], ["a\n", "B\n"])
        self.assertEqual(edits, ["A\n", "B\n"])
        self.assertIsNone(external.reconcile_lines(["a\n"], ["x\n", "a\n"], ["y\n", "a\n"]))

    def test_strict_syntax_rejects_extensions(self):
        self.assertTrue(external.parse_json(b'{"a":NaN}', strict=False))
        self.assertFalse(external.parse_json(b'{"a":NaN}', strict=True))
        self.assertTrue(external.parse_json(b'{"a":1,"a":2}', strict=True))

    def test_grouped_forecast_keeps_family_out_and_separates_prefix(self):
        rows = [
            {"id": "a1", "family": "a", "first_tokens": 10, "total_tokens": 100},
            {"id": "a2", "family": "a", "first_tokens": 20, "total_tokens": 200},
            {"id": "b1", "family": "b", "first_tokens": 1000, "total_tokens": 10000},
        ]
        result = external_telemetry.forecast(rows)
        b1 = next(row for row in result if row["id"] == "b1")
        self.assertEqual(b1["constant"]["mean"], 150)
        self.assertEqual(b1["family"], "b")
        self.assertEqual(b1["prefix"]["mean"], 10000)
