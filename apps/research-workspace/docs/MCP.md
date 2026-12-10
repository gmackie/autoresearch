# Research MCP endpoint

The Site Worker exposes `POST /mcp` as an authenticated interface to the same workspace, campaign, trial, review and delivery APIs used by the UI. It implements the **2026-07-28** protocol and the **2026-07-28 tasks extension**. Task state comes from durable trial records. The MCP adapter does not execute a second search engine or manufacture completion events.

The source of the tool catalog is `worker/mcp-catalog.js`; request handling is in `worker/mcp.js`. `worker/index.js` supplies the authenticated API and stream adapters. `.openai/hosting.json` declares the Site's `mcp` capability, and `scripts/build-worker.mjs` bundles the handlers into the Site Worker.

## Authentication and workspace selection

The Site must run behind **private Site OAuth**. The hosting boundary supplies the verified `oai-authenticated-user-id`; the application uses that verified subject as the research actor. The application does not accept an actor from a tool argument, JSON body, caller `Authorization` value, or `X-Research-Actor` assertion. The hosting boundary must prevent an untrusted client from supplying its own verified identity header. Do not expose this Worker behind an untrusted public reverse proxy that simply forwards that header.

The Site proxy sends requests only to the configured HTTPS `RESEARCH_BACKEND_ORIGIN`. It constructs backend headers from scratch, uses the server-only `RESEARCH_SERVICE_TOKEN`, and rejects upstream redirects. Browser cookies and caller credentials are not forwarded to the backend. The backend then checks workspace membership and the role required for the particular operation. A capability declaration does not grant permission to mutate a workspace.

Workspace selection belongs to **each HTTP request**:

| Input | Behavior |
| --- | --- |
| `X-Research-Workspace: <workspaceId>` | Select this workspace for the request and all API calls it causes. |
| `/mcp?workspace=<workspaceId>` | Equivalent query selection when no workspace header is supplied; useful when an integration stores an endpoint URL. |
| Neither | Use the authenticated actor's personal workspace. |

Workspace identifiers contain 1–80 ASCII letters, numbers, underscores or hyphens. Header selection takes precedence over query selection. The backend verifies membership even when an identifier is structurally valid. Resources and task handles are interpreted inside the request's workspace. A handle does not confer access to another workspace.

There is **no session-global workspace mutation**. Repeat the same workspace selection when polling a task, retrying an intent, reading its evidence, or subscribing to its updates. A client can use different authorized workspaces concurrently by sending different selectors. The browser UI similarly captures workspace scope when it queues a command, so changing the visible workspace cannot redirect an earlier retry.

## Discovery and request metadata

Use `server/discover` to read `supportedVersions`, `capabilities`, and server identity under `_meta["io.modelcontextprotocol/serverInfo"]`. The advertised current capabilities are tools, subscribed resources, and `io.modelcontextprotocol/tasks`. `GET /api/research/capabilities` also exposes the catalog, current protocol version and actual backend capabilities to the authenticated UI.

Current clients should send the protocol version and their capabilities in every request's `_meta`, with matching HTTP routing headers where used. An example trial admission request is:

```http
POST /mcp HTTP/1.1
Content-Type: application/json
MCP-Protocol-Version: 2026-07-28
MCP-Method: tools/call
MCP-Name: research_run_trial
X-Research-Workspace: ws_example
```

```json
{
  "jsonrpc": "2.0",
  "id": "admit-1",
  "method": "tools/call",
  "params": {
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": {
        "name": "research-client",
        "version": "1.0.0"
      },
      "io.modelcontextprotocol/clientCapabilities": {
        "extensions": {
          "io.modelcontextprotocol/tasks": {}
        }
      }
    },
    "name": "research_run_trial",
    "arguments": {
      "campaignId": "retrieval-search",
      "idempotencyKey": "intent-2026-12-10-001"
    }
  }
}
```

Authentication is supplied by the Site OAuth integration; the example deliberately contains no backend service credential. The caller must already have access to the selected workspace and campaign.

If both protocol metadata and `MCP-Protocol-Version` are present, they must agree. `MCP-Method` must match the method. `MCP-Name`, when present, must match the tool name for `tools/call` or the task ID for task operations. Mismatches produce error `-32020`. An unsupported version produces `-32022` with `data.supported` and `data.requested`.

