"""Run the ten-suite CPU portfolio and seal its local experiment history."""

import hashlib
import json
from pathlib import Path
import platform
from statistics import median
from time import perf_counter_ns

from . import data, followups, suite_cases, suite_methods


MANIFEST = Path(__file__).with_name("portfolio_manifest.json")
ROLES = suite_methods.ROLES
AUTOLAB_SOURCES = {
    "checkpoint_evaluator_commit": "f0bc704be3ae92368d26224d3f0d6a4d1118b1e5",
    "compatibility_commit": "a5659f7f273fa3d24067c8f6dded3453b87bdc72",
    "compatibility_notes": "docs/autolab-recovery.md",
    "interrupted_baseline_commit": "304d760eb94c05b293f92be7eccf263b223759a5",
    "live_dispatch": "disabled",
}
METHODS = {
    "delegation": ("solo-scan", "read-only-index"),
    "merge": ("fixed-coordinate", "git-and-config-oracle"),
    "tokens": ("v1-strategy-constant", "v1-bucket-model"),
    "progress": ("failure-tail", "repeated-action-and-state"),
    "context": ("term-overlap", "rarity-weighted-overlap"),
    "tools": ("term-overlap", "compatible-alias-and-overlap"),
    "reconcile": ("flat-three-way", "nested-three-way"),
    "compress": ("prefix-lines", "evidence-lines-first"),
    "ir": ("strict-translation", "bounded-numeric-repair"),
    "fleet": ("uncached-json-parse", "cached-exact-input"),
}


def build():
    return {"followups": followups.fixtures(), "additional": suite_cases.build()}


def manifest(fixtures):
    suites = {}
    for suite, rows in (fixtures["followups"] | fixtures["additional"]).items():
        train, confirmation = [], []
        groups, identities = {}, set()
        for row in rows:
            split, group, identity = row["split"], row["group"], row["id"]
            if (split not in ("train", "confirmation") or groups.setdefault(group, split) != split
                    or identity in identities):
                raise ValueError(f"Invalid split, overlapping group or duplicate case in {suite}")
            identities.add(identity)
            (train if split == "train" else confirmation).append(row)
        if not confirmation:
            raise ValueError(f"Missing confirmation cases in {suite}")
        suites[suite] = {
            name: {
                "cases": len(partition),
                "groups": len({row["group"] for row in partition}),
                "membership_sha256": data.digest([(row["group"], row["id"]) for row in partition]),
                "cases_sha256": data.digest(partition),
            }
            for name, partition in (("train", train), ("confirmation", confirmation))
        }
    pinned = json.loads(data.MANIFEST.read_bytes())
    return {
        "schema": "autoresearch.cognitive.portfolio-dataset.v1",
        "provenance": "authored local synthetic fixtures and a separate token transfer generator",
        "license": "MIT per repository README",
        "v1_token_training_sha256": pinned["splits"]["train"]["data_sha256"],
        "dataset_sha256": data.digest(fixtures),
        "suites": suites,
    }


def check_manifest(fixtures):
    pinned = json.loads(MANIFEST.read_bytes())
    if manifest(fixtures) != pinned:
        raise ValueError("Portfolio dataset does not match the pinned manifest")
    return pinned


def parse_profile(records, cached):
    cache = {}
    output = []
    parses = 0
    for record in records:
        if cached and record in cache:
            value = cache[record]
        else:
            value = json.loads(record)["id"]
            parses += 1
            if cached:
                cache[record] = value
        output.append(value)
    return output, parses


def fleet_profiles(cases):
    observations = []
    samples = {}
    for row in cases:
        if row["split"] != "confirmation":
            continue
        distinct, repeats = row["input"]["distinct"], row["input"]["repeats"]
        records = tuple(f'{{"id":{item}}}' for item in range(distinct)) * repeats
        baseline, baseline_parses = parse_profile(records, False)
        candidate, candidate_parses = parse_profile(records, True)
        if baseline != candidate or sum(baseline) != repeats * row["expected"]:
            raise ValueError("Fleet profile does not match authored oracle or baseline")
        observations.append({
            "id": row["id"], "group": row["group"], "records": len(records),
            "baseline_json_parses": baseline_parses, "candidate_json_parses": candidate_parses,
            "output_sha256": data.digest(baseline),
        })
        samples[row["id"]] = {role: [] for role in ROLES}
        for trial in range(7):
            # Alternate order to reduce ordering bias. Every pass uses a cold cache.
            for role in (ROLES if trial % 2 == 0 else reversed(ROLES)):
                started = perf_counter_ns()
                for _ in range(32):
                    parse_profile(records, cached=role == "candidate")
                samples[row["id"]][role].append(perf_counter_ns() - started)
    metrics = {
        role: {"cases": len(observations), "json_parses": sum(row[f"{role}_json_parses"] for row in observations)}
        for role in ROLES
    }
    profile = {
        "schema": "autoresearch.cognitive.fleet-timing.v1",
        "device": "cpu", "system": platform.system(), "architecture": platform.machine(),
        "python": platform.python_version(), "outputs_match": True, "passes_per_sample": 32,
        "energy_joules": None, "infrastructure_usd": None,
        "profiles": {
            identity: {role: {"samples_ns": values, "median_ns": median(values)}
                       for role, values in durations.items()}
            for identity, durations in samples.items()
        },
    }
    return observations, metrics, profile


def run(fixtures, pinned):
    source_paths = ("__main__.py", "data.py", "evaluate.py", "followups.py",
                    "portfolio.py", "suite_cases.py", "suite_methods.py")
    sources = {name: hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest()
               for name in source_paths}
    observations, metrics = followups.run(fixtures["followups"])
    other_observations, other_metrics = suite_methods.evaluate(fixtures["additional"])
    observations.update(other_observations)
    metrics.update(other_metrics)
    observations["fleet"], metrics["fleet"], timings = fleet_profiles(fixtures["additional"]["fleet"])
    contract = {
        "schema": "autoresearch.cognitive.portfolio.v1",
        "dataset_sha256": pinned["dataset_sha256"], "manifest_sha256": data.digest(pinned),
        "mode": "local-synthetic", "sources": sources, "methods": METHODS,
        "autolab_lineage": AUTOLAB_SOURCES,
        "provider_calls": 0, "provider_usd": 0, "infrastructure_usd": None,
    }
    contract_digest = data.digest(contract)
    timings["contract_sha256"] = contract_digest
    timings["fleet_observations_sha256"] = data.digest(observations["fleet"])
    records = []
    for suite, methods in METHODS.items():
        for role, method in zip(ROLES, methods):
            record = {
                "schema": "autoresearch.cognitive.experiment.v1",
                "suite": suite, "role": role, "method": method,
                "contract_sha256": contract_digest,
                "dataset_sha256": pinned["suites"][suite]["confirmation"]["cases_sha256"],
                "observations_sha256": data.digest(observations[suite]),
                "metrics": metrics[suite][role],
                "state": "observed", "promotion": "ineligible",
            }
            records.append(json.dumps(dict(record, record_sha256=data.digest(record)), sort_keys=True))
    history = ("\n".join(records) + "\n").encode("utf-8")
    report = {
        "contract": contract, "contract_sha256": contract_digest, "suites": metrics,
        "observations_sha256": data.digest(observations),
        "history_sha256": hashlib.sha256(history).hexdigest(),
    }
    return {
        "dataset.json": data.encode(fixtures), "manifest.json": data.encode(pinned),
        "observations.json": data.encode(observations), "experiments.jsonl": history,
        "fleet-profile.json": data.encode(timings), "report.json": data.encode(report),
    }
