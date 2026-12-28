"""Rescore the public SAM replication outcomes with a repository holdout."""

import argparse
from collections import defaultdict
import csv
import hashlib
import json
from pathlib import Path
import re
from statistics import mean

from . import data, evaluate, external


MANIFEST = Path(__file__).with_name("grouped_merge_manifest.json")
PUBLISHED_TABLE = re.compile(r'<script type="application/json" data-for="rq2">(.*?)</script>', re.S)
CASE_LINK = re.compile(
    r'<a href="\s*https://github\.com/([^/]+/[^/]+)/commit/([0-9a-f]{40})"[^>]*>([^<]+)</a>'
)
REPO_ALIASES = {"metamx/druid": "apache/druid"}


def load_rows(paths, pilot):
    appendix = paths["appendix.html"].read_text(encoding="utf-8")
    tables = PUBLISHED_TABLE.findall(appendix)
    if len(tables) != 1:
        raise ValueError("Expected exactly one SAM replication table")
    columns = json.loads(tables[0])["x"]["data"]
    reported = {}
    for html, declaration, gold, decision in zip(*columns[:4], strict=True):
        link = CASE_LINK.fullmatch(html)
        if not link or gold not in {"Yes", "No"} or decision not in {"Yes", "No", "Yes*"}:
            raise ValueError("Unexpected SAM replication table row")
        repo, commit, target = link.groups()
        key = repo.lower(), commit, target.split("$")[0], declaration
        if key in reported:
            raise ValueError(f"Ambiguous SAM replication key: {key}")
        reported[key] = gold, decision

    rows = []
    with paths["sam-sample-semantic-conflicts.csv"].open(encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream):
            repo = row["Project"].strip().removeprefix("https://github.com/").lower()
            repo = REPO_ALIASES.get(repo, repo)
            commit = row["Commit"].strip()
            target = row["Class"].strip()
            declaration = row["Method or Field Declaration"].strip()
            gold = row["Locally Observable Interference"].strip()
            key = repo, commit, target.rsplit(".", 1)[-1], declaration.partition("(")[0]
            entry = reported.pop(key, None)
            if entry is None or gold != entry[0]:
                raise ValueError(f"Inconsistent SAM manual and published outcomes: {key}")
            decision = {"Yes": "detected", "No": "not_reported", "Yes*": "invalid_flaky_alert"}[entry[1]]
            rows.append({"repository": repo, "merge": commit, "class": target, "declaration": declaration,
                         "interference": gold == "Yes", "published_decision": decision,
                         "split": "pilot" if repo in pilot else "holdout"})
    if reported:
        raise ValueError(f"{len(reported)} SAM rows have no corresponding manual annotation")
    return sorted(rows, key=lambda row: (row["repository"], row["merge"], row["class"], row["declaration"]))


def metrics(rows):
    positive = sum(row["interference"] for row in rows)
    tp = sum(row["interference"] and row["published_decision"] == "detected" for row in rows)
    fp = sum(not row["interference"] and row["published_decision"] == "detected" for row in rows)
    invalid = sum(row["published_decision"] == "invalid_flaky_alert" for row in rows)
    return {"declarations": len(rows), "positive": positive, "confirmed": tp, "negative_alerts": fp,
            "invalid_alerts": invalid, "missed_positives": positive - tp,
            "recall": evaluate.ratio(tp, positive),
            "validated_alert_fraction": evaluate.ratio(tp, tp + fp + invalid)}


def summarize(rows):
    groups = defaultdict(list)
    for row in rows:
        groups[row["repository"]].append(row)
    repositories = {repo: metrics(group) for repo, group in sorted(groups.items())}
    positives = [group for group in repositories.values() if group["positive"]]
    macro_recall = mean(group["confirmed"] / group["positive"] for group in positives) if positives else None
    return {**metrics(rows), "repositories": len(groups),
            "merge_scenarios": len({(row["repository"], row["merge"]) for row in rows}),
            "repositories_with_interference": len(positives),
            "repositories_with_confirmed_detection": sum(group["confirmed"] > 0 for group in positives),
            "repository_macro_recall": round(macro_recall, 6) if macro_recall is not None else None,
            "by_repository": repositories}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs-dir", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    try:
        manifest = json.loads(MANIFEST.read_bytes())
        inputs = external.acquire(args.inputs_dir, manifest, args.fetch)
        rows = load_rows(inputs, frozenset(manifest["pilot_repositories"]))
        all_rows = summarize(rows)
        if any(all_rows[key] != expected for key, expected in manifest["expected"].items()):
            raise ValueError("Pinned sample does not reproduce published counts")
        splits = {split: summarize([row for row in rows if row["split"] == split]) for split in ("pilot", "holdout")}
        if set(splits["pilot"]["by_repository"]) & set(splits["holdout"]["by_repository"]):
            raise ValueError("Repository crossed split boundary")
        observations = data.encode(rows)
        report = {"schema": "autoresearch.cognitive.grouped-merge.v1", "device": "cpu",
                  "method": "rescore_published_detection_outcomes",
                  "manifest_sha256": data.digest(manifest),
                  "observations_sha256": hashlib.sha256(observations).hexdigest(),
                  "code_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                  "overall": all_rows, **splits}
        args.output_dir.mkdir(parents=True, exist_ok=False)
        for name, contents in (("observations", observations), ("manifest", data.encode(manifest)),
                               ("report", data.encode(report))):
            (args.output_dir / f"{name}.json").write_bytes(contents)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(args.output_dir / "report.json")


if __name__ == "__main__":
    main()
