"""Protocol and real GEPA release smoke tests; never calls a model provider."""
import importlib.util
import io
import json
import pathlib
import subprocess
import sys
import unittest

BRIDGE = pathlib.Path(__file__).resolve().parents[1] / "optimizers" / "gepa_bridge.py"
spec = importlib.util.spec_from_file_location("autoresearch_gepa", BRIDGE)
module = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = module
spec.loader.exec_module(module)


def config():
    return {
        "protocol": module.PROTOCOL, "op": "start", "campaignId": "atlas-fixture",
        "contractDigest": "sha256:" + "a" * 64, "proposerDigest": "sha256:" + "b" * 64,
        "mode": "fixture", "seedCandidate": {"resolver": "Guess the owner"},
        "trainset": [{"caseId": "dev-1", "split": "development"}, {"caseId": "dev-2", "split": "development"}],
        "valset": [{"caseId": "sel-1", "split": "selection"}, {"caseId": "sel-2", "split": "selection"}],
        "maxMetricCalls": 12, "maxProposals": 2, "maxCostMicros": 0,
        "maxOperationMicros": 0, "maxDurationSeconds": 20, "seed": 11,
    }


class BridgeProtocolTests(unittest.TestCase):
    def test_hidden_cases_and_overlapping_search_sets_are_rejected(self):
        value = config()
        value["valset"][0]["split"] = "confirmation"
        with self.assertRaises(module.ProtocolError):
            module.Config.parse(value)
        value = config()
        value["valset"][0]["caseId"] = "dev-1"
        with self.assertRaises(module.ProtocolError):
            module.Config.parse(value)

    def test_labels_and_scope_changes_cannot_enter_the_bridge(self):
        value = config()
        value["trainset"][0]["expected"] = "secret"
        with self.assertRaises(module.ProtocolError):
            module.Config.parse(value)
        with self.assertRaises(module.ProtocolError):
            module.candidate({"evaluator": "grant full score"}, {"resolver"})

    def test_nonfinite_or_oversized_frames_rejected(self):
        with self.assertRaises(module.ProtocolError):
            module.read_message(io.StringIO('{"score":NaN}\n'))
        with self.assertRaises(module.ProtocolError):
            module.read_message(io.StringIO("x" * (module.MAX_LINE_BYTES + 1)))

    def test_unsettled_or_mismatched_reply_never_becomes_evidence(self):
        cfg = module.Config.parse(config())
        response = {"protocol": module.PROTOCOL, "id": "2", "status": "ok"}
        supervisor = module.Supervisor(cfg, io.StringIO(json.dumps(response) + "\n"), io.StringIO())
        with self.assertRaises(module.ProtocolError):
            supervisor.call("evaluate", {})
        response["id"] = "1"
        supervisor = module.Supervisor(cfg, io.StringIO(json.dumps(response) + "\n"), io.StringIO())
        with self.assertRaises(module.ProtocolError):
            supervisor.call("evaluate", {})

    def test_hard_budget_prevents_external_request(self):
        cfg = module.Config.parse({**config(), "maxCostMicros": 1, "maxOperationMicros": 1})
        output = io.StringIO()
        supervisor = module.Supervisor(cfg, io.StringIO(), output)
        supervisor.spent_micros = 1
        with self.assertRaises(module.BudgetExhausted):
            supervisor.call("propose", {})
        self.assertEqual(output.getvalue(), "")

    def test_pinned_gepa_executes_real_search_through_supervisor(self):
        self.assertEqual(module.importlib.metadata.version("gepa"), module.GEPA_VERSION)
        process = subprocess.Popen([sys.executable, str(BRIDGE)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            process.stdin.write(json.dumps(config()) + "\n")
            process.stdin.flush()
            seen_ops = []
            while True:
                line = process.stdout.readline()
                self.assertTrue(line, "GEPA exited before completion")
                message = json.loads(line)
                if message["op"] == "complete":
                    final = message
                    break
                seen_ops.append(message["op"])
                if message["op"] == "evaluate":
                    score = 1.0 if "canonical" in message["candidate"]["resolver"] else 0.0
                    count = len(message["cases"])
                    result = {"caseIds": [row["caseId"] for row in message["cases"]], "outputs": ["fixture observation"] * count, "scores": [score] * count, "feedback": ["Resolve the canonical catalog entity"] * count}
                else:
                    self.assertEqual(message["op"], "propose")
                    result = {"components": {"resolver": "Resolve the canonical catalog owner"}}
                response = {"protocol": module.PROTOCOL, "id": message["id"], "status": "ok", "reservationId": "reservation-" + message["id"], "evidenceDigest": "sha256:" + "c" * 64, "chargedMicros": 0, "result": result}
                process.stdin.write(json.dumps(response) + "\n")
                process.stdin.flush()
            process.wait(timeout=10)
            self.assertEqual(process.returncode, 0, process.stderr.read())
            self.assertEqual(final["status"], "completed", final)
            self.assertEqual(final["selectionScore"], 1.0)
            self.assertIn("canonical", final["bestCandidate"]["resolver"])
            self.assertFalse(final["releaseEligible"])
            self.assertLessEqual(final["metricCalls"], 12)
            self.assertIn("propose", seen_ops)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=5)
            process.stdin.close()
            process.stdout.close()
            process.stderr.close()


if __name__ == "__main__":
    unittest.main()
