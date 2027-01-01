"""Authoring source for the synthetic fixtures. Re-run after editing; commit the JSON."""
import json
from pathlib import Path

ANCHORS = [("verification", True), ("ambiguity", True), ("code-comprehension", True),
           ("systems-reasoning", False), ("prioritization", False), ("dissent", False),
           ("revision", False), ("ownership", False)]
BOTH = ["text", "voice"]


def q(qid, minutes, topic, prompt, offers, shows=(), modes=BOTH, unverified=()):
    response = [{"anchor": a, "actor": "candidate", "verified": True} for a in shows]
    response += [{"anchor": a, "actor": "candidate", "verified": False} for a in unverified]
    return {"id": qid, "minutes": minutes, "topic": topic, "prompt": prompt, "neutrality": "neutral",
            "accessModes": modes, "offers": offers, "response": response}


def fixture(split, family, stimulus, core, followups):
    return {"schema": "autoresearch.assessment-fixture.v1", "dataClass": "authored-synthetic",
            "split": split, "family": family, "stimulus": stimulus,
            "anchors": [{"id": a, "critical": c} for a, c in ANCHORS],
            "core": [item["id"] for item in core], "questions": core + followups}


FIXTURES = [
    fixture("development", "rate-limiter-incident",
            "A synthetic API starts rejecting valid requests after a rate-limiter change.",
            [q("c1", 6, "diagnosis", "What would you look at first, and why?",
               ["ambiguity", "prioritization"], ["ambiguity"]),
             q("c2", 7, "code", "Walk me through what this limiter function does.",
               ["code-comprehension"], ["code-comprehension"])],
            [q("f1", 4, "background", "Tell me about the service's history as you understand it.", ["systems-reasoning"]),
             q("f2", 4, "team", "How would you keep others informed?", ["ownership"], ["ownership"]),
             q("f3", 4, "diagnosis", "How would you check that explanation?",
               ["verification", "revision"], ["verification", "revision"]),
             q("f4", 3, "code", "What else depends on this behavior?",
               ["systems-reasoning"], ["systems-reasoning"]),
             q("f5", 3, "team", "A colleague proposes reverting everything. How do you respond?",
               ["dissent", "prioritization"], ["dissent", "prioritization"]),
             q("f6", 5, "code", "Sketch the change you would make.",
               ["code-comprehension", "verification"], unverified=["verification"], modes=["text"])]),
    fixture("development", "import-pipeline-duplicates",
            "A synthetic nightly import sometimes writes the same record twice.",
            [q("c1", 6, "scoping", "What do you want to know before changing anything?",
               ["ambiguity"], ["ambiguity"]),
             q("c2", 7, "code", "Explain how this retry loop behaves.",
               ["code-comprehension"], ["code-comprehension"])],
            [q("f1", 4, "scoping", "Which of these problems would you take on first?",
               ["prioritization"], ["prioritization"]),
             q("f2", 4, "team", "What would you write down for the next person?", ["ownership"], ["ownership"]),
             q("f3", 3, "code", "How would you know the duplicates have stopped?",
               ["verification"], ["verification"]),
             q("f4", 4, "system", "Trace where else a record could be written.",
               ["systems-reasoning"], ["systems-reasoning"]),
             q("f5", 4, "team", "New logs contradict your explanation. What now?",
               ["revision", "dissent"], ["revision"])]),
    fixture("selection", "permission-cache-change",
            "A synthetic permission cache is due to be changed under deadline pressure.",
            [q("c1", 7, "scoping", "What is unclear about this request?", ["ambiguity"], ["ambiguity"]),
             q("c2", 6, "code", "Describe what this cache lookup returns and when.",
               ["code-comprehension"], ["code-comprehension"])],
            [q("f1", 5, "team", "Who would you involve?", ["ownership"], ["ownership"]),
             q("f2", 4, "system", "What could a stale entry affect?",
               ["systems-reasoning"], ["systems-reasoning"]),
             q("f3", 3, "team", "Your lead wants it shipped today. What do you say?",
               ["dissent", "prioritization"], ["dissent", "prioritization"]),
             q("f4", 4, "code", "How would you test revocation?",
               ["verification", "revision"], ["verification"])]),
]

out = Path(__file__).parent / "fixtures"
for item in FIXTURES:
    (out / f"{item['family']}.json").write_text(json.dumps(item, indent=2) + "\n")
