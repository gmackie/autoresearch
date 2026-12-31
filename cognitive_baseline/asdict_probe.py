"""Run inside one extracted attrs tree, under SealedRunner only."""

import json
from pathlib import Path
import sys
import weakref


def observe(attr, filtered):
    @attr.s
    class Box:
        value = attr.ib()

    target = Box(7)
    helper = getattr(attr.asdict.__globals__.get("_asdict_fast"), "__code__", None)
    kept, fast = [], []

    def trace(frame, event, arg):
        if event == "call" and frame.f_code is helper:
            fast.append(example)

    options = {"filter": lambda attribute, value: True} if filtered else {}
    for kind, item in [("plain", target), ("proxy", weakref.proxy(target))]:
        for place, payload in [("dict", {"item": item}), ("field", item), ("list", [item])]:
            example = f"{kind}.{place}"
            box = Box(payload)
            sys.setprofile(trace)
            try:
                result = attr.asdict(box, **options)["value"]
            finally:
                sys.setprofile(None)
            if place == "dict":
                result = result["item"]
            elif place == "list":
                result = result[0]
            if result is item:
                kept.append(example)
            elif type(result) is not dict or result != {"value": 7}:
                raise ValueError("Unrecognized conversion")
    return {"kept": kept, "fast": sorted(set(fast))}


if __name__ == "__main__":
    import attr

    if not Path(attr.__file__).resolve().is_relative_to(Path.cwd()):
        raise ImportError("attr must come from the replay tree")
    outcomes = {"default": observe(attr, False), "filtered": observe(attr, True)}
    Path("../outcomes.json").write_text(json.dumps(outcomes))
