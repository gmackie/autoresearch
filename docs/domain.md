# Campaign, evaluation and search contracts

The domain layer is in `platform/src/domain`. It contains JSON-only immutable contracts and pure transitions. Effect 4.2.1 schemas decode external data strictly, including rejection of unknown fields. Domain transitions throw `DomainError` with a stable `code`; the Effect service layer translates failures into typed service errors. The Durable Object layer must apply read/transition/write atomically or use a persisted revision check around asynchronous hashing.

## Run the credential-free pilot

From `platform`:

```sh
node --import tsx examples/atlas-pilot.ts
node node_modules/vitest/vitest.mjs run tests/domain.test.ts
```

The pilot is a deterministic **development fixture**, not a real Atlas, model, or independent confirmation benchmark. It evaluates five predefined data-only policies over eight synthetic cases. Expected case success counts are 2, 3, 4, 5, and 8 out of 8. Provider spend is zero; durations are simulated at two milliseconds per fixture tool call. This deliberately simple baseline establishes that measurement, selection, budget accounting, evidence lineage, and state transitions work. It does not demonstrate that an LLM improved or that the best policy generalizes.

The cases cover exact identity, ambiguity, denial, missing entities, pagination, repository subpaths, ownership, and environment filtering. Each case starts with a fresh local backend state. Authorization rules and grader expectations are fixed. Candidate parameters can change pagination, ambiguity handling, denial wording, filters, and subpath resolution. They cannot change fixture answers, access checks, source identity, or evaluator code. Repository readers can inspect this development fixture; it is not a hidden confirmation corpus.

`runAtlasFixturePilot` uses the same lower-level operations as the durable workflow:

| Function | Responsibility |
| --- | --- |
| `createAtlasFixtureCampaign(options)` | Seal source, suite, evaluator, environment, search strategy, trial limit and zero provider budget |
| `prepareAtlasFixtureTrial(snapshot, index, now)` | Allocate candidate, logical trial, reserved physical attempt, and campaign allowance; return replay-safe preparation |
| `dispatchAtlasFixtureTrial(snapshot, attemptId, now)` | Move the allocated attempt to running after external/account admission |
| `evaluateAtlasFixtureCandidate(snapshot, candidate, trial, attempt)` | Run only the fixed simulator with a bounded data policy; return immutable evaluator evidence |
| `completeAtlasFixtureTrial(snapshot, result, now)` | Validate every manifest binding, settle cost, append evidence, terminate attempt and compare search candidates |

The control plane must fence concurrent Workflow generations and own physical dispatch. An existing running attempt is not authorization for another executor to make the same provider request. Domain idempotency protects records; it is not an exactly-once guarantee for external side effects.

## Immutable identity

Canonical JSON v1 sorts object keys, preserves array order, uses standard finite JSON number encoding, and rejects undefined, non-finite numbers, cyclic objects, accessors, unpaired UTF-16 surrogates, sparse arrays, exotic prototypes, and symbol/hidden properties. SHA-256 hashes the UTF-8 canonical bytes. Sealing deep-clones and recursively freezes objects, so retained caller references cannot modify them. This is the project's explicitly versioned canonical format; it is not a claim to implement every feature of another canonicalization standard.

The campaign digest binds approved intent, source reference, evaluator contract, search strategy, maximum trials, budget/confirmation holdback, name, identity and creation time. The evaluation contract binds suite membership and dataset digest, evaluator version and artifact digest, environment digest, evidence mode, exact mutable-path allowlist, quality threshold, minimum improvement, and retry/time limits. `assertCampaign` and `assertContract` reject drift. A changed grader or fixture needs a new campaign and baseline.

Candidate identity binds source, artifact and behavior digests, parent candidate, model/provider revision semantics, declared mutation paths, hypothesis and bounded parameters. Search status and measured metrics are derived state and do not alter candidate identity. Declared mutation paths are checked against the sealed allowlist. An actual live source/execution adapter must independently verify the real diff and artifact contents: a declaration alone cannot prove that candidate code did not change protected files.

Logical trials bind exact campaign/candidate/artifact/contract/suite/environment identities, expected evaluator, complete case membership, split, repetition, seed and attempt policy. Physical attempts have independent IDs, ordinal numbers, executor identity, dispatch keys, timestamps, provider response IDs and immutable terminal evidence.

The example's fallback evaluator/environment digests identify the versioned fixture specification and simulator settings. Deployment build tooling should supply the digest of actual evaluator source/build inputs and pinned dependencies. Live execution requires exact executable artifact and runtime identities; a specification hash alone is insufficient provenance.

