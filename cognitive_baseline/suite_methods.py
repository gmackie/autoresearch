"""Fixed methods and case-level scoring for the additional CPU suites."""

from collections import Counter
import json
import re

from .data import encode
from .evaluate import ratio


ROLES = ("baseline", "candidate")
MISSING = object()


def terms(text):
    return set(re.findall(r"[a-z0-9]+", text.lower()))


def rank(given, candidate, tools=False):
    query = terms(given["query"])
    items = [item for item in given["items"] if item.get("allowed", True)]
    if tools and candidate:
        available = set(given["available_args"])
        items = [item for item in items if set(item["args"]) <= available]
    item_terms = {item["id"]: terms(item["text"]) for item in items}
    frequency = Counter(word for words in item_terms.values() for word in words)
    scores = {}
    for item in items:
        matching = query & item_terms[item["id"]]
        score = len(matching)
        if candidate:
            score = sum(len(items) - frequency[word] + 1 for word in matching)
            if tools:
                score += 2 * len(query & set(item["aliases"]))
        if score:
            scores[item["id"]] = score
    return sorted(scores, key=lambda identity: (-scores[identity], identity))[:1 if tools else 2]


def reconcile(base, left, right, recursive):
    output = {}
    for key in sorted(base.keys() | left.keys() | right.keys()):
        original, ours, theirs = (mapping.get(key, MISSING) for mapping in (base, left, right))
        # JSON booleans and numbers are distinct even though bool subclasses int.
        original_key, ours_key, theirs_key = (
            MISSING if value is MISSING else encode(value) for value in (original, ours, theirs)
        )
        if ours_key == theirs_key or theirs_key == original_key:
            value = ours
        elif ours_key == original_key:
            value = theirs
        elif recursive and all(isinstance(item, dict) for item in (original, ours, theirs)):
            value = reconcile(original, ours, theirs, recursive=True)
            if value is None:
                return None
        else:
            return None
        if value is not MISSING:
            output[key] = value
    return output


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate object key")
    return result


def translate(source, repair):
    try:
        parsed = json.loads(source, object_pairs_hook=unique_object)
    except ValueError:
        return None
    if not isinstance(parsed, dict) or set(parsed) != {"op", "amount"} or parsed["op"] not in ("limit", "skip"):
        return None
    amount = parsed["amount"]
    if repair and isinstance(amount, str) and re.fullmatch(r"[0-9]{1,3}", amount):
        amount = int(amount)
    if type(amount) is not int or not 0 <= amount <= 100:
        return None
    return {"action": parsed["op"], "value": amount}


def compress(given, evidence_first):
    lines = given["lines"]
    if evidence_first:
        lines = [line for line in lines if re.search(r"\[E[0-9]+\]", line)]
    chosen, remaining = [], given["cap"]
    for line in lines:
        words = len(line.split())
        if words > remaining:
            break
        remaining -= words
        chosen.append(line)
    return chosen


def predict(suite, row, role):
    given = row["input"]
    candidate = role == "candidate"
    if suite == "progress":
        if candidate:
            attempts, states = given["attempts"][-3:], given["states"][-3:]
            return len(attempts) == 3 and len(set(attempts)) == 1 and len(set(states)) == 1
        return sum(given["failures"][-3:]) >= 3
    if suite in ("context", "tools"):
        return rank(given, candidate, tools=suite == "tools")
    if suite == "reconcile":
        return reconcile(given["base"], given["left"], given["right"], candidate)
    if suite == "compress":
        return compress(given, candidate)
    if suite == "ir":
        return translate(given, candidate)
    raise ValueError(f"Unknown suite: {suite}")


def score(suite, row, actual):
    expected = row["expected"]
    if suite in ("context", "tools", "compress"):
        matched = len(set(expected) & set(actual))
        given = row["input"]
        result = {"correct": set(actual) == set(expected), "relevant": len(expected), "matched": matched}
        if suite == "context":
            allowed = {item["id"] for item in given["items"] if item["allowed"]}
            result["access_violations"] = len(set(actual) - allowed)
        elif suite == "tools":
            compatible = {item["id"] for item in given["items"] if set(item["args"]) <= set(given["available_args"])}
            result["incompatible"] = len(set(actual) - compatible)
        else:
            tokens = sum(len(line.split()) for line in actual)
            result["words"] = tokens
            result["over_budget"] = tokens > given["cap"]
        return result
    if suite in ("reconcile", "ir"):
        return {
            "correct": actual == expected, "abstained": actual is None,
            "unsafe": actual is not None and actual != expected,
        }
    return {"correct": actual == expected, "false_alarm": actual and not expected, "missed": expected and not actual}


def evaluate(fixtures):
    evidence, results = {}, {}
    for suite, rows in fixtures.items():
        if suite == "fleet":
            continue
        observations = []
        for row in rows:
            if row["split"] != "confirmation":
                continue
            predictions = {role: predict(suite, row, role) for role in ROLES}
            observations.append({
                "id": row["id"], "group": row["group"], "expected": row["expected"],
                "predictions": predictions, "scores": {role: score(suite, row, actual)
                                                     for role, actual in predictions.items()},
            })
        evidence[suite] = observations
        results[suite] = {}
        for role in ROLES:
            totals = Counter()
            for observation in observations:
                totals.update(observation["scores"][role])
            metrics = {"cases": len(observations), **totals}
            if "relevant" in totals:
                metrics["recall"] = ratio(totals["matched"], totals["relevant"])
            results[suite][role] = metrics
    return evidence, results
