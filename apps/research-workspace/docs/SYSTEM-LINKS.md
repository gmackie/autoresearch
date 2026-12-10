# KanBanger projects, Source repositories, and Runway deployments

Updated December 10, 2026 (America/Detroit).

Autoresearch uses three separate provider identities: **KanBanger owns the project, Source owns the immutable code revision, and Runway owns deployment plans and runs.** The research workspace pins their references alongside the goals and evidence. A project label, repository URL, build result, and deployment approval are different records and never substitute for one another.

## Current delivery

| Capability | Current behavior |
| --- | --- |
| Experiment setup | Optional Project, code & deployment section with KanBanger, Source, and Runway fields; detailed provenance expands on demand |
| Drafts | Partial references survive durable drafts, including recognized legacy optimization containers; unsafe fields are rejected |
| Runnable references | Selected providers require complete identities; a Source branch name cannot replace its immutable revision |
| Scientific identity | Provider IDs, revision pins, deployment/plan references, and environment are hashed into the measured contract; display labels and URLs are excluded |
| Edits and lineage | Display-name corrections retain evidence. Changing a pinned identity creates a new experiment; the server resolves its parent inside the same authorized workspace |
| Evidence and agents | Assignments, receipts, checkpoints, evidence summaries, and approved handoffs retain the context digest |
| Source export import | Complete native acquisition, raw Git commit and exact file contents become a verified immutable snapshot; provider access is not inferred |
| Repository execution | Separate installed module profile and repository campaign/trial DOs preserve Source baseline, candidate tree/patch and final-validation identities |
| Realtime | Workspace, retrieval/repository coordinators and delivery expose authorized projections; repository snapshots recover current state and event history pages separately |
| MCP | `research_get_system_links` and `research://links/{campaignId}` expose the saved references, digest, and explicit verification state |
| Runway preview handoff | New `runway` target uses its own receiver binding, exact Source and Runway plan pins, durable intent, and status reconciliation |
| Legacy handoffs | Existing `flightdeck` targets keep their exact wire identity and original receiver; old persisted Source intents remain replayable |
| Live catalogs and external deployment status | **Not connected.** The UI reports References only; saved references remain unverified, and no deployment success is inferred |

The retrieval runner continues evaluating its pinned corpus without changing its scientific contract. The separate installed repository profile can evaluate an imported JavaScript module and finite file alternatives through Worker Loader. That import verifies byte/Git integrity; it neither fetches Source on the caller's behalf nor establishes permission to query or mutate a provider. Broader execution and provider access need their supported adapters.

## User workflow

1. Open New experiment and expand **Project, code & deployment** in Goals.
2. Enter the KanBanger workspace and project IDs. A project name/key is optional display metadata. An old free-form project label remains visible until a real project ID is supplied.
3. Enter the Source repository ID and full immutable revision. Add the Git tree OID and manifest digest under Source provenance when an approved handoff will be needed.
4. Enter the Runway workspace and an existing deployment reference, or a plan ID with its immutable revision. A deployment reference alone supports association, not a new preview request.
5. Configure ranked goals, guardrails, limits, and agents. Saving a draft permits incomplete references; creating an experiment requires every selected provider to pass validation.
6. For module execution, open **Repositories**, load a compatible execution input and attach verified Source bytes. Prepare, measure its baseline, search, inspect exact evidence, validate the selection and obtain owner/admin approval. Generic recipe plans remain separate `not-executed` specifications.
7. Request the exact approved handoff. Source/Runway controls explain missing pins, and requests remain blocked until their compatible receiver is configured. An accepted request and a completed preview are distinct states.

The interface never offers a fabricated project/repository/deployment catalog. Provider links open the relevant service under that service's own authorization. A saved URL is not a provider access grant.

### Importing an authorized Source export

Export the complete result of `source_acquire_plan`, the commit object from `source_git_object_read`, and every required `source_file_read` result through an independently authorized Source session. Submit `{acquisition, rawCommit, files}` to the Source import panel or `/api/repository/source-acquisition`. The verifier checks full membership/count/size, regular-file modes, byte digests, Git blob/tree identity and the exact commit. Sparse/missing files, symlinks, submodules, path escapes and explicit credential material are rejected.

The provider manifest pin remains distinct from the independently computed content manifest. Source-acquisition and local execution evidence are recorded in [REPOSITORY-QUALIFICATION.md](REPOSITORY-QUALIFICATION.md). The Site's live provider catalogs and request-scoped grants remain a separate rollout; do not infer their availability from successful import.

## Persisted data contract

`src/system-links.js` defines `autoresearch.system-links.v1`. All sections are optional and normalize to `null` when empty. This example uses deliberately illustrative identities:

```json
{
  "schema": "autoresearch.system-links.v1",
  "kanbanger": {
    "workspaceId": "example-workspace",
    "projectId": "example-project",
    "key": "RESEARCH",
    "name": "Retrieval quality"
  },
  "source": {
    "repositoryId": "example-repository",
    "repositoryName": "Research service",
    "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "treeOid": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "manifestDigest": "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
  },
  "runway": {
    "workspaceId": "example-delivery-workspace",
    "planId": "example-preview-plan",
    "planRevision": "sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    "environment": "preview"
  }
}
```

