"""Find class methods duplicated by a clean merge of two pinned revisions."""

import argparse
import ast
from collections import defaultdict
import json
from pathlib import Path

from . import clean_pulls, clean_runtime as runtime, data
from .name_screen import source_at

ATTRS_MANIFEST = Path(__file__).with_name("attrs_runtime_manifest.json")
ATTRS_PINS = Path(__file__).with_name("attrs_pulls_manifest.json")


def clean_cases(repo, head, pins):
    """Recreate the 90-day cohort from pins without reading any test outcomes."""
    history = clean_pulls.mainline(repo, head)
    seen = set()
    for number, pull in sorted(pins.items(), key=lambda item: int(item[0])):
        if pull in seen:
            continue
        seen.add(pull)
        case, _ = clean_pulls.candidate(repo, *history, pull)
        if case and (tree := runtime.replay(repo, case)):
            yield {"pull": int(number), **case, "replay_tree": tree}


def duplicates(source):
    """Map repeated implementations in a single class body to their line numbers."""
    module = ast.parse(source)
    overloads = {"overload"}
    for node in module.body:
        if isinstance(node, ast.ImportFrom) and node.module in ("typing", "typing_extensions"):
            overloads.update(a.asname or a.name for a in node.names if a.name == "overload")

    def declaration(method):
        for decorator in method.decorator_list:
            if isinstance(decorator, ast.Name) and decorator.id in overloads:
                return True
            if isinstance(decorator, ast.Attribute):
                if decorator.attr == "overload":
                    return True
                if (decorator.attr in ("getter", "setter", "deleter")
                        and isinstance(decorator.value, ast.Name) and decorator.value.id == method.name):
                    return True
        return False

    found = {}

    def visit(body, prefix):
        for node in body:
            if not isinstance(node, ast.ClassDef):
                continue
            scope = prefix + node.name + "."
            lines = defaultdict(list)
            for method in node.body:
                if isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef)) and not declaration(method):
                    lines[method.name].append(method.lineno)
            for name, locations in lines.items():
                if len(locations) > 1:
                    found[scope + name] = locations
            visit(node.body, scope)

    visit(module.body, "")
    return found


def introduced(merged, left, right):
    """A missing or unparseable version cannot rule out an inherited duplicate."""
    if None in (merged, left, right):
        return None
    try:
        result = duplicates(merged)
        inherited = duplicates(left).keys() | duplicates(right).keys()
    except (SyntaxError, ValueError):
        return None
    return {name: lines for name, lines in result.items() if name not in inherited}


def screen(repo, case):
    found, unchecked = {}, []
    paths = case["shared_source_paths"]
    for path in paths:
        new = introduced(*(source_at(repo, case[key], path) for key in ("replay_tree", "left", "right")))
        if new is None:
            unchecked.append(path)
        elif new:
            found[path] = new
    return {"methods": found, "checked": len(paths) - len(unchecked), "unchecked": unchecked}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs-dir", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    rows = []
    for manifest, pins in [(runtime.MANIFEST, clean_pulls.PINS), (ATTRS_MANIFEST, ATTRS_PINS)]:
        heads = json.loads(pins.read_bytes())
        for spec in json.loads(manifest.read_bytes())["repositories"]:
            name = spec["name"]
            repo = args.inputs_dir / f"{name}.git"
            print(f"Screening {name}", flush=True)
            for case in clean_cases(repo, spec["head"], heads[name]):
                result = screen(repo, case)
                if result["methods"]:
                    print(name, case["pull"], result["methods"], flush=True)
                rows.append({"repository": name, "pull": case["pull"], "replay_tree": case["replay_tree"], **result})
    args.output.write_bytes(data.encode(rows))
    print(f"{len(rows)} clean merges, {sum(bool(row['methods']) for row in rows)} flagged, "
          f"{sum(bool(row['unchecked']) for row in rows)} with unchecked files")


if __name__ == "__main__":
    main()
