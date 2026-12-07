# Isolated backend verification

Run from the workspace package root: `apps/research-workspace` in `gmackie/autoresearch`, or the root of the Sites checkout.

These checks exercise the checked-out source. They never call the published Site or research Worker, load production secrets, or deploy anything. Generated service tokens exist only inside the test process. Workerd tests disable external Worker requests and development-registry discovery.

## Requirements and commands

Install the repository's pinned dev dependencies, including `esbuild` and `miniflare`. Use Node 24 LTS. The fake harness requires `node:sqlite`; this is a runtime dependency of that check, not a browser dependency. Run one process at a time in constrained environments.

| Command from workspace package root | Runtime and meaningful coverage |
| --- | --- |
| `npm run check:backend` | Node SQLite with fake Durable Object contexts, a fake clock, and manual alarms. Exercises auth, input limits, create-once identity, duplicate commands/deliveries, budget reservations, cancellation fences, lease expiry, rollback-before-broadcast, reconstruction, replay, and the independent 5,000-trial capacity ceiling. |
| `npm run check:workerd` | Actual workerd through Miniflare. Exercises real SQLite/alarms for two trial objects, forced campaign eviction with hibernating WebSockets, ordered live frames, cursor replay, command idempotency, local process restart persistence, and cancellation. |
| `npm run check:bridge` | Actual workerd with the Site proxy and backend connected inside the same isolated test. Exercises platform identity-header enforcement, server credential injection, same-origin commands, HTTP route mapping, WebSocket upgrade and streamed cancellation. |
| `npm run check:ranked-runtime` | Actual workerd with the Site proxy. Imports a four-goal fixture, selects a quaternary winner while rejecting a primary regression, then completes a fresh synthetic trial and verifies all four comparisons arrive in the event stream. |

Equivalent direct commands are `node scripts/integration/<check-name>.mjs`. The three workerd scripts bundle the current backend in memory, create unique paths under `os.tmpdir()`, and dispose/delete their local databases in `finally`. No snapshots, generated bundles, or SQLite files belong in source control. The main workerd check intentionally reuses its own temporary path across two runtime instances to test persistence, then removes it.

## Compatibility date and package API

The checks preserve the original locally verified date, `2026-11-25`. The deployment example uses `2026-12-06`; these are distinct verification targets. To test the deployed date once the installed workerd supports it:

```sh
RESEARCH_TEST_COMPATIBILITY_DATE=2026-12-06 npm run check:workerd
RESEARCH_TEST_COMPATIBILITY_DATE=2026-12-06 npm run check:bridge
RESEARCH_TEST_COMPATIBILITY_DATE=2026-12-06 npm run check:ranked-runtime
```

An unsupported date must be reported or the required runtime installed; a different test date is not equivalent evidence. Each successful workerd result prints the date used.

The scripts use Miniflare v5's `convertV4MiniflareOptions` adapter plus `unsafeEvictDurableObject` and `listDurableObjectIds`. The latter takes the exported class name and optional worker name, not a binding name. Keep exact package versions in `package.json`/the lockfile. The adapter and registry behavior are documented in [Cloudflare's Miniflare README](https://github.com/cloudflare/workers-sdk/blob/main/packages/miniflare/README.md). These APIs are test tooling, not runtime code shipped to the browser or research Worker.

## Interpretation

The fake harness is useful for deterministic failure injection but cannot prove real alarm scheduling, hibernation, or Workers API compatibility. The actual-runtime checks cover those boundaries but remain local, bounded synthetic runs. Neither establishes production throughput, tenant isolation, actual provider billing, real model quality, or statistical generalization.

Record the exact commands, source commit, package versions, compatibility date, and observed outcome in the release evidence. Historical hosted verification remains in [docs/DEPLOYMENT.md](../../docs/DEPLOYMENT.md); do not reuse it as evidence that a new commit passed.