## Authoritative evaluation

`createEvaluatorResult` accepts rows only for the exact sealed case set, once each. Error, invalid, cancelled and unknown cases remain explicit rows. Aggregate metrics are recomputed from rows. `validateEvaluation` checks the trusted evaluator principal supplied by the authenticated server, exact attempt identity, all manifest bindings, rows, metrics and result digest. Candidate output is observation data; it does not become an authoritative score.

The fixture runs trusted code with data-only candidate parameters in the same process. That is valid for this deliberately restricted simulator. It is **not** isolation for arbitrary candidate code. Live adapters must keep candidate execution, evaluator credentials, grading code, expected outcomes and independent confirmation data in separate trust scopes. The `RemoteEvaluationRequest` contract separates an executor observation from an authoritative evaluator result and rejects attempts to relabel fixture evidence as live.

An authenticated evaluator ID is a server-side fact, not a field a caller may supply to grant itself authority. The same applies to `authenticated: true` on Verify receipts: only the signature-verifying adapter may produce the value passed into `recordVerifyConfirmation`. Never deserialize untrusted JSON into a trusted domain capability and skip the authentication adapter.

## Search and confirmation

The first feasible evaluated candidate becomes the search incumbent. Later candidates must share the sealed contract, exact case membership, split, environment, and evidence mode. Incomplete evidence yields `inconclusive`; critical violations yield `rejected` regardless of score. Candidates below the quality floor are rejected. A candidate replaces the incumbent only when success rate increases by at least the frozen minimum improvement. The complete metric vector is retained; no cost/latency gain can erase a hard violation.

Repeated adaptation to development or selection results does not create independent evidence. This bounded fixture provides no confidence interval or held-out generalization claim. Repeated stochastic live tasks need a planned task-level paired analysis and independent Verify confirmation with its own submission budget.

Search selection does not modify confirmation or release. Verify subjects bind campaign, candidate, artifact, contract, search-suite and environment identities. A signature-authenticated, unexpired Verify receipt must match that exact subject. The independent confirmation run/evidence identity remains a separate field owned by Verify. Fixture campaigns and fixture candidates cannot receive live release eligibility. Recording a Verify result still does not authorize deployment; Flightdeck owns release clearance.

## Budgets and failures

All currency values are nonnegative safe integer micro-USD. The ledger supports separate proposer, target, grader, compute, tool and confirmation categories. Every physical paid operation needs its own conservative allowance before dispatch. A reservation id is idempotent only for the identical charge identity and amount.

The summary separates spent, reserved and uncertain amounts. Uncertain charges retain their entire allowance until reconciliation. Expired leases, lost responses, cancellation, and missing telemetry do not establish zero cost. Confirmation holdback is unavailable to search until it is spent or reserved for confirmation. Settlement records actual overages even if they exceed the allowance; the budget becomes overdrawn and future admissions stop. Conflicting repeat settlements fail instead of overwriting history.

Only independently established non-dispatch allows a reserved allowance to be released. A cancellation flag does not establish that a running provider stopped billing. The runtime must reconcile both campaign and shared account ledgers; independent per-campaign reducers alone do not enforce an account-wide cap.

A retry uses a fresh physical attempt and allowance under the frozen retry limit. Completed target outcomes cannot be repeatedly retried until they pass. Unknown outcomes are immutable and remain in history even if a later attempt succeeds; subsequent cost reconciliation is recorded in the ledger. Terminal result recording is append-once and idempotent for identical content. A conflicting success cannot replace a failure or cancellation.

`costPerSuccessfulTask(totalAttributableMicrousd, successes)` returns `null` for zero successes. For campaign economics, pass total attributable spend across all proposal, execution, grading, failure, retry and confirmation attempts. Per-evaluation row metrics are not a substitute for the full campaign ledger.

## Validation scope

`platform/tests/domain.test.ts` checks canonicalization and immutability; strict input decoding; campaign/evaluator/strategy drift; protected mutation declarations; sealed case membership; candidate-authored score rejection; wrong attempt and forged metrics; hard gates and incomplete outcomes; idempotent terminal evidence; fresh retry identities; shared-state budget admission, holdback, unknown costs, reconciliation and overage; deterministic fixture replay; and separation of fixture search from independent confirmation/release. These are domain tests. Runtime integration tests must separately exercise durable storage races, cancellation, Workflow replay, immutable object storage, auth, and deployment boundaries.
