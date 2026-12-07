#!/usr/bin/env python3
"""GEPA 0.1.4 search over a supervised, budgeted JSON-lines transport.

The supervisor owns model credentials, evaluation, charging and durable evidence.
This process sees search case IDs and approved feedback only; it cannot confirm or
release a candidate. Run inside a no-network sandbox with a wall-clock limit.
"""

from __future__ import annotations

import importlib.metadata
import json
import math
import re
import sys
import time
from dataclasses import dataclass
from typing import Any, TextIO

PROTOCOL = "autoresearch.gepa.v1"
GEPA_VERSION = "0.1.4"
MAX_LINE_BYTES = 1_000_000
MAX_COMPONENT_BYTES = 200_000
DIGEST = re.compile(r"^sha256:[a-f0-9]{64}$")
IDENTIFIER = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$")


class ProtocolError(RuntimeError):
    pass


class BudgetExhausted(RuntimeError):
    pass


def _reject_constant(_: str) -> None:
    raise ProtocolError("Nonfinite JSON value")


def read_message(stream: TextIO) -> dict[str, Any]:
    line = stream.readline(MAX_LINE_BYTES + 1)
    if not line or not line.endswith("\n") or len(line.encode("utf-8")) > MAX_LINE_BYTES:
        raise ProtocolError("Missing or oversized protocol frame")
    value = json.loads(line, parse_constant=_reject_constant)
    if not isinstance(value, dict):
        raise ProtocolError("Protocol frame must be an object")
    return value


def write_message(stream: TextIO, value: dict[str, Any]) -> None:
    encoded = json.dumps(value, separators=(",", ":"), allow_nan=False)
    if len(encoded.encode("utf-8")) > MAX_LINE_BYTES:
        raise ProtocolError("Outbound protocol frame exceeded its limit")
    stream.write(encoded + "\n")
    stream.flush()


def integer(value: Any, label: str, minimum: int, maximum: int) -> int:
    if type(value) is not int or not minimum <= value <= maximum:
        raise ProtocolError("Invalid " + label)
    return value


def candidate(value: Any, keys: set[str] | None = None) -> dict[str, str]:
    if not isinstance(value, dict) or not value or len(value) > 32:
        raise ProtocolError("Candidate must have 1–32 text components")
    if keys is not None and set(value) != keys:
        raise ProtocolError("Proposal changed the allowed component scope")
    for key, text in value.items():
        if not IDENTIFIER.fullmatch(key) or not isinstance(text, str) or len(text.encode("utf-8")) > MAX_COMPONENT_BYTES:
            raise ProtocolError("Invalid candidate component")
    return dict(value)


@dataclass(frozen=True)
class Config:
    campaign_id: str
    contract_digest: str
    proposer_digest: str
    mode: str
    seed_candidate: dict[str, str]
    trainset: list[dict[str, str]]
    valset: list[dict[str, str]]
    max_metric_calls: int
    max_proposals: int
    max_cost_micros: int
    max_operation_micros: int
    max_duration_seconds: int
    seed: int

    @staticmethod
    def parse(value: dict[str, Any]) -> "Config":
        if value.get("protocol") != PROTOCOL or value.get("op") != "start":
            raise ProtocolError("Unsupported start protocol")
        campaign_id = value.get("campaignId")
        if not isinstance(campaign_id, str) or not IDENTIFIER.fullmatch(campaign_id):
            raise ProtocolError("Invalid campaign identity")
        for key in ("contractDigest", "proposerDigest"):
            if not isinstance(value.get(key), str) or not DIGEST.fullmatch(value[key]):
                raise ProtocolError("A pinned contract and proposer are required")
        mode = value.get("mode")
        if mode not in ("fixture", "live"):
            raise ProtocolError("Invalid execution mode")
        datasets: list[list[dict[str, str]]] = []
        seen: set[str] = set()
        for key, split in (("trainset", "development"), ("valset", "selection")):
            rows = value.get(key)
            if not isinstance(rows, list) or not 1 <= len(rows) <= 10_000:
                raise ProtocolError("Explicit nonempty development and selection sets are required")
            cleaned = []
            for row in rows:
                if not isinstance(row, dict) or set(row) != {"caseId", "split"} or row.get("split") != split:
                    raise ProtocolError("Only opaque search case IDs may enter GEPA")
                case_id = row.get("caseId")
                if not isinstance(case_id, str) or not IDENTIFIER.fullmatch(case_id) or case_id in seen:
                    raise ProtocolError("Search case IDs must be unique and disjoint")
                seen.add(case_id)
                cleaned.append({"caseId": case_id, "split": split})
            datasets.append(cleaned)
        max_cost = integer(value.get("maxCostMicros"), "cost ceiling", 0, 10**12)
        operation_cost = integer(value.get("maxOperationMicros"), "operation cost ceiling", 0, max_cost)
        if mode == "live" and operation_cost == 0:
            raise ProtocolError("Live operations require a positive reserved cost ceiling")
        return Config(
            campaign_id, value["contractDigest"], value["proposerDigest"], mode,
            candidate(value.get("seedCandidate")), datasets[0], datasets[1],
            integer(value.get("maxMetricCalls"), "evaluation count", len(datasets[1]), 1_000_000),
            integer(value.get("maxProposals"), "proposal count", 1, 10_000),
            max_cost, operation_cost,
            integer(value.get("maxDurationSeconds"), "wall-clock budget", 1, 86_400),
            integer(value.get("seed", 0), "random seed", 0, 2**32 - 1),
        )