| Provider | Required when selected | Additional fields | Evidence identity |
| --- | --- | --- | --- |
| KanBanger | `workspaceId`, `projectId` | `key`, `name`, `workspaceSlug`, `url` | Workspace and project IDs |
| Source | `repositoryId`, `revision` | `repositoryName`, `treeOid`, `manifestDigest`, `url` | Repository ID, revision, and any supplied tree/manifest pins |
| Runway | `workspaceId`; `deploymentId` or the pair `planId`/`planRevision` | Both reference forms may coexist; `environment`, `url` | Workspace, deployment/plan IDs, plan revision, environment |

IDs are bounded opaque strings, not necessarily UUIDs. Whitespace, path separators, control characters, and ambiguous dot segments are rejected. Source commit and tree IDs are full 40-character hexadecimal Git OIDs. Source manifests and Runway plan revisions use `sha256:` plus 64 hex characters. Lowercase normalization is deterministic; invalid input is not truncated into a valid identity.

Provider URLs are credential-free HTTPS on the known service origins. Source links derive the observed repository route. KanBanger project links require a workspace slug or a validated explicit project URL. No custom origin, token, connection status, `verified` assertion, or unknown field is accepted inside the reference object.

`normalizeSystemLinks` detaches and freezes known fields while preserving semantic partials for drafts. `validateSystemLinks` enforces runnable completeness. `systemLinksDigestInput` requires valid references and emits identity fields only. Names, project keys, slugs, and URLs are display metadata. An environment is part of the deployment identity and therefore changes the digest.

## Contract, fork, and evidence rules

Linked scientific contracts include identity-only `systemLinks` and a separately recomputed `systemLinksDigest`. The enclosing digest covers both. Retrieval contracts preserve their prior representation, including omission for empty reference sets. Repository contracts always bind the verified Source snapshot and any selected KanBanger/Runway context.

Runners bind assignments, receipts and evidence to the same scientific provider context. The owned retrieval evaluator does not validate that an external project/deployment exists, so its API retains `referenceVerification: "unverified"`. Repository import additionally verifies supplied bytes and Git identities, but its provenance explicitly says current provider access remains unverified. Those are different verification claims.

Changing a project ID, Source repository/revision/tree/manifest, Runway workspace/plan/deployment, or environment changes the contract identity. The editor forks an experiment when evidence or a measured contract already exists. A measured fork discards stale scientific and baseline artifacts and asks the authenticated runtime to build a new contract. The server resolves `parentCampaignId` in the caller's authorized research workspace, derives version and parent contract from that durable record, and ignores asserted client versions/digests. A guessed parent in another workspace cannot establish lineage.

Display corrections and operational limit/concurrency changes can retain the same scientific contract. Existing trials and approvals continue to refer to their original immutable identities. Legacy configuration clients that omit `systemLinks` retain the campaign's current references rather than clearing them.

## Approved handoffs

| Target | Required exact context | Receiver binding |
| --- | --- | --- |
| `source` | Source repository ID, revision, tree OID, manifest digest | `RESEARCH_SOURCE` / `RESEARCH_SOURCE_TOKEN` |
| `runway` | Complete Source context plus Runway workspace, plan ID, and plan revision | `RESEARCH_RUNWAY` / `RESEARCH_RUNWAY_TOKEN` |
| `flightdeck` (legacy) | Original immutable intent semantics | `RESEARCH_DELIVERY` / `RESEARCH_DELIVERY_TOKEN` |

WorkspaceDO or RepositoryCampaignDO obtains context from its durable campaign and verified scientific contract. A caller cannot override it in a handoff request. Approval must match candidate, contract and evidence digests; repository approval also pins passed independent final validation. DeliveryDO persists the intent before external I/O and reconciles an uncertain outcome by its existing identity. A later actor cannot replace the repository intent while its acknowledgement is unknown, and the returned receipt must match its final-validation digest.

The new Runway action requests a preview. `mergeAuthorized` and `productionDeployAuthorized` remain false. The receiver must implement the research capability/intent/status protocol in [DELIVERY.md](DELIVERY.md), verify the exact approved identities, and apply its own authorization. A configured binding is distinct from a successful receiver capability check.

An old `flightdeck` intent is not renamed during normalization or pointed at the Runway binding. Existing Source intents without links may replay only through the private persisted-intent verification path. New public Source requests must meet the complete-pin rule.

## Observed provider interfaces and connection limits

The implementation work inspected actual provider contracts on December 10, 2026. These observations guide the integration; they do not establish that the Site has credentials to invoke them.

