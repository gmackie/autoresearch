"""CPU retrieval, routing, extraction and reuse checks on SciFact labels."""

from collections import Counter, defaultdict
import platform
from statistics import median
from time import perf_counter_ns

from . import data, evaluate, portfolio, suite_methods


WORD_BUDGET = 60


def top(scores):
    return sorted(scores, key=lambda key: (-scores[key], key))[:2]


def extract(abstract, query, rank_by_claim):
    indices = range(len(abstract))
    if rank_by_claim:
        indices = sorted(indices, key=lambda i: (-len(query & suite_methods.terms(abstract[i])), i))
    remaining, chosen = WORD_BUDGET, []
    for index in indices:
        size = len(abstract[index].split())
        if size <= remaining:
            chosen.append(index)
            remaining -= size
    return chosen


def score(corpus, claims):
    documents = {row["doc_id"]: row for row in corpus}
    words = {identity: suite_methods.terms(" ".join([doc["title"], *doc["abstract"]]))
             for identity, doc in documents.items()}
    frequency = Counter(term for contents in words.values() for term in contents)
    postings = defaultdict(list)
    for identity, contents in sorted(words.items()):
        for term in sorted(contents):
            postings[term].append(identity)
    build_units = sum(map(len, postings.values()))
    outcomes, compress = [], []
    totals = Counter()
    for claim in claims:
        targets = {int(identity) for identity in claim["evidence"]}
        if not targets:
            continue
        if not targets <= documents.keys():
            raise ValueError("SciFact evidence references a missing document")
        query = sorted(suite_methods.terms(claim["claim"]))
        # Integer weighting keeps the scan and index arithmetic identical.
        weights = {term: len(documents) // frequency[term] for term in query if frequency[term]}
        weighted, overlap = {}, {}
        for identity, terms in words.items():
            matches = set(weights) & terms
            if matches:
                overlap[identity] = len(matches)
                weighted[identity] = sum(weights[term] for term in matches)
        indexed = Counter()
        for term, weight in weights.items():
            for identity in postings[term]:
                indexed[identity] += weight
        scan, lookup, plain = top(weighted), top(indexed), top(overlap)
        if dict(indexed) != weighted or scan != lookup:
            raise ValueError("SciFact direct and indexed routes disagree")
        hit = bool(targets.intersection(scan))
        scan_units = len(documents) * len(query)
        index_units = len(query) + sum(len(postings[term]) for term in weights)
        totals.update({
            "accepted": hit, "scan": scan_units, "index": index_units,
            "weighted_hits": len(targets.intersection(scan)), "overlap_hits": len(targets.intersection(plain)),
            "relevant": len(targets),
        })
        outcomes.append({
            "id": claim["id"], "evidence_documents": sorted(targets), "scan": scan, "indexed": lookup,
            "overlap": plain, "accepted": hit, "scan_units": scan_units, "indexed_units": index_units,
        })

        for identity, annotated in sorted(claim["evidence"].items()):
            evidence = [set(group["sentences"]) for group in annotated]
            abstract = documents[int(identity)]["abstract"]
            if not evidence or any(not group or any(i < 0 or i >= len(abstract) for i in group) for group in evidence):
                raise ValueError("Invalid SciFact sentence evidence")
            expected = set.union(*evidence)
            methods = {}
            for name in ("prefix", "claim_overlap"):
                selected = extract(abstract, set(query), name == "claim_overlap")
                methods[name] = {
                    "sentences": selected, "covered": len(expected.intersection(selected)),
                    "complete": any(group <= set(selected) for group in evidence),
                    "words": sum(len(abstract[i].split()) for i in selected),
                }
            compress.append({"id": claim["id"], "doc_id": identity, "relevant": len(expected), **methods})

    accepted = totals["accepted"]
    scan_cost, indexed_cost = totals["scan"], totals["index"] + build_units
    route_stats = {"roots": len(outcomes), "accepted": accepted}
    delegation = {
        "labeled_claims": len(outcomes), "excluded_without_evidence": len(claims) - len(outcomes),
        "scan": dict(route_stats, build_units=0, total_units=scan_cost,
                     units_per_accepted=evaluate.ratio(scan_cost, accepted)),
        "indexed": dict(route_stats, build_units=build_units, total_units=indexed_cost,
                        units_per_accepted=evaluate.ratio(indexed_cost, accepted)),
    }
    context = {
        "labeled_claims": len(outcomes), "relevant_documents": totals["relevant"],
        "overlap_recall_at_2": evaluate.ratio(totals["overlap_hits"], totals["relevant"]),
        "rarity_recall_at_2": evaluate.ratio(totals["weighted_hits"], totals["relevant"]),
    }
    compression = {
        "claim_documents": len(compress), "word_budget": WORD_BUDGET,
        "relevant_sentences": sum(row["relevant"] for row in compress),
    }
    for name in ("prefix", "claim_overlap"):
        compression[name] = {
            "evidence_recall": evaluate.ratio(sum(row[name]["covered"] for row in compress),
                                              compression["relevant_sentences"]),
            "complete_evidence_sets": sum(row[name]["complete"] for row in compress),
        }
    return {"delegation": delegation, "context": context, "compress": compression}, {
        "retrieval": outcomes, "extraction": compress,
    }


def fleet(corpus):
    documents = sorted(corpus, key=lambda row: row["doc_id"])[:128]
    serialized = tuple(data.encode({"id": row["doc_id"], "abstract": row["abstract"]}) for row in documents)
    metrics, timings = {}, {}
    for name, records in (("unique", serialized), ("repeated", serialized[:16] * 8)):
        baseline, baseline_parses = portfolio.parse_profile(records, False)
        indexed, indexed_parses = portfolio.parse_profile(records, True)
        if baseline != indexed:
            raise ValueError("Public CPU parsing profile output mismatch")
        metrics[name] = {
            "records": len(records), "baseline_parses": baseline_parses, "cached_parses": indexed_parses,
            "output_sha256": data.digest(baseline),
        }
        samples = {"uncached": [], "cached": []}
        for index in range(7):
            order = ("uncached", "cached") if index % 2 == 0 else ("cached", "uncached")
            for method in order:
                started = perf_counter_ns()
                for _ in range(8):
                    portfolio.parse_profile(records, method == "cached")
                samples[method].append(perf_counter_ns() - started)
        timings[name] = {
            method: {"samples_ns": values, "median_ns": median(values)} for method, values in samples.items()
        }
    return metrics, {
        "passes_per_sample": 8, "energy_joules": None, "infrastructure_usd": None,
        "python": platform.python_version(), "system": platform.system(), "architecture": platform.machine(),
        "profiles": timings,
    }
