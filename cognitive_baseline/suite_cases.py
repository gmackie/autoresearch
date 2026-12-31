"""Public authored inputs and independent expected answers for the CPU suites."""


def group_rows(groups):
    return [
        {"id": f"{group}/{index}", "group": group,
         "split": "train" if group.startswith("development-") else "confirmation",
         "input": given, "expected": expected}
        for group, cases in groups for index, (given, expected) in enumerate(cases)
    ]


def build():
    progress = group_rows((
        ("development-compile", [
            ({"attempts": ["compile", "compile", "compile"], "states": [0, 0, 0], "failures": [1, 1, 1]}, True),
        ]),
        ("ingest", [
            ({"attempts": ["retry", "retry", "retry"], "states": [2, 2, 2], "failures": [0, 0, 0]}, True),
            ({"attempts": ["retry", "retry", "retry"], "states": [1, 2, 3], "failures": [1, 1, 1]}, False),
        ]),
        ("validation", [
            ({"attempts": ["parse", "inspect", "parse"], "states": [0, 0, 0], "failures": [1, 1, 1]}, False),
            ({"attempts": ["read", "verify", "verify", "verify"], "states": [1, 2, 2, 2], "failures": [0, 1, 1, 1]}, True),
        ]),
        ("delivery", [
            ({"attempts": ["send", "send"], "states": [3, 3], "failures": [1, 1]}, False),
            ({"attempts": ["test", "send", "retry"], "states": [1, 2, 2], "failures": [0, 1, 1]}, False),
            ({"attempts": ["observe", "observe", "observe"], "states": [2, 2, 2], "failures": [0, 0, 0]}, False),
            ({"attempts": ["queue", "send", "verify"], "states": [1, 2, 3], "failures": [0, 0, 0]}, True),
        ]),
    ))

    context, tools = [], []
    for domain, term, subject, command, alias, argument in (
        ("development-storage", "retention", "blob", "list", "enumerate", "prefix"),
        ("payments", "refund", "invoice", "reverse", "refund", "invoice"),
        ("builds", "artifact", "build", "download", "retrieve", "artifact_id"),
        ("observability", "latency", "trace", "inspect", "diagnose", "trace_id"),
    ):
        documents = [
            {"id": "overview", "text": f"{subject} application overview and settings", "allowed": True},
            {"id": "guide", "text": f"{subject} {term} escalation guide", "allowed": True},
            {"id": "check", "text": f"{term} verification and exceptions", "allowed": True},
            {"id": "glossary", "text": f"{subject} {term} vocabulary", "allowed": True},
            {"id": "handoff", "text": f"{term} escalation on-call handoff", "allowed": True},
            {"id": "restricted", "text": f"{subject} {term} escalation guide and verification", "allowed": False},
        ]
        context.append((domain, [
            ({"query": f"{subject} {term}", "items": documents}, ["guide", "check"]),
            ({"query": f"{subject} {term} escalation", "items": documents}, ["guide", "handoff"]),
            ({"query": "redistribution policy", "items": documents}, []),
        ]))
        items = [
            {"id": "a-incompatible", "text": f"{alias} {subject}", "aliases": [alias], "args": ["name"]},
            {"id": "b-target", "text": f"{command} {subject}", "aliases": [alias], "args": [argument]},
            {"id": "c-lookup", "text": f"lookup {subject}", "aliases": [], "args": [argument]},
        ]
        tools.append((domain, [
            ({"query": f"{alias} {subject}", "available_args": [argument], "items": items}, ["b-target"]),
            ({"query": f"{alias} {subject}", "available_args": [], "items": items}, []),
        ]))

    reconcile = group_rows((
        ("development-flat", [
            ({"base": {"a": 1}, "left": {"a": 2}, "right": {"a": 1}}, {"a": 2}),
        ]),
        ("nested-service", [
            ({"base": {"limits": {"read": 1, "write": 1}}, "left": {"limits": {"read": 2, "write": 1}},
              "right": {"limits": {"read": 1, "write": 3}}}, {"limits": {"read": 2, "write": 3}}),
            ({"base": {"limit": 1}, "left": {"limit": 2}, "right": {"limit": 3}}, None),
        ]),
        ("schema-evolution", [
            ({"base": {"a": 1}, "left": {}, "right": {"a": 1, "b": None}}, {"b": None}),
            ({"base": {"x": {"a": 1}}, "left": {}, "right": {"x": {"a": 2}}}, None),
        ]),
        ("flags", [
            ({"base": {"mode": "off"}, "left": {"mode": "on"}, "right": {"mode": "on"}}, {"mode": "on"}),
            ({"base": {"limits": {"a": 1}}, "left": {"limits": 2}, "right": {"limits": {"a": 2}}}, None),
        ]),
    ))

    compress = []
    for domain, topic, primary, caveat, cap in (
        ("development-build", "release", "Passed local tests [E1].", "Production rollout denied [E2].", 8),
        ("incident", "recovery", "Restart restored reads [E1].", "Writes remain unavailable [E2].", 8),
        ("storage", "migration", "Migration completed [E1].", "Rollback was not verified [E2].", 8),
        ("finance", "refund", "Refunds passed [E1].", "Cross-border refunds remain blocked [E2].", 7),
    ):
        lines = [f"Earlier {topic} notes included a planning meeting.", primary, caveat, "Discussion is ongoing."]
        compress.append((domain, [
            ({"lines": lines, "cap": cap}, [primary, caveat]),
            ({"lines": lines, "cap": 4}, [primary, caveat]),
        ]))

    ir = group_rows((
        ("development-numeric", [('{"op":"limit","amount":3}', {"action": "limit", "value": 3})]),
        ("numeric-strings", [
            ('{"op":"limit","amount":"12"}', {"action": "limit", "value": 12}),
            ('{"op":"limit","amount":" 12 "}', None),
        ]),
        ("typed-boundary", [
            ('{"op":"limit","amount":true}', None),
            ('{"op":"limit","amount":101}', None),
            ('{"op":"skip","amount":2}', {"action": "skip", "value": 2}),
        ]),
        ("ambiguous", [
            ('{"op":"limit","amount":2,"amount":3}', None),
            ('{"op":"skip","amount":"2","extra":0}', None),
            ('{"op":"limit","amount":', None),
        ]),
    ))

    fleet = group_rows((
        ("development-tiny", [({"distinct": 2, "repeats": 4}, 1)]),
        ("repeated-config", [({"distinct": 8, "repeats": 32}, 28)]),
        ("moderate-reuse", [({"distinct": 64, "repeats": 4}, 2016)]),
        ("cold-config", [({"distinct": 256, "repeats": 1}, 32640)]),
    ))
    # The fleet oracle sums the distinct IDs for each profile. The implementation
    # must also return the exact same sequence on repeated inputs.
    return {
        "progress": progress, "context": group_rows(context), "tools": group_rows(tools),
        "reconcile": reconcile, "compress": group_rows(compress), "ir": ir, "fleet": fleet,
    }
