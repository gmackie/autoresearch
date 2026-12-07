# Autoresearch integrations and external trust boundaries

The platform owns campaign contracts, attempts, budgets and canonical evidence. External tools provide search, execution, inspection or independent verification. An optimizer's preferred candidate is a search result. It becomes eligible for a release only through a fresh, independently signed Verify receipt that binds the exact artifact and environment. A release handoff is still distinct from a deployment.

## What was verified in the existing ecosystem

These are source observations, not claims that the services are installed or reachable from this app.

| Component | Inspected source | Actual state and integration consequence |
| --- | --- | --- |
| Autoresearch | `gmackie/autoresearch`, `kev-idea-ranking`, `304d760eb94c05b293f92be7eccf263b223759a5` | Existing Python research package, frozen checkpoint evaluator and validation artifacts are preserved. The new `platform/` is an additive control plane. |
| Shared Autolab core | Referenced as `/Volumes/dev/autolab` and `/home/macki/autolab-core` in repository documents | The implementation was not recovered in this session. GitHub/ForgeGraph discovery did not find an accessible matching repository; the T3 Code environment/project reads required reconnection. Do not interpret this as proof the core does not exist. The new adapters do not replace or impersonate that engine. |
| Atlas | [`033919ae1281d8406d66372c7d9de1c1f06dc415`](https://github.com/gmackie/atlas/tree/033919ae1281d8406d66372c7d9de1c1f06dc415) | README explicitly describes a Kumo prototype with fictional local snapshots, browser-local edits and no live catalog/auth/deployment APIs. The Atlas pilot is therefore a fixture campaign until a production provider is installed. |
| Verify | [`bad838c03e4b8dde6c7ff5aad5312890f20ebe36`](https://github.com/gmackie/verify/tree/bad838c03e4b8dde6c7ff5aad5312890f20ebe36) | Static standalone product prototype. Its evidence model demonstrates identity/freshness checks but has no authentication backend or signed receipt endpoint. `adapters/verify.ts` defines a new proposed service protocol, rather than claiming to call an existing Verify API. |
| Flightdeck / Branchline | [`gmackie/flightdeck@ee11268029205f7e1864233391b88acba41ee64a`](https://github.com/gmackie/flightdeck/tree/ee11268029205f7e1864233391b88acba41ee64a) and the Atlas/Verify references above | The GitHub repository named Flightdeck is product analytics/lifecycle intelligence. Current Atlas documentation calls delivery **Branchline**. The linked delivery UI is a local simulation. `adapters/branchline.ts` prepares an exact artifact handoff; it has no invented live deployment endpoint. |
| Nathan | [`eaeacad78cd4524cbfced37b8d35c5345c433673`](https://github.com/gmackie/nathan/tree/eaeacad78cd4524cbfced37b8d35c5345c433673) | Real identity implementation. The remote MCP docs say source is implemented and tested in workerd, with deployment/third-party validation outstanding. The adapter uses the actual `NathanVerifier.mcpGrant({ token, resource })` contract. Registration and binding to this app remain installation work. |

Primary internal references: [Atlas README](https://github.com/gmackie/atlas/blob/033919ae1281d8406d66372c7d9de1c1f06dc415/README.md), [Verify README](https://github.com/gmackie/verify/blob/bad838c03e4b8dde6c7ff5aad5312890f20ebe36/README.md), [Verify system evidence contract](https://github.com/gmackie/verify/blob/bad838c03e4b8dde6c7ff5aad5312890f20ebe36/docs/system-evidence-interface.md), [Nathan MCP SDK](https://github.com/gmackie/nathan/blob/eaeacad78cd4524cbfced37b8d35c5345c433673/src/sdk/mcp.mjs), [Nathan app authorization quickstart](https://github.com/gmackie/nathan/blob/eaeacad78cd4524cbfced37b8d35c5345c433673/docs/quickstart-rbac.md).

## Braintrust: private search-evidence projection

`platform/src/adapters/braintrust.ts` implements a real HTTP exporter against Braintrust's [OpenAPI specification at `6edf845c7b0800f75176278f00ed019c8045e6bf`](https://github.com/braintrustdata/braintrust-openapi/blob/6edf845c7b0800f75176278f00ed019c8045e6bf/openapi/spec.json). It calls `POST /v1/experiment` and then `POST /v1/experiment/{id}/insert`. It validates the returned experiment identity and every acknowledged row ID.

Instantiate `BraintrustExporter` with a project UUID, project-scoped API key and optional explicit HTTPS origin. US defaults to `https://api.braintrust.dev`; another region or self-hosted origin must be installed deliberately. `export()` accepts a narrow `BraintrustExport` projection containing campaign/trial/attempt identity, source commit, immutable digests, case IDs, scores, latency and reported cost. The call is awaitable in Workers; use the durable outbox/workflow to retry after a process loss.

Every experiment has an explicit baseline UUID or `null`. No latest/branch-based baseline inference occurs. Optional Braintrust dataset linkage requires both a dataset UUID and a pinned version. Experiment names include the complete projection digest; event IDs are stable across identical retries. Create-by-name responses are checked because Braintrust returns an existing experiment unchanged when a name already exists. Events use replacement semantics for deterministic identical replay, and the canonical evidence store remains authoritative.

The platform export endpoint chooses the first sealed parent-null candidate as its explicit baseline and exports its evidence before other candidates, irrespective of result arrival order. Each source commit comes from that evidence's sealed candidate. Dirty builds, unpinned source revisions and a missing baseline are rejected before any external write. Export acknowledgments persist the nonsecret project/origin destination and use destination-scoped record IDs. A historical acknowledgment never marks current credentials or availability verified, including after a key rotation or project change.

Only `development` and `selection` splits are accepted. The projection contains no prompts, answers, model outputs or arbitrary free-form metadata. Extra caller fields are not transmitted. Confirmation cases are rejected before network access. A separate authorized review product can be built later without granting the optimizer access to hidden cases or graders.

Requests have a deadline, bounded response size and redirects disabled. Failure bodies are not echoed. Partial acknowledgements, timeouts and server errors are uncertain export outcomes; replay the same immutable projection through the outbox instead of generating a new experiment name. Export status does not affect evaluation validity or release authority.

**Validation:** mocked HTTP contract tests cover the real payload schema, explicit baselines, identical replay, data minimization, public/name collisions, immutable snapshots, partial acknowledgements and error handling. No Braintrust project or credentials were available for a live round trip. Configuration alone must display as **configured, unverified**, not connected/healthy.

## Independent evaluator and Verify receipts

`platform/src/adapters/verify.ts` verifies compact JWS envelopes with a pinned Ed25519 public key. The only supported header is `{ "alg": "EdDSA", "typ": "autoresearch-receipt+jws", "kid": "<installed key id>" }`. Embedded keys, key URLs, other algorithms and unknown header fields are rejected. The key ID maps to an operator-installed public JWK and exact issuer. Autoresearch has no receipt-signing helper or private Verify key.

Release payloads use `kind: "autoresearch.verify.release.v1"`, `mode: "live"`, a decision of `eligible` or `held`, receipt identity, canonical ISO UTC issue/expiry times, a confirmation run ID and a confirmation evidence digest. The nested `subject` contains exactly:

```json
{
  "campaignId": "atlas-owner-resolution",
  "candidateDigest": "sha256:<64 lowercase hexadecimal characters>",
  "artifactDigest": "sha256:<64 lowercase hexadecimal characters>",
  "contractDigest": "sha256:<64 lowercase hexadecimal characters>",
  "suiteDigest": "sha256:<64 lowercase hexadecimal characters>",
  "environmentDigest": "sha256:<64 lowercase hexadecimal characters>"
}
```

`verifyReleaseReceipt(token, expectedSubject, trust)` checks signature, issuer, audience, freshness and every subject field. The default maximum age and lifetime are 15 minutes, with at most 30 seconds of issue-time clock skew; expiry itself is strict. It returns an immutable `VerifiedReleaseReceipt` with `authenticated: true` and the token digest. The domain checks the campaign/candidate binding again and rejects fixture candidates. The authenticated marker is an internal type boundary: never accept a client-supplied JSON object merely because it has that boolean. The HTTP/service boundary must always verify the original signed token.

Evaluator payloads use `kind: "autoresearch.evaluator.result.v1"`. Their subject binds campaign, candidate, trial, attempt, contract, suite, environment and evaluator identity. A signed `resultDigest` covers the complete canonical evaluator result, including every observation. `verifyEvaluatorReceipt()` also compares those identities and the fixture/live mode in the result itself. It returns a frozen snapshot; a caller cannot mutate the authenticated evidence through a retained object reference.

Receipt IDs and token digests should be persisted by the owning Durable Object for replay handling. A retry of the identical receipt is idempotent; a receipt ID reused for different bytes is an integrity conflict. Signature verification does not settle provider charges, establish current deployment health or authorize a different release target.

**Validation:** generated test keys exercise valid receipts, algorithm substitution, tampering, wrong issuer/audience/key, expired/future evidence, fixture rejection, altered observations and wrong artifact/attempt identities. These tests prove the implemented protocol boundary. A live Verify issuer and signer are not yet deployed.

## Branchline handoff

`prepareBranchlineHandoff()` re-verifies the original Verify token and requires `eligible`. It binds the expected six-field subject to an immutable artifact URI/digest, source repository, exact source commit, build ID, target ID and environment digest. It returns the binding plus its canonical digest. The token and token digest accompany the handoff so the delivery authority can independently verify them.

The receiving service must fetch bytes by immutable reference and recompute the artifact digest, resolve the exact target/environment, and apply its own clearance and rollout policy. A URI or build ID alone is not proof of artifact bytes. There is deliberately no promotion request to a guessed URL. A link containing `verdict=passed`, an unsigned prototype export, a selection score or a browser screenshot cannot clear a release.

## Remote compute and evaluator transport

`platform/src/adapters/remote-compute.ts` is a client for a separately deployed isolation service. All dispatch/status/cancel/evaluate URLs must be explicitly installed HTTPS endpoints on allowlisted origins; the repository provides no pretend service behind these routes. Compute and evaluator credentials must be distinct. Redirects are disabled, response sizes and deadlines are bounded, and error bodies are not exposed.

`dispatch()` sends only the candidate artifact, approved search-input artifact, exact identities, reservation ID and hard cost/duration ceilings. The explicit projection drops stray labels or evaluator credentials on a supplied object. A content-derived `Idempotency-Key` accompanies every request, and the acceptance receipt must echo the exact request digest and attempt. The service must enforce idempotency durably before starting external work. Egress allowlists, process/container isolation, read-only artifact mounts, resource limits and per-call model-gateway budget reservations are requirements of that deployed service; this HTTP client does not provide those controls by itself.

`observe()` preserves missing billing as uncertain. A settled bill requires a nonnegative exact micro-USD amount and billing receipt ID. `requestCancellation()` records only acknowledgement: cancellation does not prove the process stopped or that no more charges occurred. Timeouts and lost replies leave reservations uncertain until reconciliation. There are no automatic mutation retries.

`evaluate()` sends the immutable candidate output artifact to the independently credentialed evaluator endpoint, then verifies the signed complete result. Candidate execution never receives the evaluator credential. The evaluator must use its installed contract/scorer/suite identity and must not execute candidate-supplied evaluator code. The caller persists the verified result and reconciles all proposer, target, grader, tool and compute charges through the platform ledger.

**Validation:** contract tests cover stable idempotency, narrow payloads, separate credentials, redirect policy, uninstalled origins, identity mismatch, cancellation ambiguity, missing billing and unsigned evaluator results. A production isolation service and independent evaluator deployment remain prerequisites for live campaigns.

## GEPA: actual pinned Python search engine

`platform/optimizers/gepa_bridge.py` uses the real `gepa.optimize()` API through a custom adapter. `requirements-gepa.txt` pins the PyPI `0.1.4` wheel by SHA-256 `12b971039599625c156d2231f6d72a29c31a22e9c237689459b5f1a3c353f532`. The [release source tag](https://github.com/gepa-ai/gepa/tree/8b0ce6cd99a234f6b74daf37558a2ac0ce18f975) and [PyPI artifact metadata](https://pypi.org/pypi/gepa/0.1.4/json) were checked. The tag's source `pyproject.toml` still names `0.1.3`; pinning the published wheel avoids accepting that mismatched source version. The bridge verifies installed distribution version `0.1.4` at startup.

```sh
uv venv --python 3.12 platform/optimizers/.venv
uv pip install --python platform/optimizers/.venv/bin/python --require-hashes \
  -r platform/optimizers/requirements-gepa.txt
platform/optimizers/.venv/bin/python -m unittest discover \
  -s platform/tests -p adapters_gepa_test.py -v
```

The bridge speaks bounded JSON lines on stdin/stdout. A `start` frame declares `autoresearch.gepa.v1`, campaign/contract/proposer identities, permitted text components, explicit disjoint development/selection case IDs, a seed, evaluation/proposal counts, a wall-clock budget and cost ceilings in micro-USD. It accepts no expected answers, hidden confirmation cases, arbitrary component additions or nonfinite JSON values.

GEPA emits `evaluate` and `propose` requests to the supervisor. The supervisor reserves the operation ceiling before any provider call, uses the pinned proposer or independently owned evaluator, persists evidence, settles known costs, and replies with matching request identity, reservation ID, evidence digest and exact charge. Evaluations must return the exact case order with complete scores, outputs and approved feedback. The optimizer has no provider SDK, model credentials or direct model network calls. The supervisor must enforce the process I/O deadline and sandbox egress; an in-process timer cannot interrupt a blocked pipe read.

The bridge independently checks every operation ceiling and hard evaluation/proposal limits because GEPA's own iteration-level stopping may overshoot a nominal evaluation count. Missing/ambiguous outcomes stop the bridge for reconciliation. Its final winner is explicitly `releaseEligible: false`. Budget exhaustion does not invent a winner; the control plane retains previously recorded candidates/evidence.

**Validation:** six Python tests passed using the hash-pinned real GEPA distribution, including an actual deterministic two-split search through supervisor RPC. The supplied fixture proposer improves the selection score to 1.0 with zero model/provider calls. This establishes engine/protocol compatibility, not real model quality or an installed live supervisor.

## Promptfoo: pinned CLI evaluator adapter

The isolated package in `platform/optimizers/promptfoo/` pins `promptfoo@0.127.0` with a complete npm lock. The [release](https://github.com/promptfoo/promptfoo/releases/tag/0.127.0) maps to source commit `1f5cf5df0c3820f6b33b5a4eb7e37939a66c5d37`; its supported Node versions are `^22.22.2 || ^24.15.0 || >=26`. The [pinned export types](https://github.com/promptfoo/promptfoo/blob/1f5cf5df0c3820f6b33b5a4eb7e37939a66c5d37/src/types/index.ts) and [CLI documentation](https://www.promptfoo.dev/docs/usage/command-line/) define the parser and invocation.

```sh
npm ci --prefix platform/optimizers/promptfoo --ignore-scripts
node platform/optimizers/promptfoo_smoke.mjs
```

`promptfoo_runner.mjs` validates the exact package version and hashes sealed evaluator configuration and candidate-prompt bytes. Config and candidate paths are resolved under separately installed roots with symlink-escape checks. The prompt bytes are copied into an isolated temporary directory before execution. Run the trusted evaluator bundle on a read-only mount; imported configuration dependencies need their own sealed bundle digest and cannot be candidate-writable. The CLI is spawned without a shell, with bounded concurrency, no cache/write/share, suppressed stdout/stderr and a deadline that terminates the process group. Only explicit model-gateway variables are forwarded; arbitrary environment secrets are not inherited.

Full CLI output belongs to the trusted evaluator lane. `normalizePromptfooOutput()` accepts the pinned `OutputFile`/`EvaluateSummaryV3`, checks sealed case identities, repeats and complete coverage, rejects cached target/judge outputs, and reconciles summary counts against rows. Exit code 100 represents failed assertions and remains usable evidence. Other unsuccessful exits are infrastructure failures. Missing reported cost stays `null`; even present provider cost is partial and cannot settle the all-in platform ledger.

The normalizer uses the pinned `failureReason` enum (`NONE=0`, `ASSERT=1`, `ERROR=2`). Assertion failures also populate the CLI's `error` string; treating every nonempty error message as infrastructure failure would corrupt the denominator. The actual CLI fixture is piped through the TypeScript normalizer in a regression test when the isolated package is installed.

**Validation:** the actual installed CLI ran the checked-in echo fixture: one intentional pass, one intentional failure, zero errors and exit 100, with zero model-provider calls. The normalizer has adversarial tests for incomplete, duplicate, cached and contradictory evidence. No Promptfoo server or public viewer is deployed.

## Nathan and private access

`authenticateNathanMcp()` uses the actual `NathanVerifier.mcpGrant({ token, resource })` binding and requires live effective scopes. It ignores plain `X-Nathan-*` identity headers, distinguishes missing/revoked tokens (401), missing permissions (403) and unavailable authorization (503), and does not add a local permission cache. `nathanProtectedResourceMetadata()` produces RFC 9728 metadata for the installed exact resource URL and authorization server.

For installation, create an explicit Autoresearch Nathan application, declare scopes such as `campaign:read`, `campaign:write`, `evidence:read` and a separate confirmation/release permission, register the exact MCP HTTPS resource, grant the owner the intended roles, and bind the correct identity Worker entrypoint. Nathan registration starts disabled and must be enabled through the administrator's existing workflow. Gatekeeper policies can further restrict actions/resources; this adapter does not invent a Gatekeeper API.

For a browser-only private installation, the platform can use its separately configured Cloudflare Access owner policy. If adopting Nathan browser authentication instead, follow Nathan's signed-principal SDK and app-pinned `resolveAccess` contract. The source explicitly refuses machine/client-credentials and DPoP-bound tokens on that user-token path; a generic bearer token or token `roles` claim is not sufficient authorization. Do not reuse the remote MCP adapter as browser session authentication.

## Operational status semantics

Use **not configured** when required credentials/bindings are absent; **configured, unverified** when they are installed but no real handshake has succeeded; **local fixture verified** for the GEPA/Promptfoo smoke results above; and **blocked** for prototype-only or unavailable capabilities. A successful mock, build, fixture run or source inspection cannot produce a live connected indicator. Preserve the source version, provider/configuration digest and last verified check with each successful live integration check. None of the work described here deployed services, granted external access, pushed a release or ran a paid model campaign.
