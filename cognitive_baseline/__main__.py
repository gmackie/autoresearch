"""Write one verified, reproducible synthetic baseline experiment."""

import argparse
import hashlib
from pathlib import Path

from . import data, evaluate


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", required=True, type=Path, help="new directory for the experiment artifacts")
    parser.add_argument("--portfolio", action="store_true", help="run all ten suites and capture fleet timing")
    args = parser.parse_args()
    try:
        if args.portfolio:
            from . import portfolio

            fixtures = portfolio.build()
            artifacts = portfolio.run(fixtures, portfolio.check_manifest(fixtures))
            args.output_dir.mkdir(parents=True, exist_ok=False)
            for name, content in artifacts.items():
                (args.output_dir / name).write_bytes(content)
            print(args.output_dir / "report.json")
            return

        roots, merges = data.build()
        manifest = data.check_manifest(roots, merges)
        train, holdout = data.partition(roots)
        merge_train, merge_holdout = data.partition(merges)
        model = evaluate.fit(train, merge_train)
        observations, report = evaluate.score(model, holdout, merge_holdout)
        artifacts = {
            "dataset": {"roots": roots, "merges": merges},
            "manifest": manifest,
            "model": model,
            "observations": observations,
        }
        report.update(
            schema="autoresearch.cognitive.report.v1",
            mode="synthetic-public-holdout",
            artifact_sha256={name: data.digest(value) for name, value in artifacts.items()},
            code_sha256={name: hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest()
                         for name in ("__main__.py", "data.py", "evaluate.py")},
            execution={"device": "cpu", "provider_calls": 0, "provider_usd": 0, "infrastructure_usd": None,
                       "max_attempts_per_root": data.MAX_ATTEMPTS, "max_writers": 1, "max_consult_depth": 1},
        )
        # Reserve the destination exclusively and publish the report last as the completion marker.
        args.output_dir.mkdir(parents=True, exist_ok=False)
        for name, value in dict(artifacts, report=report).items():
            (args.output_dir / f"{name}.json").write_bytes(data.encode(value))
    except (ValueError, OSError) as error:
        parser.exit(1, f"{error}\n")
    print(args.output_dir / "report.json")


if __name__ == "__main__":
    main()