class Supervisor:
    def __init__(self, config: Config, incoming: TextIO, outgoing: TextIO):
        self.config = config
        self.incoming = incoming
        self.outgoing = outgoing
        self.request_count = 0
        self.metric_calls = 0
        self.proposals = 0
        self.spent_micros = 0
        self.started = time.monotonic()

    def call(self, op: str, payload: dict[str, Any]) -> dict[str, Any]:
        if time.monotonic() - self.started >= self.config.max_duration_seconds:
            raise BudgetExhausted("Wall-clock budget exhausted")
        if self.spent_micros + self.config.max_operation_micros > self.config.max_cost_micros:
            raise BudgetExhausted("Cost reservation would exceed the ceiling")
        self.request_count += 1
        request_id = str(self.request_count)
        write_message(self.outgoing, {
            "protocol": PROTOCOL, "id": request_id, "op": op,
            "campaignId": self.config.campaign_id, "contractDigest": self.config.contract_digest,
            "proposerDigest": self.config.proposer_digest, "mode": self.config.mode,
            "maxChargeMicros": self.config.max_operation_micros, **payload,
        })
        # The host enforces the I/O deadline and kills the isolated process on a timeout.
        response = read_message(self.incoming)
        if response.get("protocol") != PROTOCOL or response.get("id") != request_id:
            raise ProtocolError("Supervisor response identity mismatch")
        if response.get("status") == "budget_exhausted":
            raise BudgetExhausted("Supervisor refused a budget reservation")
        if response.get("status") != "ok":
            raise ProtocolError("Operation outcome unknown or rejected; supervisor must reconcile")
        if not isinstance(response.get("reservationId"), str) or not IDENTIFIER.fullmatch(response["reservationId"]):
            raise ProtocolError("A settled operation reservation is required")
        if not isinstance(response.get("evidenceDigest"), str) or not DIGEST.fullmatch(response["evidenceDigest"]):
            raise ProtocolError("A canonical evidence receipt is required")
        charged = integer(response.get("chargedMicros"), "settled charge", 0, self.config.max_operation_micros)
        self.spent_micros += charged
        result = response.get("result")
        if not isinstance(result, dict):
            raise ProtocolError("Supervisor result must be an object")
        return result


