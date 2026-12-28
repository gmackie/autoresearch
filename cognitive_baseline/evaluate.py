"""Fit transparent CPU baselines and score the frozen synthetic holdout."""

from collections import Counter, defaultdict
import math
from random import Random
from statistics import mean

from .data import SEED, STRATEGIES, reservation


MIN_BUCKET = 12
BOOTSTRAP_REPLICATES = 1000


def ratio(numerator, denominator):
    return round(numerator / denominator, 6) if denominator else None


def spend(outcome):
    return outcome["writer_tokens"] + outcome["consult_tokens"]


def percentile(values, level):
    ordered = sorted(values)
    return ordered[math.ceil(len(ordered) * level) - 1]


def attempt_summary(outcomes):
    costs = [spend(outcome) for outcome in outcomes]
    return {
        "count": len(outcomes),
        "acceptance_probability": ratio(sum(o["status"] == "accepted" for o in outcomes), len(outcomes)),
        "mean_tokens": ratio(sum(costs), len(costs)),
        "p90_tokens": percentile(costs, 0.9),
    }


def attempt_bucket(features):
    return f'{features["scope"]}/{features["context"]}/{features["budget"] >= 950}'


def merge_bucket(features):
    return f'{features["shared_scope"]}/{features["base_quota"] >= 13}'


def merge_summary(rows):
    return {"count": len(rows), "risk_probability": ratio(sum(r["label"] != "clean" for r in rows), len(rows))}


def fit(train, merge_train):
    if not train or not merge_train or any(row["split"] != "train" for row in (*train, *merge_train)):
        raise ValueError("Fit requires exclusively training rows for both suites")
    attempts = {}
    for strategy in STRATEGIES:
        by_bucket = defaultdict(list)
        admitted = []
        for row in train:
            outcome = row["outcomes"][strategy]
            if outcome is not None:
                admitted.append(outcome)
                by_bucket[attempt_bucket(row["features"])].append(outcome)
        attempts[strategy] = {
            "overall": attempt_summary(admitted),
            "buckets": {key: attempt_summary(rows) for key, rows in by_bucket.items() if len(rows) >= MIN_BUCKET},
        }
    by_bucket = defaultdict(list)
    for row in merge_train:
        by_bucket[merge_bucket(row["features"])].append(row)
    return {
        "schema": "autoresearch.cognitive.bucket-model.v1",
        "attempts": attempts,
        "merge": {
            "overall": merge_summary(merge_train),
            "buckets": {key: merge_summary(rows) for key, rows in by_bucket.items() if len(rows) >= MIN_BUCKET},
        },
    }


def predict_attempt(model, features, strategy):
    arm = model["attempts"][strategy]
    return arm["buckets"].get(attempt_bucket(features), arm["overall"])


def choose(model, features, policy):
    eligible = [strategy for strategy in STRATEGIES if reservation(features, strategy) is not None]
    if not eligible:
        return None
    if policy == "solo":
        return "solo"
    if policy == "rules":
        return "consult" if "consult" in eligible and features["scope"] >= 2 and features["budget"] >= 950 else "solo"

    def expected_tokens_per_accepted(strategy):
        prediction = predict_attempt(model, features, strategy)
        probability = prediction["acceptance_probability"]
        return prediction["mean_tokens"] / probability if probability else math.inf

    return min(eligible, key=expected_tokens_per_accepted)


def economics(outcomes):
    statuses = Counter(o["status"] if o is not None else "blocked" for o in outcomes)
    admitted = [o for o in outcomes if o is not None]
    total = sum(map(spend, admitted))
    accepted = statuses["accepted"]
    return {
        "roots": len(outcomes),
        **{status: statuses[status] for status in ("accepted", "rejected", "budget_exhausted", "blocked")},
        "acceptance_rate": ratio(accepted, len(outcomes)),
        "attempts": sum(o["attempts"] for o in admitted),
        "retry_attempts": sum(o["attempts"] - 1 for o in admitted),
        "writer_tokens": sum(o["writer_tokens"] for o in admitted),
        "consult_tokens": sum(o["consult_tokens"] for o in admitted),
        "total_tokens": total,
        "tokens_per_accepted": ratio(total, accepted),
    }