A legacy `initialize` handshake advertises `2025-11-25` for older clients. The current integration, subscription and task contract is the 2026-07-28 interface described here; a legacy initialization does not store capabilities or a workspace selection for later requests.

## Tools and durable intent

`tools/list` returns the executable catalog and its JSON schemas. Top-level unknown arguments are rejected; campaign/trial IDs, action enums, required fields and bounded strings are validated before any mutation. Backend validation remains authoritative for scientific definitions, roles and state transitions.

| Purpose | Tools |
| --- | --- |
| Workspace and execution availability | `research_workspace`, `research_capabilities`, `research_get_paradigms`, `research_audit` |
| Experiment definition and inspection | `research_create_experiment`, `research_get_experiment`, `research_get_contract`, `research_get_system_links` |
| Search execution | `research_run_trial`, `research_control_search` |
| Candidate evidence and holdout | `research_get_evidence`, `research_evaluate_holdout` |
| Human decisions | `research_request_review`, `research_record_review` |
| Shared research records | `research_save_draft`, `research_save_dataset`, `research_annotate` |
| Approved downstream handoff | `research_request_handoff`, `research_get_handoff`, `research_reconcile_handoff` |
| Repository preparation and source verification | `research_repository_capabilities`, `research_repository_example`, `research_repository_source_snapshot`, `research_repository_create` |
| Repository state and execution | `research_repository_list`, `research_repository_get`, `research_repository_action`, `research_repository_evidence`, `research_repository_events` |

Mutating command tools require an `idempotencyKey`. Persist that key **before** sending the request and reuse it for the same operation after a timeout, connection loss or uncertain response. Do not create a new key merely because an acknowledgement was lost. An experiment creation uses its stable `campaignId` as the durable identity; retries must reuse that identity and definition. Admission still observes the campaign's iteration limit, concurrency, reservations, scientific contract and runner availability.

`research_control_search` accepts `start`, `pause` or `stop`. Pause ends new admissions while current trials can finish. Stop fences and cancels active trials according to the engine's accounting rules. A single task cancellation is a separate operation and does not stop every lane.

Tool execution errors such as a backend authorization denial are returned as a completed tool result with `isError: true`, not as successful work. Invalid arguments are JSON-RPC error `-32602`. Unknown methods are `-32601`. MCP requests require JSON and are bounded to 3 MiB at the Site proxy. Legacy backend operations retain their narrower 512 KiB limits. Only allowlisted backend paths are accepted, with bounded event cursors kept on the fixed authenticated upstream.

The catalog's capability and description fields do not establish that an external runner or downstream receiver has been configured. Read `research_capabilities`. The owned retrieval benchmark runs real deterministic measurements; the synthetic runner remains explicitly labeled. Reviews, approval records and handoff requests do not authorize a merge or production deployment. See [RUNNERS.md](RUNNERS.md), [SCIENTIFIC-CONTRACTS.md](SCIENTIFIC-CONTRACTS.md) and [DELIVERY.md](DELIVERY.md) for those boundaries.

## Repository recipes and search policies

`research_get_paradigms` is a read-only authorized catalog of twelve repository recipes, six implemented search methods, command-template choices, and explicit evaluator readiness. It uses `GET /api/paradigms`, also available through the authenticated Site proxy at `/api/research/paradigms`. The catalog is shared product configuration; it does not resolve private repository contents or provider catalogs.

Save repository definitions with `research_save_draft`, using `definition.repository.schema: "autoresearch.repository-plan.v1"` and `runner.kind: "repository-plan"`. Commands are exact argv arrays, never executed by this endpoint. The workspace normalizes the top-level, `optimization`, and `optimizationContract` forms and rejects unknown nested fields. Incomplete pins and semantically unfinished plans can remain drafts.

Optional `definition.search` uses `autoresearch.search-policy.v1` with `greedy`, `best-of-n`, `coordinate`, `random-search`, `random-restart`, or `beam`. Measured contracts pin their policy and trial assignments pin the actual search operator and admitted parent. A missing search field retains legacy retrieval behavior. A repository plan cannot be created as a measured retrieval campaign. The separate repository tools execute only installed compatible profiles; the first profile runs one JavaScript module. Simulation requires an explicit synthetic runner.

