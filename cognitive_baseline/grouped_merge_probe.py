"""Run independent probes on three pinned historical merges outside the pilot."""

import argparse
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
from urllib.parse import urlsplit

from . import data, external, public_merge, semantic_merge


MANIFEST = Path(__file__).with_name("grouped_merge_probe_manifest.json")
PROBES = Path(__file__).with_name("grouped_merge_probes")
ANTLR_PACKAGE = "tool/src/org/antlr/v4/codegen"
ANTLR_SOURCES = (f"{ANTLR_PACKAGE}/Target.java", *(
    f"{ANTLR_PACKAGE}/target/Python{version}Target.java" for version in (2, 3)
))
ANTLR_IDS = tuple(f"python{version}_{word}" for version in (2, 3)
                  for word in ("del", "return", "class", "ordinary_identifier"))
RETROFIT_IDS = ("fixed_null", "fixed_value", "dynamic_null", "dynamic_value")
BASE_URL = "http://example.invalid/page"
EXPECTED = {
    "antlr4": {key: not key.endswith("_ordinary_identifier") for key in ANTLR_IDS},
    "retrofit": dict(zip(RETROFIT_IDS, (BASE_URL + "?fixed=1", BASE_URL + "?fixed=1&q=x+y",
                                       BASE_URL, BASE_URL + "?q=x+y"), strict=True)),
    "uswds": {"checkbox_compiles": True},
}


def extract(repo, tree, folder, paths):
    archive = public_merge.git(repo, "archive", tree, "--", *paths).stdout
    with tarfile.open(fileobj=BytesIO(archive)) as source:
        source.extractall(folder, filter="data")


def run_java(repo, tree, folder, case, jars):
    antlr = case == "antlr4"
    if antlr:
        extract(repo, tree, folder, ANTLR_SOURCES)
        sources = list(ANTLR_SOURCES)
        flags = []
        driver = "AntlrProbe"
    else:
        source = "retrofit/src/main/java"
        extract(repo, tree, folder, [source])
        # Explicit roots keep javac from selecting their counterparts in the supporting release jar.
        sources = [f"{source}/retrofit/{name}.java" for name in ("RequestBuilder", "RestMethodInfo")]
        flags = ["-sourcepath", source]
        driver = "retrofit.RetrofitProbe"
    classpath = os.pathsep.join(map(str, jars))
    public_merge.command(
        ["javac", "-J-Xmx384m", "--release", "17", "-encoding", "UTF-8", "-proc:none",
         "-cp", classpath, "-d", "classes", *flags, *sources,
         str(PROBES.resolve() / (driver.rsplit(".", 1)[-1] + ".java"))], folder,
    )
    result = public_merge.command(
        ["java", "-Xmx256m", "-cp", os.pathsep.join(("classes", classpath)), driver], folder,
    )
    outputs = result.stdout.decode("utf-8").splitlines()
    if antlr:
        if set(outputs) - {"true", "false"}:
            raise ValueError("Unexpected ANTLR probe output")
        return dict(zip(ANTLR_IDS, (value == "true" for value in outputs), strict=True))
    return dict(zip(RETROFIT_IDS, outputs, strict=True))


def run_sass(repo, tree, folder, sass):
    extract(repo, tree, folder, ["packages"])
    result = public_merge.command(
        [str(sass), "--no-source-map", "--no-error-css", "--load-path=packages",
         str(PROBES.resolve() / "checkbox.scss"), "checkbox.css"], folder, check=False,
    )
    if result.returncode == 0 and ".usa-checkbox" in (folder / "checkbox.css").read_text(encoding="utf-8"):
        return {"checkbox_compiles": True}
    if result.returncode == 65 and b"Error: Undefined variable." in result.stderr and (
        b"$input-disabled-alpha" in result.stderr and b"checkbox-and-radio-colors.scss" in result.stderr
    ):
        return {"checkbox_compiles": False, "compiler_error": "undefined_input_disabled_alpha"}
    raise ValueError(f"Unexpected Sass result ({result.returncode}): {result.stderr.decode(errors='replace')[-1500:]}")


def properties(case, row):
    if case != "retrofit":
        return {name: row[name] for name in EXPECTED[case]}
    features = {}
    for name, value in row.items():
        parsed = urlsplit(value)
        features[f"{name}_path"] = parsed.path
        features[f"{name}_fixed_query"] = "fixed=1" in parsed.query.split("&")
        features[f"{name}_q_present"] = any(param.startswith("q=") for param in parsed.query.split("&"))
        if name.endswith("_value"):
            features[f"{name}_q_encoded"] = "q=x+y" in parsed.query.split("&")
    return features