def paired_cost_interval(rows, policy):
    """Resample paired whole groups and recompute the ratio in each draw."""
    clusters = defaultdict(lambda: [0, 0, 0, 0])
    for row in rows:
        totals = clusters[row["group"]]
        for offset, name in ((0, "solo"), (2, policy)):
            outcome = row["routes"][name]["outcome"]
            if outcome is not None:
                totals[offset] += spend(outcome)
                totals[offset + 1] += outcome["status"] == "accepted"
    groups = list(clusters.values())
    rng = Random(SEED)
    differences = []
    for _ in range(BOOTSTRAP_REPLICATES):
        solo_cost, solo_accepted, cost, accepted = map(
            sum, zip(*(groups[int(rng.random() * len(groups))] for _ in groups))
        )
        if accepted and solo_accepted:
            differences.append(cost / accepted - solo_cost / solo_accepted)
    return {
        "groups": len(groups), "seed": SEED, "valid_resamples": len(differences),
        "resamples": BOOTSTRAP_REPLICATES,
        "lower": round(percentile(differences, 0.025), 6) if differences else None,
        "upper": round(percentile(differences, 0.975), 6) if differences else None,
    }


def classification(rows, model):
    # Brier score retains probability information that a 0.5 threshold discards.
    counts = Counter()
    squared_errors = []
    for row in rows:
        probability = row["risk"][model]
        actual = row["label"] != "clean"
        predicted = probability >= 0.5
        correctness = "true" if actual == predicted else "false"
        polarity = "positive" if predicted else "negative"
        counts[f"{correctness}_{polarity}"] += 1
        if actual and not predicted:
            counts[f'missed_{row["label"]}'] += 1
        squared_errors.append((probability - actual) ** 2)
    return {
        "cases": len(rows), "brier": round(mean(squared_errors), 6),
        **{key: counts[key] for key in ("true_positive", "false_positive", "false_negative",
                                         "true_negative", "missed_textual", "missed_semantic")},
    }


def token_errors(rows, model):
    costs = [row["actual_tokens"] for row in rows]
    predictions = [row["predictions"][model] for row in rows]
    gaps = [actual - forecast["p90_tokens"] for actual, forecast in zip(costs, predictions)]
    return {
        "admitted_arms": len(rows),
        "budget_exhausted": sum(row["status"] == "budget_exhausted" for row in rows),
        "mean_absolute_error": round(mean(abs(actual - forecast["mean_tokens"])
                                         for actual, forecast in zip(costs, predictions)), 6),
        "p90_coverage": ratio(sum(gap <= 0 for gap in gaps), len(gaps)),
        "p90_pinball_loss": round(mean(max(0.9 * gap, -0.1 * gap) for gap in gaps), 6),
    }


def score(model, roots, merges):
    if not roots or not merges or any(row["split"] != "holdout" for row in (*roots, *merges)):
        raise ValueError("Score requires exclusively holdout rows for both suites")
    routes, merge_cases, token_cases = [], [], []
    policies = ("solo", "rules", "fitted")
    comparators = ("constant", "fitted")
    for row in roots:
        features = row["features"]
        actions = {}
        for policy in policies:
            choice = choose(model, features, policy)
            actions[policy] = {"strategy": choice, "outcome": row["outcomes"].get(choice)}
        for strategy, outcome in row["outcomes"].items():
            if outcome is not None:
                token_cases.append({
                    "id": row["id"], "group": row["group"], "strategy": strategy,
                    "actual_tokens": spend(outcome), "status": outcome["status"],
                    "predictions": {
                        "constant": model["attempts"][strategy]["overall"],
                        "fitted": predict_attempt(model, features, strategy),
                    },
                })
        routes.append({"id": row["id"], "group": row["group"], "routes": actions})

    for row in merges:
        merge_model = model["merge"]
        key = merge_bucket(row["features"])
        merge_cases.append({
            "id": row["id"], "group": row["group"], "label": row["label"],
            "risk": {
                "constant": merge_model["overall"]["risk_probability"],
                "fitted": merge_model["buckets"].get(key, merge_model["overall"])["risk_probability"],
            },
        })

    observations = {"routing": routes, "merge": merge_cases, "tokens": token_cases}
    routing = {name: economics([row["routes"][name]["outcome"] for row in routes]) for name in policies}
    solo_accepted = routing["solo"]["accepted"]
    for metrics in routing.values():
        delta = metrics["accepted"] - solo_accepted
        metrics["accepted_delta_vs_solo"] = delta
        metrics["acceptance_gate_passed"] = delta >= 0
    report = {
        "routing": routing,
        "exploratory_paired_tokens_per_accepted_delta_vs_solo": {
            name: paired_cost_interval(routes, name) for name in ("rules", "fitted")
        },
        "merge": {name: classification(merge_cases, name) for name in comparators},
        "merge_label_counts": dict(Counter(row["label"] for row in merge_cases)),
        "tokens": {name: token_errors(token_cases, name) for name in comparators},
    }
    return observations, report