Completed best-of-N or coordinate trials may have `selectionPending: true`. Their measurements can be inspected, but holdout, review, and handoff operations reject them until the group resolves. Finishing the group or explicitly stopping the search resolves admitted evidence; a truncated comparison records its size and stop reason. The detailed recipes, schemas, and execution rollout are in [REPOSITORY-PARADIGMS.md](REPOSITORY-PARADIGMS.md).

### Repository execution tools

The catalog contains 29 tools. `research_repository_example` supplies a complete runnable input. `research_repository_source_snapshot` verifies a supplied native Source acquisition, raw commit and exact files; it does not fetch a provider or execute code. `research_repository_create` prepares the immutable input and requires an idempotency key; it does not start the baseline.

`research_repository_action` admits `baseline`, `start`, `pause`, `stop`, `validate`, `approve` or `handoff`. The last three require `candidateId`. Approval requires an owner/admin and exact passed final validation. Runway handoff also requires exact pinned provider context. These tools return admission receipts, including when a client declares the tasks extension. Repository completion is observed through run state, evidence, retained events and resource subscriptions; the existing retrieval task handles are unchanged.

Run snapshots are compact. `research_repository_evidence` loads the selected candidate's exact source/patch, command receipts, raw observations and final-validation evidence under the same workspace authorization. Expected fixture values are not returned. `research_repository_events` returns at most 256 retained events with `cursor` equal to the last returned event, `latest` equal to the current head, `hasMore`, and explicit `gap`/`reset` markers. Continue with the returned cursor; do not skip to `latest` while another page remains.

## Linked project, code, and deployment

`research_create_experiment.definition.systemLinks` accepts the typed contract in [SYSTEM-LINKS.md](SYSTEM-LINKS.md). Resolve IDs and immutable pins through providers the caller can access; do not reuse a synthetic catalog or treat a label as an identity. The saved record remains unverified by the provider until an authorized adapter resolves it. The research contract still hashes those exact supplied pins.

`research_get_system_links` and its resource template use the same workspace authorization as experiment reads. The response distinguishes `contractBound` from `referenceVerification`, and reports no deployment observation when none has been obtained. Catalog availability is reported independently of delivery bindings in `research_capabilities`.

`research_request_handoff` accepts the new `runway` target. Context is loaded from the approved durable experiment; it cannot be supplied as a tool override. The historical `flightdeck` target remains a separate identity. Neither target authorizes production deployment.

## Resources

`resources/list` returns the selected workspace and its projected campaigns. `resources/templates/list` describes the parameterized contract and evidence resources. Every `resources/read` resolves through the same authorized API as the corresponding tool:

| URI | Contents |
| --- | --- |
| `research://workspace` | Shared workspace snapshot, campaign projections, reviews and other authorized records. |
| `research://campaign/{campaignId}` | Authoritative campaign state and retained trial history. |
| `research://contract/{campaignId}` | Immutable scientific contract and its content digest. |
| `research://links/{campaignId}` | Saved KanBanger, Source, and Runway references, context digest, contract binding, and explicit verification/connection state. |
| `research://trial/{campaignId}/{trialId}` | Candidate state, available evidence and authenticated execution receipt. |
| `research://repositories` | Compact authorized repository experiment index. |
| `research://repository/{runId}` | Current repository run, compact candidates, validation, approval and handoff state. |
| `research://repository-trial/{runId}/{candidateId}` | Exact repository candidate, development evidence and independent validation evidence. |

Workspace projections intentionally omit large case-level evidence. Read the trial resource for full evidence. Dataset manifests expose identities, split counts and digests; a contract resource is not a route to private held-out case inputs. Evidence from an explicitly authorized holdout evaluation is recorded separately from development evidence.

## Tasks

`research_run_trial` returns `resultType: "task"` only when the caller declares:

```json
{
  "io.modelcontextprotocol/clientCapabilities": {
    "extensions": {
      "io.modelcontextprotocol/tasks": {}
    }
  }
}
```