**KanBanger:** project reads are scoped by workspace. The list response nests each project under `.project`; detail returns the project and its progress information. Headline repository fields are available with project access. Full repository associations are a separate admin-only endpoint. KanBanger's association ID and provider external ID are not Source repository IDs. Resolve a match from provider identity/URL and retain a distinct Source ID. Direct API credentials and remote MCP OAuth credentials are different authentication lanes.

**Source:** use actual `source_*` tools, not historical `scm_*` fixture tools. A repository read/acquire plan resolves the immutable revision, Git tree OID and provider manifest; the raw commit object and exact files support the installed complete-export verifier. The observed runtime is bounded-live with explicit provenance, not production-qualified. Its direct Site runtime uses trusted hosting identity; Autoresearch must not manufacture another Site's identity header or treat a generic service token as user authorization.

**Runway:** the connected Site exposes build tools, not an observed deployment catalog. During discovery, its read tools required reconnection, so no live build/deployment result was asserted. The separate native delivery code exposes versioned plans and flight status/events under a workspace; its resource authorization and deployment execution need their own configured providers. A build result is not a completed deployment. Domain event replay is not automatically an MCP subscription.

Source's Git `treeOid` and native Runway's SHA-256 `treeDigest` have different meanings and formats. No adapter should pad, prefix, rename, or substitute the Source manifest digest for the native tree digest without a shared verified contract. Native Runway may also require an accepted specification and configuration/artifact pins; selecting a KanBanger project alone does not establish specification acceptance.

For hosted per-user catalogs, Sites requires the project-specific plugin eligibility result, permitted canonical plugin/connector declarations, and request-scoped connector access. That eligibility operation was unavailable in this session. The existing hosting manifest was preserved, and no alternate credential/identity forwarding mechanism was substituted. References remain useful, durable, and visibly unverified while catalog wiring is pending.

## Remaining rollout plan

| Stage | Concrete work | Acceptance evidence | Status |
| --- | --- | --- | --- |
| 1. Durable reference foundation | Typed setup, drafts, contract pinning, evidence provenance, fork lineage, MCP resource, Runway target, legacy compatibility | Focused checks plus actual SQLite/restart, authorization, measured execution, and live projection tests | Implemented |
| 2. Caller-authorized catalogs | Obtain Sites eligibility; declare permitted providers; use request-scoped connector grants; normalize actual KanBanger list/detail and Source list/acquire responses | Two authorized users see only their permitted records; revoked access, pagination/partial coverage, and reconnect errors tested | Blocked on supported connection availability |
| 3. Repository resolution | Complete Source export/snapshot import is implemented; association suggestions and delegated provider reads still require live catalogs | Imported file/tree/commit/manifest identities agree; provider authorization and association evidence remain separate | Snapshot integrity implemented; live association/catalog access pending |
| 4. Runway deployment observation | Connect the actual deployment surface; track deployment identity, phase, event cursor, timestamp and errors separately from scientific pins | Authorized status/replay after reconnect; build-only evidence cannot appear as deployed; stale data clearly labeled | Pending deployment surface and authentication |
| 5. Exact receiver bridge | Implement the research protocol at the receiver, native resource authorization, accepted specification mapping, artifact/source digest agreement, and exact-plan policy | Capability handshake; request with approved digests; verified receipt; lost acknowledgement reconciles without a second submit | Autoresearch side implemented; actual receiver unconfigured |
| 6. Production acceptance | Exercise a chosen real project/repository/plan and representative workload under the intended audience | Measured run → held-out review → preview receipt → independently observed deployment status, plus operational ownership | Pending stages 2–5 |

External observation records should include provider, resource identity, observed time, upstream event cursor, status, provenance, and stale/error state. They must not mutate the experiment's scientific pins. Per-user catalog results cannot be persisted into a broader shared workspace merely because one caller could read them. New writes require an explicit authorized action and durable deduplication.

## Verification and operating notes

`check:system-links` exercises normalization, complete pins, identifier boundaries, credential rejection, metadata-independent hashes, and safe links. Engine/scientific/runner/delivery tests cover identity drift, measured forks, receipt propagation, new handoff prerequisites, and historical replay. UI rendering checks cover partial drafts/URLs and unavailable catalogs.

`check:links-workerd` runs the actual Site proxy and backend with SQLite and no external traffic. It verifies context persistence, workspace isolation, live projections, MCP reads, contract preservation for labels, drift rejection, restart recovery, and parent lineage. The Workspace and DeliveryDO suites additionally test pinned approved Source/Runway intents and one submission after a lost acknowledgement.

Source-acquisition checks validate complete files and raw Git identities, and repository runtime checks exercise real module execution, held-out review and an exact blocked Runway intent. Input-size guards reject invalid material before capacity reservation. These checks do not establish live Site catalogs, a configured native Runway receiver or production deployment.

Earlier browser review encountered a managed preview URL that routed to another application. Use the current [CLOSEOUT.md](CLOSEOUT.md) and deployment record for the actual browser coverage of each release; rendering and actual-runtime checks alone do not establish desktop/mobile interaction. [OPERATIONS.md](OPERATIONS.md) contains release and recovery controls.
