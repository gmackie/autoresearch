"""Public benchmark telemetry scored from numeric Parquet projections only."""

from collections import Counter, defaultdict
from statistics import mean

from . import evaluate


INPUT = "gen_ai.usage.input_tokens"
OUTPUT = "gen_ai.usage.output_tokens"
PARQUET_COLUMNS = (
    "benchmark", "success", "status", "total_tokens",
    "spans.list.element.start_time", f"spans.list.element.attributes.{INPUT}",
    f"spans.list.element.attributes.{OUTPUT}",
)


def load(paths):
    try:
        import pyarrow
        from pyarrow import parquet
    except ImportError as error:
        raise ValueError("External validation requires pyarrow==20.0.0") from error
    if pyarrow.__version__ != "20.0.0":
        raise ValueError("Use pyarrow==20.0.0 for the pinned Parquet projection")

    rows, exclusions, statuses = [], Counter(), Counter()
    for path in paths:
        table = parquet.ParquetFile(path).read(columns=PARQUET_COLUMNS, use_threads=False)
        for index, record in enumerate(table.to_pylist()):
            identity = f"{path.stem}/{index}"
            statuses[record["status"] or "unknown"] += 1
            raw = record["spans"] or []
            calls = []
            for span in raw:
                attrs = (span or {}).get("attributes") or {}
                start = (span or {}).get("start_time")
                incoming, outgoing = attrs.get(INPUT), attrs.get(OUTPUT)
                if start and type(incoming) is int and type(outgoing) is int and min(incoming, outgoing) >= 0:
                    calls.append((start, incoming, outgoing))
            calls.sort(key=lambda call: call[0])
            if not record["benchmark"] or not calls or sum(calls[0][1:]) <= 0:
                exclusions["missing_positive_first_call"] += 1
                continue
            recorded = sum(incoming + outgoing for _, incoming, outgoing in calls)
            if len(raw) != len(calls) or recorded != record["total_tokens"]:
                exclusions["incomplete_or_mismatched_usage"] += 1
                continue
            prefix = calls[:3]
            rows.append({
                "id": identity, "family": record["benchmark"], "first_tokens": sum(calls[0][1:]),
                "total_tokens": recorded, "success": record["success"],
                "complete_prefix": len(prefix) == 3,
                "repeated_volume": len({(incoming, outgoing) for _, incoming, outgoing in prefix}) == 1,
                "zero_outputs": sum(outgoing == 0 for _, _, outgoing in prefix),
            })
    return rows, dict(exclusions), dict(statuses)


def forecast(rows):
    grouped = defaultdict(list)
    for row in rows:
        grouped[row["family"]].append(row)
    if len(grouped) < 2:
        raise ValueError("Public telemetry requires at least two independent benchmark families")
    observations = []
    for family, held_out in sorted(grouped.items()):
        train = [row for other, group in grouped.items() if other != family for row in group]
        totals = [row["total_tokens"] for row in train]
        multipliers = [row["total_tokens"] / row["first_tokens"] for row in train]
        constant = {"mean": mean(totals), "p90": evaluate.percentile(totals, 0.9)}
        scale, tail = mean(multipliers), evaluate.percentile(multipliers, 0.9)
        for row in held_out:
            first = row["first_tokens"]
            observations.append({
                "id": row["id"], "family": family, "first_tokens": first, "actual": row["total_tokens"],
                "constant": constant, "prefix": {"mean": round(first * scale), "p90": round(first * tail)},
            })
    return observations


def errors(observations, role):
    absolute = [abs(row["actual"] - row[role]["mean"]) for row in observations]
    tail_gaps = [row["actual"] - row[role]["p90"] for row in observations]
    return {
        "cases": len(observations),
        "mae": round(mean(absolute), 6),
        "p90_coverage": evaluate.ratio(sum(gap <= 0 for gap in tail_gaps), len(tail_gaps)),
        "p90_pinball_loss": round(mean(max(0.9 * gap, -0.1 * gap) for gap in tail_gaps), 6),
    }


def progress(rows):
    eligible = [row for row in rows if row["complete_prefix"] and type(row["success"]) is bool]
    observations = []
    for family in sorted({row["family"] for row in eligible}):
        train = [row for row in eligible if row["family"] != family]
        majority_failed = sum(not row["success"] for row in train) * 2 > len(train)
        for row in eligible:
            if row["family"] == family:
                observations.append({
                    "id": row["id"], "family": family, "failed": not row["success"],
                    "majority": majority_failed,
                    "repetition": row["repeated_volume"] or row["zero_outputs"] >= 2,
                })
    metrics = {}
    for role in ("majority", "repetition"):
        metrics[role] = {
            "cases": len(observations), "failed": sum(row["failed"] for row in observations),
            "correct": sum(row[role] == row["failed"] for row in observations),
            "false_alarm": sum(row[role] and not row["failed"] for row in observations),
            "missed_failure": sum(not row[role] and row["failed"] for row in observations),
        }
    return metrics, observations


def score(paths):
    rows, exclusions, statuses = load(paths)
    tokens = forecast(rows)
    families = {family: [row for row in tokens if row["family"] == family]
                for family in sorted({row["family"] for row in tokens})}
    roles = ("constant", "prefix")
    token_metrics = {
        "scope": "retained published chat-span tokens",
        "source_status_counts": statuses, "exclusions": exclusions,
        "held_out_families": len(families),
        "by_family": {family: {role: errors(held_out, role) for role in roles}
                      for family, held_out in families.items()},
        **{role: errors(tokens, role) for role in roles},
    }
    progress_metrics, progress_observations = progress(rows)
    return {"token": token_metrics, "progress_proxy": progress_metrics}, {
        "tokens": tokens, "progress_proxy": progress_observations,
    }
