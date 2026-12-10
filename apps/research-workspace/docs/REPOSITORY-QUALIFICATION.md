# Repository execution qualification

Observed 2026-12-10T21:15:30.211Z (UTC).

This qualification imports the complete verified snapshot acquired from the owner-private Source repository below and executes its real JavaScript baseline and candidate changes through the repository Durable Objects and actual Worker Loader in local workerd. Provider acquisition was performed separately by the authorized Source connector. The runtime verifies the supplied Git and content identities; importing bytes does not attest current provider access.

## Exact inputs

| Identity | Value |
| --- | --- |
| Source repository | `repo-968221ef-504e-4d78-8164-e57b2d69c599` |
| Commit | `e40f9f8eb09be501784bf3dcc33f74cfb0a1358e` |
| Tree | `e4bd6af773149dbae7bb11ae46f9095552e5c8df` |
| Provider manifest | `sha256:02de5ca96e0fa7908666fc80a8ea460871ade37afc5bfe4eddf79144cabb34a3` |
| Verified snapshot | `sha256:752ead59e926606c79c002a0c4db825b3ee932cf9886898f0cb5b7e245bb7946` |
| Scientific contract | `sha256:f90327f01b50ce485e0cc46732aad7ade18e3c648ae3385e4c84be857fbb95f4` |
| Final validation | `sha256:7cd04e30138c90d724f6564c6fd538ad1d00c99e3768dae3a2c0c5547a26ac93` |
| Runway handoff intent | `sha256:3b90f140206763822c8f92df5e1b7a31e0fcf7a92e1cf825322bca621d14f221` |

## Actual results

The baseline measured **237 gzip bytes** and passed every required development check. The selected candidate measured **115 gzip bytes**, preserved behavior, and passed separate final-validation cases. The deliberately incorrect alternative produced **5 required test failures** and was ineligible. These values describe the exact single-module payload and workload, not browser performance or another application's workload.

The runtime produced 52 observed stream frames and made **0 external requests**. Local compatibility date was `2026-11-25`. External runner/model charge was zero; platform compute is unpriced and is not a complete billing measurement.

## Verified behavior

- Preparation validates immutable inputs without execution; replay and workspace boundaries hold
- Source tampering, absent profiles and premature execution/review are rejected
- Baseline executes through actual TrialDO, Worker Loader and independent command receipts
- Parallel comparison retains pending barriers, streams real progress and rejects an actual regression
- Final validation re-evaluates baseline/candidate, locks search and requires exact owner/admin review
- Exact approved source, candidate and final-validation evidence reach a durable blocked Runway intent
- A second authorized actor reuses the original durable intent before acknowledgement
- Viewer permissions and live membership revocation apply to repository streams
- SQLite process restart preserves exact evidence, approvals, handoffs and idempotent command acknowledgements
- A corrupted acknowledgement is rejected without replacing the durable delivery identity
- A development improvement with a real held-out regression cannot receive approval or handoff
- Cancelling a queued final-validation job preserves completed development evidence
- Restart during an admitted cohort retains candidate identity and cancellation fences unfinished results
- Event pagination beyond 256 records advances by the returned page without skipping retained history

## Limits of this qualification

This is local workerd, Worker Loader and SQLite verification using actual Source-acquired bytes. It does not establish a production deployment, production scale, browser or database evaluator availability, or a completed live Runway preview. KanBanger/Runway identities in the local delivery test are explicit fixture references. The actual DeliveryDO retains a blocked intent when its receiver is unconfigured; no provider deployment or merge occurred. The handoff race check delays a real coordinator's acknowledgement by 500 milliseconds without replacing its evaluator, scientific evidence, or delivery persistence. A separate negative test deliberately corrupts only the returned acknowledgement digest and verifies that the coordinator rejects it while the stored DeliveryDO identity remains intact.

The normal check remains portable and uses the repository-owned snapshot. To qualify another acquired snapshot with the compatible workload, run:

```sh
REPOSITORY_QUALIFICATION_SOURCE=/path/to/verified-source.json \
REPOSITORY_QUALIFICATION_REPORT=/path/to/qualification.md \
node scripts/integration/check-repository-runtime.mjs
```
