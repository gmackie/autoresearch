"""Versioned fixtures and deterministic admission for the CPU-only baseline."""

import hashlib
import json
from pathlib import Path
from random import Random


SEED = 20261228
STRATEGIES = ("solo", "consult")
GROUPS = 36
ROOTS_PER_GROUP = 24
MAX_ATTEMPTS = 2
MERGE_LIMIT = 24
MANIFEST = Path(__file__).with_name("manifest.json")


def encode(value):
    return (json.dumps(value, sort_keys=True, indent=2, allow_nan=False) + "\n").encode("utf-8")


def digest(value):
    return hashlib.sha256(encode(value)).hexdigest()


def reservation(features, strategy):
    """Return the per-attempt root reservation for an admissible strategy."""
    if strategy not in STRATEGIES:
        raise ValueError("Only one writer with optional read-only consultation is supported")
    cap = 300 + 75 * features["scope"] + 50 * features["context"]
    if strategy == "consult":
        if not features["independent"] or features["coupling"] == 2:
            return None
        cap += 200
    return cap if cap <= features["budget"] else None


def simulate(features, strategy, attempts):
    """Replay at most one retry, settling writer and consultant to the same root."""
    if not 1 <= len(attempts) <= MAX_ATTEMPTS:
        raise ValueError("Supply one initial attempt and at most one retry")
    cap = reservation(features, strategy)
    if cap is None:
        return None
    outcome = {"status": "rejected", "attempts": 0, "writer_tokens": 0, "consult_tokens": 0}
    remaining = features["budget"]
    for writer, consult, verified in attempts:
        if remaining < cap:
            outcome["status"] = "budget_exhausted"
            return outcome
        if (type(writer) is not int or type(consult) is not int or type(verified) is not bool
                or writer < 0 or consult < 0 or writer + consult > cap
                or (strategy == "solo" and consult)):
            raise ValueError("Invalid attempt evidence or usage above reservation")
        remaining -= writer + consult
        outcome["attempts"] += 1
        outcome["writer_tokens"] += writer
        outcome["consult_tokens"] += consult
        if verified:
            outcome["status"] = "accepted"
            return outcome
    if len(attempts) < MAX_ATTEMPTS:
        raise ValueError("Missing retry evidence")
    return outcome


def merge_label(base, left, right):
    """Check fixed-coordinate replacements and a cross-field quota invariant."""
    if any(left[index] != right[index] for index in left.keys() & right.keys()):
        return "textual"
    combined = dict(enumerate(base)) | left | right
    return "semantic" if sum(combined.values()) > MERGE_LIMIT else "clean"


def merge_identity(fixture):
    # Left/right order does not make a repeated scenario independent.
    edits = sorted(tuple(edit.items()) for edit in (fixture["left"], fixture["right"]))
    return tuple(fixture["base"]), tuple(edits)


def build():
    rng = Random(SEED)
    merge_rng = Random(SEED + 1)

    def draw(stop, stream=rng):
        # Use only Random.random(), whose stream is guaranteed for a compatible seeder.
        return int(stream.random() * stop)

    groups = [f"template-{index:02d}" for index in range(GROUPS)]
    holdout = set(sorted(groups, key=lambda group: digest([SEED, group]))[:12])
    roots, merges = [], []
    seen_merges = set()
    for group in groups:
        split = "holdout" if group in holdout else "train"
        family_difficulty = draw(31) - 15
        family_overlap = 20 + draw(61, merge_rng)
        for index in range(ROOTS_PER_GROUP):
            identity = {"id": f"{group}/{index:02d}", "group": group, "split": split}
            scope, context, coupling = 1 + draw(3), 1 + draw(3), draw(3)
            features = {
                "scope": scope, "context": context, "coupling": coupling,
                "independent": draw(4) != 0, "budget": (450, 700, 950, 1300, 1700)[draw(5)],
            }
            solo, consult = [], []
            for attempt in range(MAX_ATTEMPTS):
                # The same verification draw and work jitter pair both strategies.
                verification_draw = draw(100)
                threshold = 83 - 7 * scope - 6 * context - 8 * coupling + family_difficulty + 12 * attempt
                writer = 140 + 55 * scope + 35 * context + draw(105)
                benefit = 8 * scope + 6 * context - 20
                solo.append((writer, 0, verification_draw < threshold))
                consult.append((writer - 24 * context, 90 + draw(91),
                                verification_draw < threshold + benefit))
            roots.append(dict(identity, features=features, outcomes={
                "solo": simulate(features, "solo", solo),
                "consult": simulate(features, "consult", consult),
            }))

            for _ in range(64):
                shared_scope = draw(2, merge_rng) == 0
                left_index = draw(2, merge_rng)
                overlap = shared_scope and draw(100, merge_rng) < family_overlap
                right_index = left_index if overlap else 1 - left_index
                base = (2 + draw(7, merge_rng), 2 + draw(7, merge_rng), draw(5, merge_rng))
                max_shift = min(6, MERGE_LIMIT - sum(base))
                left = {left_index: base[left_index] + 1 + draw(max_shift, merge_rng)}
                right = {right_index: base[right_index] + 1 + draw(max_shift, merge_rng)}
                fixture = {"base": base, "left": left, "right": right}
                key = merge_identity(fixture)
                if key not in seen_merges:
                    seen_merges.add(key)
                    break
            else:
                raise ValueError("Unable to generate a unique merge fixture")
            merges.append(dict(identity, features={"shared_scope": shared_scope, "base_quota": sum(base)},
                               fixture=fixture, label=merge_label(base, left, right)))
    return roots, merges


def partition(rows):
    train, holdout = [], []
    membership = {}
    identities = set()
    for row in rows:
        group, split, identity = row["group"], row["split"], row["id"]
        if (split not in ("train", "holdout") or membership.setdefault(group, split) != split
                or identity in identities):
            raise ValueError("Invalid split, group crosses splits, or duplicate case identity")
        identities.add(identity)
        (train if split == "train" else holdout).append(row)
    return train, holdout


def manifest(roots, merges):
    if len({merge_identity(row["fixture"]) for row in merges}) != len(merges):
        raise ValueError("Duplicate merge fixture")
    root_splits, merge_splits = partition(roots), partition(merges)
    splits = {}
    for name, root_rows, merge_rows in zip(("train", "holdout"), root_splits, merge_splits):
        identities = [(row["group"], row["id"]) for row in root_rows]
        if identities != [(row["group"], row["id"]) for row in merge_rows]:
            raise ValueError("Root and merge split membership differ")
        splits[name] = {
            "groups": len({group for group, _ in identities}),
            "cases_per_suite": len(identities),
            "membership_sha256": digest(identities),
            "data_sha256": digest({"roots": root_rows, "merges": merge_rows}),
        }
    return {
        "schema": "autoresearch.cognitive.synthetic.v1",
        "generator": "cognitive_baseline/data.py",
        "source": "repository-authored synthetic fixtures",
        "eligibility": "public synthetic research only",
        "license": "MIT per repository README",
        "seed": SEED,
        "labels": {
            "delegation": "simulated verification and root budget settlement",
            "merge": "fixed-coordinate replacement collision, then quota invariant",
        },
        "dataset_sha256": digest({"roots": roots, "merges": merges}),
        "splits": splits,
    }


def check_manifest(roots, merges):
    expected = json.loads(MANIFEST.read_bytes())
    if manifest(roots, merges) != expected:
        raise ValueError("Generated dataset does not match the pinned manifest")
    return expected
