# Portable deployment guide

Updated December 10, 2026. This repository includes measured retrieval and bounded JavaScript repository research, a separate synthetic demonstration mode, authenticated shared Durable Object state, a research MCP adapter and optional external runner/delivery protocols. This guide contains no account-specific deployment identifiers or credentials. It replaces the private deployment record in portable source exports.

## Reproduce and verify

From `apps/research-workspace` in the GitHub repository, or the root of a restored source checkout, use Node 24 and the committed lockfile:

```sh
npm ci
npm run check:all
```

This builds the application and Site Worker, runs focused source checks, then exercises disposable SQLite/workerd runtimes with external traffic disabled. The build works without a private Sites identity; registering a Site supplies its own hosting manifest. Generated bundles, credentials, private hosting metadata and local runtime databases are excluded from the portable export. `SOURCE-MANIFEST.json` records file hashes, the source commit and whether the source was dirty at export time.

Local workerd defaults to compatibility date `2026-11-25`. The deployment example targets `2026-12-06`. Use `RESEARCH_TEST_COMPATIBILITY_DATE` only for a date supported by the installed workerd and record the actual date; one target is not proof of the other.

## Deploy the research backend

Build the backend with `npm run build:backend` and deploy the complete emitted module graph. This verifies the repository evaluator implementation pin before building. The retrieval evaluator capsule remains an immutable external ES module. The example Wrangler configuration preserves it without rebundling; a raw whole-Worker bundle can change existing scientific identities. See [EVALUATOR-COMPATIBILITY.md](EVALUATOR-COMPATIBILITY.md) for the exact artifact and upgrade regression.

Start with `backend/wrangler.example.jsonc`, choosing the intended account and Worker name in your private deployment configuration. Create or preserve these bindings:

| Binding | Exported class | Initial migration |
| --- | --- | --- |
| CAMPAIGNS | CampaignDO | v1 |
| TRIALS | TrialDO | v1 |
| WORKSPACES | WorkspaceDO | v2 |
| DELIVERIES | DeliveryDO | v3 |
| REPOSITORY_CAMPAIGNS | RepositoryCampaignDO | v4 |
| REPOSITORY_TRIALS | RepositoryTrialDO | v4 |

All six classes use SQLite storage. For a new deployment, apply the documented migration sequence. For an existing deployment, retain every established namespace and apply only the missing additive migrations. The v4 migration adds RepositoryCampaignDO and RepositoryTrialDO. Do not recreate namespaces during a routine code update. Keep all established classes exported in a rollback build.

Repository execution also requires `REPOSITORY_LOADER`, a Worker Loader binding. The Wrangler example declares `worker_loaders: [{binding: "REPOSITORY_LOADER"}]`; a multipart Worker API upload uses binding type `worker_loader`. No candidate receives this binding or any other host binding. The installed profile denies external network access and uses explicit invocation limits. A missing Loader leaves preparation inspectable and execution unavailable. See [REPOSITORY-EXECUTION.md](REPOSITORY-EXECUTION.md) for the exact profile and limits.

Set a randomly generated `RESEARCH_SERVICE_TOKEN` of at least 32 characters as a Worker secret. Set the matching secret and HTTPS `RESEARCH_BACKEND_ORIGIN` on the authenticated UI proxy. Never put values in source, URLs, browser configuration or logs. Deploy the backend before the UI that requires its new API paths.

The proxy in `worker/index.js` relies on the hosting platform's verified visitor identity. A different host needs a verified identity adapter that strips caller-supplied identity headers before exposing the API. The backend combines the service credential with the trusted subject, workspace membership and action policy. The service token is not a browser or MCP client credential.

## Runtime modes and optional services

The owned benchmark is installed and executes actual retrieval cases. It pins dataset/scorer/harness/baseline identity, produces real observations and exact artifact receipts, and supports sequential, parallel and island candidate lanes. Validated private workspace datasets use the same evaluator. Unbound metrics are unavailable; uploading a goal does not install executable scorer code.

The repository profile executes one exact JavaScript module with a server-owned independent workload. Importing a complete Source export verifies source integrity, not live provider authorization. Browser, shell/package, database, API-load and additional-language adapters remain separate installations. Final validation and owner/admin approval precede an exact Runway preview intent; a missing receiver remains blocked.

Synthetic mode remains available for demonstration and is labeled explicitly. A missing external service never causes a real campaign to fall back to synthetic results. Owned execution performs no paid model call; external provider charge is zero while infrastructure billing remains unpriced.

An external runner requires `RESEARCH_RUNNER` and `RESEARCH_RUNNER_TOKEN`. Optional model proposals require `RESEARCH_PROPOSER`, its token, a server model allowlist and bounded price/usage policy. Source, Verify, open-approval and Runway adapters each require their documented service binding and separate secret. The protocols perform capability checks and preserve ambiguous-operation identity. Missing delivery configuration persists a blocked handoff. See [RUNNERS.md](RUNNERS.md) and [DELIVERY.md](DELIVERY.md).

No default deployment binds an invented provider, merges a repository or rolls out production. An approved exact candidate may request a draft, verification, evidence approval or preview through a configured receiver. That downstream receipt is distinct from research eligibility and approval.

## Publish and operate

Publish the UI under the intended private audience. Configure the hosting platform's MCP capability and OAuth protection, then verify discovery, tools, trial tasks and subscriptions using the deployed endpoint. Local MCP protocol tests do not establish that the hosting platform has provisioned OAuth successfully.

Verify an authenticated workspace, a bounded measured trial, its receipt and observations, reload/reconnect, member authorization and final holdout/review behavior. Record the source commit, artifact hash, backend version, UI version and exact hosted observations together in the deployment's private release record. A public health response proves reachability only.

Use [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md) for implemented capability boundaries, [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md) for release gates, and [OPERATIONS.md](OPERATIONS.md) for migration, rollback, credential rotation, unknown usage, stuck delivery, retention and restoration. The verified local restore boundary is process restart with the same persisted SQLite data; disaster recovery after namespace or account loss needs a separate deployment-specific exercise.
