"""Validate pinned historical public Java merges with headless CPU probes."""

import argparse
from base64 import b64decode
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile

from . import data, external, semantic_merge


MANIFEST = Path(__file__).with_name("public_merge_manifest.json")
PROBES = Path(__file__).with_name("public_merge_probes")
PARENTS = ("base", "left", "right")
JSOUP_PROBES = {
    "nested_pre_default", "nested_pre_forced", "shallow_pre_default", "nested_pre_compact",
    "inline_ins_default", "tail_forced", "simple_default",
}
EDITOR_EXPECTED = {"missing_newline": "text\n", "existing_lf": "text\n",
                   "existing_crlf": "text\r\n", "no_rule": "text"}
ENV = {
    **{key: value for key, value in os.environ.items()
       if not key.startswith("GIT_") and key not in {"JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS", "JDK_JAVA_OPTIONS",
                                                     "JDK_JAVAC_OPTIONS", "CLASSPATH"}},
    "LC_ALL": "C", "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
}


def command(args, folder, timeout=45, check=True):
    result = subprocess.run(args, cwd=folder, env=ENV, capture_output=True, timeout=timeout)
    if check and result.returncode:
        raise ValueError(f"{args[0]} failed ({result.returncode}): {result.stderr.decode(errors='replace')[-4000:]}")
    return result


def git(repo, *args, **options):
    return command(["git", *args], repo, **options)


def repository(folder, case, fetch):
    repo = folder / f"{case['id']}.git"
    revisions = case["revisions"]
    if fetch and not repo.exists():
        repo.mkdir()
        git(repo, "init", "--bare", "--quiet")
    if fetch:
        git(repo, "fetch", "--no-tags", "--depth=1", case["repository"] + ".git",
            *(rev["commit"] for rev in revisions.values()), timeout=90)
    for role, rev in revisions.items():
        actual = git(repo, "rev-parse", f"{rev['commit']}^{{tree}}").stdout.decode().strip()
        if actual != rev["tree"]:
            raise ValueError(f"Unexpected {case['id']} source tree for {role}")
    published = git(repo, "cat-file", "commit", revisions["published"]["commit"]).stdout
    parents = re.findall(rb"^parent ([0-9a-f]{40})$", published.split(b"\n\n", 1)[0], re.MULTILINE)
    if [parent.decode() for parent in parents] != [revisions[role]["commit"] for role in ("left", "right")]:
        raise ValueError(f"Unexpected {case['id']} merge parent order")
    return repo


def replay(repo, revisions):
    base, left, right = (revisions[role]["commit"] for role in PARENTS)
    result = git(repo, "merge-tree", "--write-tree", f"--merge-base={base}", left, right, check=False)
    if result.returncode == 1:
        return None
    tree = result.stdout.decode().strip()
    if result.returncode or not re.fullmatch("[0-9a-f]{40}", tree):
        raise ValueError(f"Git replay failed: {result.stderr.decode(errors='replace')}")
    return tree


def probe(repo, folder, tree, case, jars):
    folder.mkdir()
    archive = git(repo, "archive", tree, "--", "src/main").stdout
    with tarfile.open(fileobj=BytesIO(archive)) as source:
        source.extractall(folder, filter="data")
    source_dir = folder / "src/main/java"
    sources = sorted(source_dir.rglob("*.java"))
    classes = folder / "classes"
    classes.mkdir()
    editor = case == "editorconfig-netbeans"
    driver = "EditorProbe" if editor else "JsoupProbe"
    dependencies = list(jars.values()) if editor else []
    classpath = os.pathsep.join(map(str, [classes, *dependencies]))
    java = ["java", "-Xmx256m", "-Djava.awt.headless=true", "-Dfile.encoding=UTF-8",
            "-Duser.language=en", "-Duser.country=US", f"-Duser.home={folder}",
            f"-Djava.util.prefs.userRoot={folder}"]
    compiled = command(["javac", "-J-Xmx384m", "-proc:none", "--release", "17", "-encoding", "UTF-8",
                        "-cp", classpath, "-d", str(classes), *map(str, sources),
                        str(PROBES.resolve() / f"{driver}.java")], folder, check=False)
    if compiled.returncode:
        return {"status": "compile_failure"}
    if editor:
        services = classes / "META-INF/services"
        services.mkdir(parents=True)
        providers = {
            "org.netbeans.modules.editor.indent.spi.CodeStylePreferences$Provider": "EditorProbe$HeadlessPreferences",
            "org.netbeans.spi.queries.FileEncodingQueryImplementation": "EditorProbe$HeadlessEncoding",
        }
        for service, implementation in providers.items():
            (services / service).write_text(implementation + "\n", encoding="utf-8")
        # The real project lookup requires an IDE session. These probes operate on standalone files.
        runtime = [path for path in dependencies if "project" not in path.name]
    else:
        # Old jsoup packages entity tables beside its Java sources.
        runtime = [source_dir, folder / "src/main/resources"]
    ran = command([*java, "-cp", os.pathsep.join(map(str, [classes, *runtime])), driver],
                  folder, check=False)
    if ran.returncode:
        raise ValueError(f"{case} probe failed: {ran.stderr.decode(errors='replace')[-4000:]}")
    receipts = {}
    for line in ran.stdout.decode("utf-8").splitlines():
        if "\t" in line:
            name, value = line.split("\t", 1)
            if name in receipts:
                raise ValueError(f"Duplicate {case} probe receipt: {name}")
            receipts[name] = b64decode(value, validate=True).decode("utf-8")
    expected = set(EDITOR_EXPECTED) if editor else JSOUP_PROBES
    if receipts.keys() != expected:
        raise ValueError(f"Incomplete {case} probe receipts: {sorted(receipts)}")
    return {"status": "observed", "outputs": receipts}


