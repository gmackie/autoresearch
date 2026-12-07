# Autoresearch eval control plane

A private Cloudflare application for repeatable eval campaigns and bounded improvement experiments. The TypeScript platform lives beside the existing Python nanochat/Autolab work on `kev-idea-ranking`; it does not replace the shared Autolab engine.

## Standalone prototype and connected runtime

The default root UI is now a standalone **Autoresearch** research workspace, separate from Atlas and ADLC/bob. It provides six navigable pages: **Overview, Campaigns, Eval suites, Compare, Runs & traces, and Connections**. Campaign and trace workspaces support two-pane desktop/tablet layouts and list/detail navigation on mobile.

The prototype uses clearly labeled sample data. Its four-step campaign wizard covers **Objective, Evaluation, Search & budget, and Review**; it creates a local draft. Sample playback, campaign controls, suite revisions, connection setup previews, and reset operate only on browser-local state. These interactions do not call a model, live evaluator, Braintrust export, or deployment endpoint. Connection forms save nonsecret preview fields and never request API credentials.

The existing connected runtime console is still available at **`/?mode=live#campaigns`**, linked from the prototype. It reads real campaign records from the authenticated API. Both modes retain the same production owner-only access policy and Worker JWT checks. The new default UI does not change deployment authority or expose a public preview.

See [UI behavior and the interaction review checklist](../docs/ui.md) for page details, local storage semantics, and verification limits. Browser visual verification is currently blocked; TypeScript, build, semantic, and server-rendering checks are part of the prototype validation pass, with outcomes recorded separately in the release record.

## What runs today

The complete Atlas **development fixture** path runs through HTTP or MCP → Effect service → SQLite Durable Object → durable outbox → Queue → Workflow → trusted fixture evaluator → immutable R2 evidence → incumbent selection and D1 projection. The connected React/Kumo runtime console displays actual records from the same API. A search win, independent confirmation, and release are separate states.

The five fixed policies solve 2, 3, 4, 5, and 8 of eight synthetic cases. This is a plumbing and regression pilot, not a measured improvement to the live Atlas agent. No model provider is called. Timing uses simulated tool-call units; zero recorded provider spend does not include unreconciled hosted Cloudflare charges.

Live campaign admission is closed until a trusted executor, model/proposer cost gateway, independent evaluator, sealed suite and Verify issuer are configured. Adapters are usable and tested separately; an available adapter is not a connected external service.

## Run locally

Use Node **24.22.3** (the pinned Cloudflare CLI requires Node 24.22 or newer in the 24.x line):

```sh
cd platform
npm ci
npm run check
npm run dev
```

Open `http://127.0.0.1:8787/` for the embedded standalone prototype. Open `http://127.0.0.1:8787/?mode=live#campaigns` to create an actual Atlas fixture campaign with up to five trials and start it. Worker state persists in `.cloudflare/local`; prototype state is stored separately in the browser. Development authentication is enabled only by the local runtime script, only for loopback hosts; production configuration never enables it.

`npm run check` runs strict TypeScript, domain/adapter/unit tests, UI semantic tests, production bundling, native Workerd coordinator tests and the full queue/Workflow/R2/MCP smoke test. `npm run types` regenerates Cloudflare binding types. The isolated fixture CLI is `npm run pilot`.

For frontend iteration, `npm run dev:web` serves the standalone sample prototype on port **5173** without requiring the backend. Start the local backend as well when using `http://127.0.0.1:5173/?mode=live#campaigns`; Vite proxies its API requests to port 8787. Rebuild with `npm run build` before using `npm run dev` to inspect the embedded production UI.

## Durable boundaries

| Component | Responsibility |
| --- | --- |
| `CampaignCoordinator` | Frozen campaign identity, revision checks, incumbent, trial/attempt identity, workflow generation, execution ownership, cancellation, transactional outbox |
| `BudgetCoordinator` | Shared account admission, integer micro-USD reservations, unknown spend, stop-before-reserve tombstones, reconciliation |
| `CampaignWorkflow` | One retry owner, bounded trial sequence, evidence-before-completion, safe resume without duplicate execution |
| Queue | At-least-once dispatch with stable Workflow IDs and a dead letter queue |
| R2 | Conditional create-only, SHA-256-verified contract, policy, trial and result artifacts |
| D1 | Repairable read projections and acknowledged integration exports, never the release authority |
| Effect 4 | Typed HTTP/MCP service operations and domain decoding |

