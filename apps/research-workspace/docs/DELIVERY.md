# Approved evidence handoffs

`DeliveryDO` persists one operation for each exact approved candidate handoff. Workspace commands verify the current candidate and durable review before creating an intent. The intent records workspace, actor, campaign, trial, target, candidate digest, evaluation contract digest and evidence digest. An approval for another artifact cannot authorize this operation.

The adapters are implemented service-binding contracts. A missing binding is an explicit durable `blocked` state, visible through the workspace projection. No simulated receipt or successful downstream action is substituted.

## Targets and authorization

| Target | Binding and server secret | Action |
| --- | --- | --- |
| Source | `RESEARCH_SOURCE`, `RESEARCH_SOURCE_TOKEN` | Create a draft change for the approved candidate |
| Verify | `RESEARCH_VERIFY`, `RESEARCH_VERIFY_TOKEN` | Request verification of the exact candidate |
| open-approval | `RESEARCH_APPROVAL`, `RESEARCH_APPROVAL_TOKEN` | Submit the approved evidence request |
| Flightdeck / delivery | `RESEARCH_DELIVERY`, `RESEARCH_DELIVERY_TOKEN` | Create a preview request |

All four actions require an existing durable approved review in this implementation. Creating a draft or preview does not authorize merging, production rollout, a changed candidate, or a changed environment. The intent explicitly carries `mergeAuthorized: false` and `productionDeployAuthorized: false`. Those later actions require the downstream system's own policy and authorization. Tokens remain server-side. Receivers and their bindings must be configured before a real cross-product handoff is available.

## Receiver contract

Receivers implement protocol `autoresearch.delivery.v1`:

1. `GET /v1/research/capabilities` returns supported actions and guarantees for idempotent submission, status by intent, and exact artifact verification. DeliveryDO persists these capabilities before submission.
2. `POST /v1/research/handoffs` receives `{protocol,intent}` with `Idempotency-Key` equal to the immutable intent ID. The receiver must persist and deduplicate that identity before side effects. Reusing the key for different content is a conflict.
3. `GET /v1/research/handoffs/:id` resolves the original operation by identity, including when the submit acknowledgement was lost. A `not-found` response must declare that it is authoritative.

Every status echoes protocol, intent ID and digest, workspace and target. A successful status requires a content-addressed `autoresearch.delivery-receipt.v1` artifact with the original candidate, contract and evidence digests, target action, downstream operation ID and status. Optional URLs must be HTTPS and contain no credentials. Local digest validation proves content identity, not the validity of a downstream organization's authorization; authentication is provided by the service binding and server credential.

## Crash recovery and ambiguous outcomes

The object arms a recovery alarm before persisting an intent or dispatch lease. SQL state and its audit event commit before external I/O. A submitted intent records that an attempt occurred before contacting the receiver. After a timeout, restart or lost acknowledgement, the next action asks for status. It does not blindly submit again.

Status checks use bounded backoff. After twelve inconclusive polls the handoff enters `attention`, retains the request and evidence, and can be reconciled explicitly. An authoritative `not-found` after an attempted submission also requires inspection; no automatic replacement operation is created. Terminal success/failure and the receiver receipt remain durable.

A replaceable projection outbox sends the latest committed handoff state to WorkspaceDO with a monotonic cursor. Projection failures retry independently of delivery. A lost dashboard update therefore cannot repeat the downstream action. Handoff audit history retains the most recent 128 transitions; this bounded record is not an infinite compliance archive.

## Private object operations

Only authorized internal routing invokes these paths:

| Path | Behavior |
| --- | --- |
| `POST /initialize` | Validate and create the immutable approved intent, or return the existing identical intent |
| `GET /snapshot` | Current handoff, receipt and recent audit events |
| `POST /reconcile` | Continue capability discovery for an undispatched blocked request, or status recovery for an attempted request |

WorkspaceDO authorizes user requests, verifies that the review still refers to the live trial's immutable evidence, and indexes the operation. Public clients do not call DeliveryDO directly and cannot choose arbitrary target origins.

## Verification and deployment boundary

`node scripts/check-delivery.mjs` exercises artifact/approval validation, capability refusal, credentials, receipt mismatch, redirects, unknown outcomes and a SQLite-backed crash/restart simulation. `node scripts/integration/check-delivery-workerd.mjs` uses real workerd alarms and SQLite, loses a fake receiver acknowledgement, restarts the runtime, and proves that status recovery reaches one downstream receipt after exactly one submit. It also checks the workspace projection.

The fake receiver represents the adapter protocol only. These tests do not establish that existing Source, Verify, open-approval or Flightdeck deployments already implement it. Binding availability remains visible until compatible receivers are deployed and configured.