def score(case, roles, candidate):
    if roles[candidate] is None:
        return {"status": "textual_conflict"}
    compare_roles = (*public_merge.PARENTS, candidate)
    projected = [properties(case, roles[role]) for role in compare_roles]
    raw = [roles[role] for role in compare_roles]
    violations = {name: broken for name in projected[-1] if
                  (broken := semantic_merge.violations(*(values[name] for values in projected)))}
    raw_flags = {name: broken for name in EXPECTED[case] if
                 (broken := semantic_merge.violations(*(values[name] for values in raw)))}
    requirements = {}
    for name, expected in EXPECTED[case].items():
        checks = {role: values[name] == expected for role, values in roles.items() if values is not None}
        if checks[candidate]:
            status = "satisfied"
        elif all(checks[role] for role in public_merge.PARENTS):
            status = "merge_introduced_build_failure" if case == "uswds" else "merge_introduced_behavior_failure"
        else:
            status = "failure_already_present"
        requirements[name] = {"status": status, "expected": expected, "passes": checks}
    return {"status": "evaluated", "requirements": requirements, "property_violations": violations,
            "raw_flags": raw_flags}


def run(folder, manifest, sass, fetch):
    jars = external.acquire(folder / "deps", manifest, fetch)
    rows = []
    with tempfile.TemporaryDirectory(dir=folder, prefix="grouped-probes-") as temp:
        for case in manifest["cases"]:
            name = case["id"]
            revisions = case["revisions"]
            repo = public_merge.repository(folder, case, fetch)
            trees = {role: revision["tree"] for role, revision in revisions.items()}
            trees["replay"] = public_merge.replay(repo, revisions)
            dependencies = [jars[entry["name"]] for entry in manifest["inputs"] if entry["repository"] == name]
            outcomes = {None: None}
            for tree in sorted(set(trees.values()) - {None}):
                workspace = Path(temp) / tree
                workspace.mkdir()
                outcomes[tree] = (run_sass(repo, tree, workspace, sass) if name == "uswds"
                                  else run_java(repo, tree, workspace, name, dependencies))
            roles = {role: outcomes[tree] for role, tree in trees.items()}
            rows.append({"repository": case["repository"], "case": name, "trees": trees, "outputs": roles,
                         "same_replay_tree": trees["published"] == trees["replay"],
                         "published": score(name, roles, "published"), "replay": score(name, roles, "replay")})
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs-dir", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--sass", type=Path, required=True)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    try:
        if args.output_dir.exists():
            raise ValueError(f"Output directory already exists: {args.output_dir}")
        folder = args.inputs_dir.resolve()
        sass = args.sass.absolute()
        manifest = json.loads(MANIFEST.read_bytes())
        version = public_merge.command([str(sass), "--version"], Path.cwd()).stdout.decode().strip()
        if version.split()[0] != "1.69.7":
            raise ValueError(f"Expected Sass 1.69.7, found {version}")
        rows = run(folder, manifest, sass, args.fetch)
        reports = data.encode(rows)
        files = (Path(__file__), Path(public_merge.__file__), Path(semantic_merge.__file__),
                 *(path for path in PROBES.iterdir() if path.is_file()))
        report = {"schema": "autoresearch.cognitive.grouped-merge-probes.v1", "device": "cpu",
                  "manifest_sha256": data.digest(manifest),
                  "observations_sha256": hashlib.sha256(reports).hexdigest(),
                  "sources": {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in files},
                  "summary": {row["case"]: {
                      "same_replay_tree": row["same_replay_tree"],
                      "checks": {name: detail["status"] for name, detail in row["published"]["requirements"].items()},
                      "replay_status": row["replay"]["status"],
                  } for row in rows}}
        versions = {tool: public_merge.command([tool, "--version"], folder).stdout.decode().strip()
                    for tool in ("git", "java", "javac", "node")}
        versions.update(python=sys.version.split()[0], sass=version)
        args.output_dir.mkdir(parents=True, exist_ok=False)
        for name, contents in (("observations", reports), ("report", data.encode(report)),
                               ("manifest", data.encode(manifest)), ("toolchain", data.encode(versions))):
            (args.output_dir / f"{name}.json").write_bytes(contents)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"{error}\n")
    print(args.output_dir / "report.json")


if __name__ == "__main__":
    main()