The declaration belongs inside that request's `_meta`. The adapter first admits the trial, obtains its actual ID, and reads its durable state before returning the task handle. The handle is `trial.{campaignId}.{trialId}`. Clients without this capability receive a regular completed tool result containing the admission receipt and task identity, rather than a fabricated synchronous evaluation.

Task methods require the capability declaration on **every request**. A capability on an earlier admission or discovery call does not carry forward. Missing task capability returns `-32021` with the required capability declaration. Missing tasks return `-32602`.

| Method | Behavior |
| --- | --- |
| `tasks/get` | Read the current durable trial projection. |
| `tasks/update` | Validate that the task exists and return an empty completed acknowledgement; no interactive input is required by this runner. |
| `tasks/cancel` | Cancel that trial using a stable cancellation key derived from its task ID. Other trials and search lanes are unaffected. |

There is no `tasks/result` method in this interface. The terminal result is returned by `tasks/get` and task notifications. Proposing, running and scoring trials map to `working`; cancelled trials map to `cancelled`. A completed scientific trial maps to `completed` with its tool result. A failed trial also maps to `completed`, with `result.isError: true`, as permitted by the extension for a completed tool invocation that encountered an execution error. The task record includes ISO timestamps, `ttlMs: null`, and a 2,000 ms polling hint.

Task completion and final provider billing are separate. A failed or cancelled task can retain unknown usage and a reservation until authenticated reconciliation completes. Clients must inspect the trial's usage settlement rather than treating terminal task status as proof of a final invoice.

## Subscriptions

`subscriptions/listen` accepts `params.notifications.resourceSubscriptions`, `taskIds` and `resourcesListChanged`. Subscribe to at most 32 resource and task IDs in one request. Any task subscription requires the tasks extension on that same request.

The response is a Server-Sent Events stream. It begins with `notifications/subscriptions/acknowledged`; the subscription ID in each notification's `_meta` is the initiating request ID. Later notifications use `notifications/resources/updated`, `notifications/resources/list_changed` and `notifications/tasks` as requested. Task notifications contain current durable task state. Resource update notifications tell clients to read the resource again.

Before opening the stream, the adapter authorizes every requested resource and task. It then bridges the authorized WorkspaceDO WebSocket, rechecks membership before emitting updates, and closes delivery if authorization fails. Workspace membership removal also closes the source connection. Client cancellation or disconnect closes the upstream socket and clears the keepalive timer. Streams emit a keepalive comment every 20 seconds; these comments do not claim new research progress.

## Verification and operating limits

Run:

```sh
node scripts/check-mcp.mjs
node scripts/check-workspace-client.mjs
```

The MCP suite contains **14 passing protocol and proxy scenarios**: discovery/schema correctness, argument validation before mutation, authorized tool/resource routing, retry identity, durable task handles, per-request capability declarations, single-trial cancellation, task updates and unknown-task errors, version/routing mismatches, subscription validation, SSE task updates, revoked stream delivery, trusted identity forwarding, and honest tool failure reporting.

These tests use an isolated API fixture. They establish protocol behavior and identity forwarding; they do **not** claim that an external model, downstream service, or cloud deployment executed. Actual owned benchmark execution, persistence, role enforcement, recovery and workspace isolation are covered by `scripts/integration/check-workspace.mjs` and the workerd integration suites. The client suite adds **16 passing scenarios** for durable retry keys, browser persistence failures, exact request bodies, workspace scope, and monotonic merging of full evidence with workspace summaries.

The endpoint supports the bounded tools, resource templates and task operations described here. It does not advertise prompts, arbitrary code execution, unrestricted URL fetching, a general-purpose shell, or autonomous production deployment. Operational configuration and credentials must be supplied through the deployment's server-side configuration before a live integration can use the corresponding adapter.

## Protocol references

- [MCP 2026-07-28 base protocol](https://modelcontextprotocol.io/specification/2026-07-28/basic/index)
- [MCP protocol versioning](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)
- [Server discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover)
- [Tasks extension 2026-07-28](https://modelcontextprotocol.github.io/ext-tasks/specification/2026-07-28/tasks.html)