def jsoup_properties(outputs):
    return {
        "nested_pre_default_text": re.search(r"a +b", outputs["nested_pre_default"])[0],
        "nested_pre_forced_text": re.search(r"a +b", outputs["nested_pre_forced"])[0],
        "nested_pre_forced_indented": "\n" in outputs["nested_pre_forced"],
        "shallow_pre_default": outputs["shallow_pre_default"],
        "nested_pre_compact": outputs["nested_pre_compact"],
        "inline_ins_default": outputs["inline_ins_default"],
        "tail_forced": outputs["tail_forced"],
        "simple_default": outputs["simple_default"],
    }


def compare(case, roles, candidate):
    results = [roles[role] for role in (*PARENTS, candidate)]
    if any(result["status"] != "observed" for result in results):
        return {"status": "not_comparable", "revision_statuses": [result["status"] for result in results]}
    raw = [result["outputs"] for result in results]
    base, left, right, merged = map(jsoup_properties, raw) if case == "jsoup" else raw
    witnesses = {name: rules for name in merged if
                 (rules := semantic_merge.violations(base[name], left[name], right[name], merged[name]))}
    outcome = {"status": "parent_preservation_violation" if witnesses else "no_parent_preservation_violation",
               "properties": dict(zip((*PARENTS, candidate), (base, left, right, merged), strict=True)),
               "violations": witnesses}
    if case == "jsoup":
        outcome["raw_serialization_flags"] = {
            name: rules for name in raw[-1] if
            (rules := semantic_merge.violations(*(outputs[name] for outputs in raw)))
        }
    else:
        outcome["requirement_failures"] = {
            role: [name for name, value in EDITOR_EXPECTED.items() if result["outputs"][name] != value]
            for role, result in roles.items() if result["status"] == "observed"
        }
    return outcome


def evaluate(folder, manifest, fetch):
    jars = external.acquire(folder / "jars", manifest, fetch)
    rows = []
    with tempfile.TemporaryDirectory(prefix="public-merge-", dir=folder) as temp:
        for case in manifest["cases"]:
            repo = repository(folder, case, fetch)
            revisions = case["revisions"]
            trees = {role: rev["tree"] for role, rev in revisions.items()}
            trees["replay"] = replay(repo, revisions)
            outcomes = {
                tree: probe(repo, Path(temp) / tree, tree, case["id"], jars)
                for tree in sorted(set(trees.values()) - {None})
            }
            outcomes[None] = {"status": "textual_conflict"}
            roles = {role: outcomes[tree] for role, tree in trees.items()}
            rows.append({"case": case["id"], "trees": trees, "revisions": roles,
                         "same_replay_tree": trees["replay"] == trees["published"],
                         "published": compare(case["id"], roles, "published"),
                         "replay": compare(case["id"], roles, "replay")})
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs-dir", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    try:
        if args.output_dir.exists():
            raise ValueError(f"Output directory already exists: {args.output_dir}")
        manifest = json.loads(MANIFEST.read_bytes())
        folder = args.inputs_dir.resolve()
        rows = evaluate(folder, manifest, args.fetch)
        observations = data.encode(rows)
        report = {"schema": "autoresearch.cognitive.public-merge.v1", "device": "cpu",
                  "manifest_sha256": data.digest(manifest),
                  "observations_sha256": hashlib.sha256(observations).hexdigest(),
                  "source_sha256": {path.name: hashlib.sha256(path.read_bytes()).hexdigest()
                                    for path in (Path(__file__), Path(semantic_merge.__file__),
                                                 *sorted(PROBES.glob("*.java")))},
                  "cases": [{"case": row["case"], "same_replay_tree": row["same_replay_tree"],
                             "published": row["published"]["status"], "replay": row["replay"]["status"],
                             "raw_serialization_flags": sorted(row["published"].get("raw_serialization_flags", {})),
                             "requirement_failures": row["published"].get("requirement_failures", {}).get("published")}
                            for row in rows]}
        versions = {tool: command([tool, "--version"], folder).stdout.decode().strip()
                    for tool in ("git", "java", "javac")}
        versions["python"] = sys.version.split()[0]
        args.output_dir.mkdir(parents=True, exist_ok=False)
        for name, contents in (("observations", observations), ("manifest", data.encode(manifest)),
                               ("report", data.encode(report)), ("toolchain", data.encode(versions))):
            (args.output_dir / f"{name}.json").write_bytes(contents)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"{error}\n")
    print(args.output_dir / "report.json")


if __name__ == "__main__":
    main()
