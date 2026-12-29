# Next-question pilot: synthetic qualification

Fixtures and evaluator checks for Pilot 1 in the
[research handbook](../../docs/plans/2026-12-28-playful-assessment-research.html).
Status: **S0, proposed, no operational effect.** All data is authored and synthetic.

```sh
node --test --test-reporter=spec experiments/perfect-follow-up/check.mjs
```

Needs Node 22 or later and no dependencies. CI does not run it yet.

| File | Role |
|---|---|
| `evaluator.mjs` | Usable-anchor coverage and guardrails |
| `policies.mjs` | Fixed-order and guided follow-up policies over one inventory |
| `make-fixtures.py` | Source for `fixtures/*.json`; re-run after editing |
| `check.mjs` | Seeded failures the evaluator must catch, then a run of both policies |

## What a passing run shows

The evaluator catches the failures seeded in `check.mjs`, and both policies are
deterministic, keep the core and stay within 25 minutes.

It does **not** show that guided follow-up is better. The same author wrote the
policy, the fixtures and the scripted responses, so any coverage difference is by
construction. No scripted response stands for a real person.

## Not covered

- **Unstructured arm.** It is interviewer judgment. The evaluator can score its
  traces, but nothing here simulates it.
- **Holdout.** An independent author has to write and release it. The evaluator
  refuses that split. `selection` was not written independently either.
- **Neutrality.** `leading` and `neutral` are reviewer labels. No code judges wording,
  and the `neutral` labels in these fixtures have had no independent review.
- **Rater agreement, evidence precision, burden and drift.** These need annotators
  or participants.
- **Executable role tasks.** Stimuli are one-line descriptions.
- **Power simulation.** It needs feasibility estimates from volunteers.
