# Autolab recovery: existing Gentrellis integration

## Finding

A broader search recovered an existing **Gentrellis research service and GPU-runner integration**. The shared Autolab core itself has not been recovered. This distinction changes the integration plan: reuse the existing runner protocol where it fits, then recover and verify the external core, rather than assuming no orchestration already exists.

The inspected Gentrellis revision is `779ddb79991fbc575c0747b649d861c634077ce4`. Source findings are pinned to that revision; they do not establish what is currently deployed or running on the GPU host.

| Existing component | Verified source |
| --- | --- |
| Research environment/experiment/suggestion models, run submission and result mirroring | [backend/routes/research.py](https://github.com/gmackie/gentrellis/blob/779ddb79991fbc575c0747b649d861c634077ce4/backend/routes/research.py) |
| Budgeted research autopilot, baseline-first scheduling, queue backlog and daily run-count controls | [backend/services/research_autopilot.py](https://github.com/gmackie/gentrellis/blob/779ddb79991fbc575c0747b649d861c634077ce4/backend/services/research_autopilot.py) |
| Autolab process execution, environment sync, candidate mutations, result/artifact collection and operator promotion | [appliance/gpu-agent/gentrellis_gpu_agent.py](https://github.com/gmackie/gentrellis/blob/779ddb79991fbc575c0747b649d861c634077ce4/appliance/gpu-agent/gentrellis_gpu_agent.py) |
| Example environment registrations and local core path | [appliance/gpu-agent/runners.example.json](https://github.com/gmackie/gentrellis/blob/779ddb79991fbc575c0747b649d861c634077ce4/appliance/gpu-agent/runners.example.json) |
| Earlier intent and responsibility split | [August 31 implementation plan](https://github.com/gmackie/gentrellis/blob/779ddb79991fbc575c0747b649d861c634077ce4/docs/plans/2026-08-31-autolab-research-service.html) |
| Documented backend and deployment health routes | [docs/DEPLOYMENT.md](https://github.com/gmackie/gentrellis/blob/779ddb79991fbc575c0747b649d861c634077ce4/docs/DEPLOYMENT.md) |

The same tree also contains research controls and operator-review migrations, research review services/tests, a research dashboard, and a hill-climb chart. These are code-presence findings, not live feature verification.

## The actual run protocol

The source-defined manual dispatch endpoint is `POST /v1/research/runs`. Deployment documentation names `https://llm.gentrellis.com` as the backend. This adapter has not called that endpoint or verified its deployed revision, authentication, environment registration, or billing configuration.

The request body accepts:

```json
{
  "env": "protocolgym",
  "hypothesis": "Evaluate the approved configuration",
  "baseline": false,
  "priority": 100
}
```

`env` has a maximum length of 100; `hypothesis` is required for a non-baseline run and has a maximum length of 4,000; priority is an integer from 0 to 1,000. A baseline uses `baseline: true` with no hypothesis. The API also accepts `seeds`, but the runner explicitly ignores them and derives seeds from the environment repository's `research.yaml`. The compatibility adapter rejects a supplied seed field rather than suggesting it controls execution.

A successful submission returns HTTP 202 with `experiment_id`, `job_id`, `status`, `job_type`, and `env`. The environment registration selects the queue job type. The route uses Gentrellis `RequestContext` API-key authentication. The source also documents appliance-global visibility of the research mirror; this is a boundary to review before importing sensitive or withheld evaluation data.

The manual route does **not** accept candidate file edits or a Bob branch. Those mutations enter through internal approved-suggestion paths. Merely submitting a hypothesis does not establish that a particular Autoresearch candidate artifact was evaluated.

The existing default process arguments are:

```text
uv run --project /home/macki/autolab-core autolab baseline --env <registered-env-path>
uv run --project /home/macki/autolab-core autolab run --env <registered-env-path> -H <hypothesis>
```

The runner passes an argument vector to `subprocess.Popen`; this compatibility layer preserves that representation and never constructs a shell command. It provides no process executor.

## What the runner actually does

Before execution, the runner fetches and resets the environment clone to origin's default branch, preserving `autolab/results/`. Approved candidate file edits or Bob branches are validated against the environment's mutable globs and reverted after execution. The engine environment is assembled from an allowlist; research secrets are injected only for network-enabled profiles. The runner reads a newly appended `experiments.jsonl` record, uploads bounded regular-file artifacts, snapshots result history to `refs/autolab/results-<env>`, and pushes Autolab refs on a best-effort basis.

The returned completion has `artifacts`, `result`, and `latency_ms`. `result.record` includes the external experiment identity and decision. The result also contains selected environment documentation, metric name, mutable globs, and a bounded file snapshot for subsequent proposal generation. An external rejected/invalid/error decision may arrive in a successfully completed transport job; transport success must not be interpreted as candidate success.

The core remains referenced by local path `/home/macki/autolab-core`, with an earlier plan referring to `/Volumes/dev/autolab`. The inspected example configuration does not contain a core repository URL or verified immutable core revision. The plan's instruction to pin the core does not prove the live installation is pinned.

## Narrow compatibility adapter

`platform/src/adapters/autolab.ts` supplies:

- `prepareAutolabCompatibilityPlan`: validates a baseline or hypothesis-only run for the two inspected no-network profiles, emits the real HTTP body and fixed runner argv preview, seals the plan, and keeps dispatch disabled.
- `captureAutolabRunnerObservation`: validates and preserves an external run record as `external-unverified` evidence, with unknown cost and no release eligibility.

The supported profiles are `dronesplat-nvs` and `protocolgym`, using only the paths present in the inspected example registry. Arbitrary commands, paths, network overrides, seed overrides, mutation payloads and unrecognized fields are rejected. The existing network-enabled `playtrek-worldgen` profile is documented in the source but is not admitted by this narrow adapter.

The adapter imports no HTTP client or subprocess facility and performs no GPU or paid-model work. Its endpoint remains unset and `dispatchAllowed` remains false. An external `promoted` record remains an observation; it cannot become a local authoritative `EvaluatorResult`, independent Verify confirmation, or Flightdeck clearance. Independent `.promo` and `promotion_pass`/`promotion_fail` records are rejected by this development-observation path.

## Conditions before execution can be connected

1. Recover the shared core repository and verify its revision and executable artifacts on the registered runner.
2. Verify the Gentrellis deployment, environment registrations, authentication and data-visibility boundary.
3. Establish exact candidate, evaluator, suite and environment binding. The current manual route does not accept those immutable identities, and syncing a moving default branch is not enough.
4. Add a durable dispatch/reconciliation gateway. The inspected manual submit route creates a new queue job for each request and does not expose the Autoresearch attempt-idempotency contract. A lost HTTP response must remain unknown instead of triggering an automatic duplicate run.
5. Reserve and settle the full cost of proposals, target execution, graders, GPU compute, retries and confirmation. A daily run-count cap is not a monetary cost ledger.
6. Keep independent Verify confirmation and Flightdeck release authority separate from Gentrellis development champions and existing operator-promotion records.

## The research.gmac.io lead

A read-only Cloudflare inspection confirmed that the existing healthy `fryos-sim` tunnel routes `research.gmac.io` to a local port 8000 service and also routes the FryOS simulator. Public access did not yield application content. An accessible `gmackie/research` repository describes an academic-paper and document research toolkit (FastAPI/SQLModel/React), but the deployed hostname-to-repository association was not established. The hostname is therefore not evidence that the missing Autolab core has been recovered. No DNS, tunnel, account policy, or existing service was changed.

## Validation

`platform/tests/adapters-autolab.test.ts` verifies the source-pinned plan and real body/argv shape, permanently disabled dispatch, fixed root/executable constraints, single-argument hypothesis handling, rejected misleading seed/mutation fields, distinction between external promotion and local eligibility, preservation of rejected outcomes, and withholding of independent promotion records. These are protocol compatibility tests; no live runner request has been made.
