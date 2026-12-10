# Repository executor

The first installed repository profile executes a real, bounded JavaScript ESM module inside an isolated Worker. It compiles and initializes the module, runs independent required assertions, measures the gzip size of the exact entry module, and produces content-addressed evidence and a receipt. Candidate code receives arguments only. The independent harness retains expected results outside the candidate isolate.

This is a small executable repository slice. It does not install npm packages, run arbitrary shell commands, execute Python/Go/Rust, or provide Lighthouse, Playwright, k6 or database adapters. Those integrations must register a distinct installed profile and pass its own execution qualification. A valid recipe does not establish that its evaluator is installed.

## Files and responsibilities

| File | Responsibility |
| --- | --- |
| `profile.js` | Installed profile, immutable harness specification, command orchestration, host-derived measurements and evidence |
| `protocol.js` | Repository assignment, lease and receipt validation; separate from retrieval assignments |
| `isolate.js` | Minimal candidate invocation wrapper and bounded response parsing |
| `cloudflare-loader.js` | Production Worker Loader adapter with no outbound, bindings, credentials or Node compatibility |
| `miniflare-isolate.mjs` | Actual local workerd adapter for integration qualification |
| `owned-fixtures.js` | Server-owned development and final-validation cases plus the small repository example |
| `implementation-manifest.json` | Exact implementation dependency bytes included in the evaluator identity |

The coordinator persists assignment acceptance before executing it and owns idempotent admission, status, cancellation fencing and recovery. `evaluateRepositoryAssignment()` is an execution function, not an idempotent queue: invoking it twice actually evaluates twice. A service or Durable Object must reconcile an existing assignment before deciding to execute again.

## Installed commands

The `workerd-module-v1` profile accepts these exact adapter commands:

```json
[
  {"id":"build","argv":["autoresearch-js","build"],"cwd":"."},
  {"id":"test","argv":["autoresearch-js","test"],"cwd":"."},
  {"id":"evaluate","argv":["autoresearch-js","evaluate"],"cwd":"."}
]
```

These names dispatch to the installed adapter implementation. They are not interpolated into a shell. A plan with `npm`, `cargo`, `go`, browser tools, or other command arguments cannot run on this profile.

Build loads the exact JavaScript entry module in a new Worker and calls a trusted compile probe. The runtime supplies only the candidate and wrapper modules; repository imports and external dependencies are not installed. Each measured repetition and warmup gets a fresh isolate. Tests invoke the named export with private fixture arguments and compare canonical JSON results outside the isolate. Final validation uses a separate fixture split and its own assignment.

The default entry file is `src/normalize-tag.js`. The owned example has a valid baseline, a smaller valid candidate, and a deliberately incorrect candidate. All are actual source files, and measurements come from their execution and byte contents. The example demonstrates executor behavior; it does not establish accuracy or performance on unrelated applications.

## Measurements and failure behavior

Supported metrics are required test failures, exact entry-module gzip bytes, elapsed build duration, elapsed suite duration, and flake rate across fresh measured repetitions. A module asset size is not a browser loading, transfer-size, CPU or field-performance measurement. Build and suite durations include the local or hosted environment's actual scheduling effects, so results from different environment digests must not be compared as though they were the same experiment.

Every planned command has an immutable receipt, including explicitly skipped commands after a build failure. Missing test results remain missing and make the result ineligible. Failed assertions are recorded as measured failures. Output bounds apply before JSON parsing and before command-log persistence. Evidence recomputes metric estimators from raw observations and the complete required inventory; caller-supplied headline metrics are not accepted.

No paid external call is made by this profile. Reported external charge is zero, while Cloudflare or local infrastructure billing remains unpriced. The result therefore does not claim a complete infrastructure invoice.

## Isolation

The production adapter requires a real `REPOSITORY_LOADER` binding and supplies `globalOutbound: null`, no environment bindings, a per-invocation CPU limit and zero subrequests. It uses an immutable loader identity derived from assignment content, split and repetition. Expected answers, control-plane credentials and source-provider bindings are not available to evaluated code.

The local adapter uses workerd through Miniflare, has no Node compatibility or host filesystem binding, and denies outbound requests. Local wall-clock deadlines dispose the workerd process. Local qualification is identified by its own environment digest and compatibility date; it is not a substitute for verifying that the production Loader binding is present.

Cancellation is cooperative at the coordinator and bounded execution layers. It prevents further case admissions and fences a late result. It does not by itself prove that a remote platform invoice is settled. The hosted adapter releases its reference on disposal; platform lifecycle and CPU limits remain the enforcement mechanism for an already executing invocation.

## Implementation identity

Run the source gate before building:

```sh
node scripts/pin-repository-runner.mjs
```

After an intentional reviewed evaluator change, regenerate the manifest:

```sh
node scripts/pin-repository-runner.mjs --write
```

The script walks local production imports with the parser, hashes every dependency, and embeds the manifest identity in the installed profile. Changed evaluator bytes therefore produce a different contract identity. Never regenerate this identity merely to silence an unexplained mismatch. A future incompatible profile release must retain the older profile implementation when continued execution of older contracts is required; this first release does not silently migrate them.

## Verification

```sh
node scripts/integration/check-repository-execution.mjs
```

The integration check executes baseline, improvement, regression and final-validation source in real workerd. It also verifies source/profile/workload tampering, syntax failure, denied host filesystem reads, denied outbound requests, oversized output, cancellation and altered or incomplete evidence. Some engine built-in module names may resolve to isolated or unsupported implementations even without explicitly enabled Node compatibility; import resolution is not a host filesystem grant. Coordinator integration checks separately establish durable acceptance, replay, recovery and delivery behavior.
