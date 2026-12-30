"""Flag pull request merges that use a global name which neither side left undefined. Runs no code."""

import argparse
import ast
import builtins
import json
from pathlib import Path
import symtable

from . import clean_pulls, clean_runtime as runtime, data

MODULE_NAMES = frozenset(dir(builtins)) | {
    "__file__", "__path__", "__cached__", "__module__", "__qualname__", "__class__", "__annotations__"}


def undefined_names(source):
    """Return global names the module reads but never binds, or None when that cannot be decided."""
    try:
        tree = ast.parse(source)
        table = symtable.symtable(source, "<module>", "exec")
    except (SyntaxError, ValueError):
        return None
    if any(isinstance(node, ast.ImportFrom) and any(alias.name == "*" for alias in node.names)
           for node in ast.walk(tree)):
        return None
    bound = {symbol.get_name() for symbol in table.get_symbols() if symbol.is_assigned() or symbol.is_imported()}
    read, pending = set(), [table]
    while pending:
        scope = pending.pop()
        pending.extend(scope.get_children())
        for symbol in scope.get_symbols():
            if scope is table or symbol.is_global():
                if symbol.is_referenced():
                    read.add(symbol.get_name())
                if symbol.is_declared_global() and symbol.is_assigned():
                    bound.add(symbol.get_name())
    return read - bound - MODULE_NAMES


def source_at(repo, tree, path):
    shown = runtime.git(repo, "show", f"{tree}:{path}", check=False)
    return None if shown.returncode else shown.stdout


def screen(repo, case):
    """Return new undefined names by file, plus files that could not be checked, or None on conflict."""
    tree = runtime.replay(repo, case)
    if tree is None:
        return None
    # Only a file changed on both sides can differ from both parents' versions.
    changed = [set(runtime.text(repo, "diff", "--name-only", case["base"], case[side]).splitlines())
               for side in ("left", "right")]
    found, unchecked = {}, []
    for path in sorted(changed[0] & changed[1]):
        merged = source_at(repo, tree, path) if path.endswith(".py") else None
        if merged is None:
            continue
        sides = [source_at(repo, case[side], path) for side in ("left", "right")]
        names = [undefined_names(source) if source is not None else set() for source in [merged, *sides]]
        if any(entry is None for entry in names):
            unchecked.append(path)
        elif new := names[0] - names[1] - names[2]:
            found[path] = sorted(new)
    return {"names": found, "unchecked": unchecked}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs-dir", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--manifest", type=Path, default=runtime.MANIFEST)
    parser.add_argument("--pins", type=Path, default=clean_pulls.PINS)
    args = parser.parse_args()
    manifest, pins = (json.loads(path.read_bytes()) for path in (args.manifest, args.pins))
    rows = []
    for spec in manifest["repositories"]:
        name = spec["name"]
        repo = args.inputs_dir.resolve() / f"{name}.git"
        commits, times = clean_pulls.mainline(repo, spec["head"])
        seen = set()
        for number, head in sorted(pins[name].items(), key=lambda item: int(item[0])):
            case = None if head in seen else clean_pulls.candidate(repo, commits, times, head)[0]
            seen.add(head)
            result = screen(repo, case) if case else None
            if result is not None:
                rows.append({"repository": name, "pull": int(number), **result})
    args.output.write_bytes(data.encode(rows))
    flagged = [row for row in rows if row["names"]]
    for row in flagged:
        print(row["repository"], row["pull"], row["names"])
    print(f"screened {len(rows)} clean merges, flagged {len(flagged)}, "
          f"with an unchecked file {sum(bool(row['unchecked']) for row in rows)}")


if __name__ == "__main__":
    main()