class SupervisedAdapter:
    def __init__(self, supervisor: Supervisor, batch_type: Any):
        self.supervisor = supervisor
        self.batch_type = batch_type

    def evaluate(self, batch: list[dict[str, str]], current: dict[str, str], capture_traces: bool = False) -> Any:
        if self.supervisor.metric_calls + len(batch) > self.supervisor.config.max_metric_calls:
            raise BudgetExhausted("Evaluation would exceed the hard call ceiling")
        current = candidate(current, set(self.supervisor.config.seed_candidate))
        result = self.supervisor.call("evaluate", {"candidate": current, "cases": batch, "captureTraces": capture_traces})
        self.supervisor.metric_calls += len(batch)
        if result.get("caseIds") != [row["caseId"] for row in batch]:
            raise ProtocolError("Evaluator changed case order or coverage")
        outputs, scores, feedback = result.get("outputs"), result.get("scores"), result.get("feedback")
        if not all(isinstance(rows, list) and len(rows) == len(batch) for rows in (outputs, scores, feedback)):
            raise ProtocolError("Incomplete evaluation evidence")
        if any(type(score) not in (int, float) or not math.isfinite(score) or not 0 <= score <= 1 for score in scores):
            raise ProtocolError("Evaluation scores must be finite in [0,1]")
        if any(not isinstance(text, str) or len(text) > 16_000 for text in feedback):
            raise ProtocolError("Invalid approved search feedback")
        trajectories = [{"caseId": row["caseId"], "output": output, "feedback": text, "score": score} for row, output, text, score in zip(batch, outputs, feedback, scores)]
        return self.batch_type(outputs=outputs, scores=scores, trajectories=trajectories if capture_traces else None, num_metric_calls=len(batch))

    def make_reflective_dataset(self, current: dict[str, str], evaluation: Any, components: list[str]) -> dict[str, list[dict[str, Any]]]:
        if not evaluation.trajectories:
            raise ProtocolError("Reflection requires approved evaluator trajectories")
        return {component: [{"Inputs": {"caseId": row["caseId"]}, "Generated Outputs": row["output"], "Feedback": row["feedback"], "score": row["score"]} for row in evaluation.trajectories] for component in components}

    def propose_new_texts(self, current: dict[str, str], reflective_dataset: dict[str, Any], components_to_update: list[str]) -> dict[str, str]:
        if self.supervisor.proposals >= self.supervisor.config.max_proposals:
            raise BudgetExhausted("Proposal count exhausted")
        if not components_to_update or not set(components_to_update).issubset(self.supervisor.config.seed_candidate):
            raise ProtocolError("Invalid mutation scope")
        self.supervisor.proposals += 1
        result = self.supervisor.call("propose", {"candidate": current, "reflectiveDataset": reflective_dataset, "componentsToUpdate": components_to_update})
        return candidate(result.get("components"), set(components_to_update))


class QuietLogger:
    def log(self, _: Any) -> None:
        pass


def run(config: Config, supervisor: Supervisor) -> dict[str, Any]:
    if importlib.metadata.version("gepa") != GEPA_VERSION:
        raise ProtocolError("Install the exact hash-locked GEPA release")
    from gepa import optimize
    from gepa.core.adapter import EvaluationBatch

    adapter = SupervisedAdapter(supervisor, EvaluationBatch)
    result = optimize(
        seed_candidate=config.seed_candidate, trainset=config.trainset, valset=config.valset,
        adapter=adapter, max_metric_calls=config.max_metric_calls,
        reflection_minibatch_size=min(3, len(config.trainset)),
        seed=config.seed, raise_on_exception=True, logger=QuietLogger(),
        use_merge=False, cache_evaluation=False, use_cloudpickle=False,
        use_wandb=False, use_mlflow=False, display_progress_bar=False,
    )
    return {
        "status": "completed", "bestCandidate": result.best_candidate,
        "selectionScore": result.val_aggregate_scores[result.best_idx],
        "candidateCount": result.num_candidates, "releaseEligible": False,
    }


def main() -> int:
    supervisor: Supervisor | None = None
    try:
        config = Config.parse(read_message(sys.stdin))
        supervisor = Supervisor(config, sys.stdin, sys.stdout)
        result = run(config, supervisor)
    except BudgetExhausted:
        result = {"status": "budget_exhausted", "releaseEligible": False, "bestCandidate": None}
    except Exception as error:
        # Error class only. Dependency/provider errors can contain prompts or credentials.
        result = {"status": "failed", "errorCode": type(error).__name__, "releaseEligible": False}
    result.update({"protocol": PROTOCOL, "op": "complete", "gepaVersion": GEPA_VERSION,
                   "costStatus": "uncertain" if result["status"] == "failed" else "requires_ledger_reconciliation"})
    if supervisor is not None:
        result.update({"metricCalls": supervisor.metric_calls, "proposals": supervisor.proposals, "spentMicros": supervisor.spent_micros})
    write_message(sys.stdout, result)
    return 0 if result["status"] in ("completed", "budget_exhausted") else 1


if __name__ == "__main__":
    raise SystemExit(main())