Cancellation is terminal. Late evidence remains discoverable and can reconcile known costs; it cannot change the incumbent or rewrite the cancelled attempt. A stopped physical attempt cannot be admitted later by a delayed account reservation. A newer Workflow generation cannot dispatch work owned by its predecessor.

The fixture executor accepts bounded policy data and has no arbitrary code loader or network dependency. The remote compute adapter uses separately scoped execution/evaluation credentials, allowlisted HTTPS origins, stable dispatch keys and signed evaluator receipts. Merely adding an executor URL does not enable live campaigns.

## API and MCP

All routes, including static assets and `/health`, require a verified private identity in production.

| Method | Route | Meaning |
| --- | --- | --- |
| GET/POST | `/api/campaigns` | List or seal a fixture campaign; creation supports `Idempotency-Key` |
| GET | `/api/campaigns/:id` | Authoritative campaign snapshot |
| POST | `/api/campaigns/:id/start`, `/pause`, `/resume`, `/cancel` | Durable controls |
| POST | `/api/campaigns/:id/confirm` | Reject fixture evidence as ineligible for live confirmation |
| GET | `/api/datasets`, `/api/connections` | Versioned fixture inventory and truthful connection status |
| GET | `/api/evidence/:digest` | Integrity-checked development fixture artifact |
| POST | `/api/campaigns/:id/export/braintrust` | Explicit, idempotent experiment export when configured |
| POST | `/mcp` | Stateless Streamable HTTP MCP with JSON responses |

MCP exposes `campaigns_list`, `campaigns_get`, `campaigns_create` and `campaigns_control`. It uses the same Effect service as HTTP. This deployment's MCP transport currently requires Cloudflare Access; Nathan OAuth discovery/registration is not claimed. No MCP tool changes evaluators, labels, confirmation receipts or release eligibility.

## Private deployment

Configuration is in `cloudflare.config.ts`, using `cf` 1.0 RC; there is no handwritten Wrangler configuration. `npm run build` writes a validated Cloudflare Build Output bundle and a source/evaluator/dependency fingerprint in `dist/build-info.json`. Static assets are embedded in the Worker so the authentication check precedes every asset response. Raw preview and `workers.dev` routes must remain disabled.

Before routing traffic, create an Access self-hosted application for the chosen hostname, with an allow policy for the owner's exact email. Configure the matching issuer, application audience and owner. The Worker independently verifies the signed Access assertion, audience, expiry and owner. Unconfigured auth fails closed. JWKS infrastructure failure is distinct from an invalid user assertion.

Create the named R2 bucket, D1 projection database, dispatch queue and dead letter queue; apply `migrations/0001_projections.sql`. The config declares both SQLite Durable Objects and the campaign Workflow. The account provider budget defaults to zero.

With an authenticated `cf` session or CI token and the three private-access environment values set:

```sh
npm run build
npx cf deploy --prebuilt --mode production --dry-run
npx cf deploy --prebuilt --mode production
```

The initial workspace was deployed using the authenticated Cloudflare API connector because the local CLI had no credentials. The same code and declared bindings are used. Hostname routing and Access policy are separate infrastructure operations; do not attach an existing hostname or loosen an existing policy to deploy this app.

Release from a clean Git revision. The build records whether its checkout was dirty; dirty build provenance cannot be exported as a clean Braintrust source commit. Confirmation/deployment adapters bind the exact immutable artifact digest, and no signed release receipt is manufactured by this app.

## Existing tools and next live steps

Read [integration contracts](../docs/integrations.md), [domain invariants](../docs/domain.md), and [UI behavior](../docs/ui.md). The GEPA Python bridge is pinned by package hash and includes a real credential-free optimizer smoke. Promptfoo is pinned with a separate npm lock and exercised against its actual echo provider. Braintrust HTTP and signed Verify/Flightdeck handoff contracts have contract and negative tests; the delivery adapter retains its earlier `branchline.ts` source filename. Live accounts/issuers have not been contacted without credentials.

The remaining live rollout work is explicit: register a Nathan resource if replacing Access; provide Braintrust project credentials; connect a budgeted model gateway and isolated executor; expose live Atlas tasks; establish independent Verify suite/signing authority; and connect the Flightdeck artifact and clearance endpoint. Extend the same contracts to ADLC handoffs and shadow test selection after a live task family is available. An optimizer's internal best score never authorizes release.
