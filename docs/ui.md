# Autoresearch dashboard

The dashboard is a React application backed by the same authenticated HTTP API as the control plane. It does not generate campaigns, metrics, connection states, or evidence rows in the browser. The Atlas example is an actual server-executed deterministic fixture campaign and is labeled as synthetic wherever results appear.

## Run and build

From `platform/`:

```sh
npm run build:web
npm run dev:web
```

Vite serves the development UI on port 5173 and proxies `/api` to the local Worker on port 8787. Start the Worker with the platform's documented local development command first. The production build is written to `platform/dist/web/` for the Worker's asset binding. Nothing in this UI publishes a site or changes access policy.

The frontend uses pinned `@cloudflare/kumo` 2.19.1 Button, Input, and Dialog components with the standalone stylesheet. It uses React 19.3.1 and Vite 8.4.1. App layout, status strips, tables, and SVG comparisons are local semantic components. It does not need Tailwind or a chart dependency. The root element is isolated so Kumo's portaled dialogs paint above sticky navigation. The standalone stylesheet includes Kumo's compiled utilities; it trades a larger CSS bundle for a simpler integration.

Primary references:

- [Kumo installation and standalone CSS](https://kumo-ui.com/installation/)
- [Kumo Button](https://kumo-ui.com/components/button/)
- [Kumo Input](https://kumo-ui.com/components/input/)
- [Kumo Dialog](https://kumo-ui.com/components/dialog/)

## Views and actions

| View            | Implemented behavior                                                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Campaigns       | Recent campaigns, name/suite search, active/results filters, snapshot download, a draft creation dialog, and real start/pause/resume/cancel operations.                                                            |
| Campaign detail | Independently scrolling list/detail panes on tablet and desktop, stage strip, comparison chart, budget ledger, evaluation contract, independent confirmation/release states, Braintrust export, and event history. |
| Candidates      | All recorded candidates, exact hypotheses and parameter changes, artifact/source/model provenance, sample denominators, critical violations, tool calls, per-slice and per-case baseline comparisons.              |
| Datasets        | API-returned dataset membership counts, split, digest, access description, and fixture/live provenance. No confirmation labels are synthesized or fetched by the UI.                                               |
| Evidence        | Results from the currently loaded campaigns, digest/trial/campaign search, provenance inspection, full recorded JSON, and downloads fetched from the evidence API.                                                 |
| Connections     | Distinct unconfigured, configured, verified, and error states. Configuration does not imply a successful live request. Service links are shown only for valid HTTPS URLs returned by the API.                      |

New campaigns use the available `atlas-fixture-v1` suite, a zero provider budget, and a bound of 1–5 trials. GEPA is unavailable in the creation selector unless its connection is reported configured or verified. The current server does not admit a model-backed GEPA campaign until its execution supervisor is configured; the UI does not silently substitute another strategy.

The dashboard reads domain contracts directly through TypeScript type-only imports. HTTP errors retain previously loaded values with an explicit sync error. There is no fabricated fallback dataset. Campaign lists and connection status refresh every 10 seconds; the selected campaign refreshes every 5 seconds. Polls pause while the document is hidden. Request sequencing prevents an older read from replacing a newer action response.

Navigation uses URL hashes so campaign links are reviewable and browser back navigation works without an extra routing dependency. On screens below 760 pixels, selecting a campaign opens its detail and a visible back link returns to the list. At 760 pixels and above, list and detail remain together. Tables can scroll within their own regions without forcing the entire page wider.

## HTTP contract

All calls remain on the same origin with `credentials: same-origin` and `cache: no-store`. The browser does not accept a remote API URL, store an API secret, or forward workspace credentials to a vendor.

| Method and path                             | UI use                                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/campaigns`                        | `{ campaigns: CampaignSnapshot[] }`; the initial server returns up to 100 full snapshots.                                |
| `POST /api/campaigns`                       | `{ name, suiteId: "atlas-fixture-v1", strategy, budgetUsd: 0, maxTrials }`, returning `{ id }`.                          |
| `GET /api/campaigns/:id`                    | Exact campaign snapshot.                                                                                                 |
| `POST /api/campaigns/:id/start`             | Start a draft campaign.                                                                                                  |
| `POST /api/campaigns/:id/pause`             | Pause new dispatch.                                                                                                      |
| `POST /api/campaigns/:id/resume`            | Resume a paused search.                                                                                                  |
| `POST /api/campaigns/:id/cancel`            | Stop further work while retaining evidence and accounting.                                                               |
| `POST /api/campaigns/:id/confirm`           | Request independent confirmation; available only for live evidence with an incumbent and a configured Verify connection. |
| `GET /api/datasets`                         | `{ datasets }` metadata inventory.                                                                                       |
| `GET /api/connections`                      | `{ connections }` service status inventory.                                                                              |
| `GET /api/evidence/:digest`                 | Retrieve the recorded artifact for download.                                                                             |
| `POST /api/campaigns/:id/export/braintrust` | Explicitly export completed search evidence and show API-acknowledged experiment receipts.                               |

Creation retries reuse an `Idempotency-Key` for the same payload until success. Repeated clicks are disabled while a mutation is in progress. Pause, resume, cancel, confirmation, and export are separate controls; no action is inferred from a chart result. Cancellation asks for an in-product confirmation because it stops the current campaign. Export is never automatic and no external request was made merely to render the dashboard.

Dataset DTO: `id`, `name`, `split`, `caseCount`, `digest`, `evidenceMode`, `access`, `description`.

Connection DTO: `id`, `name`, `status`, `description`, optional `reason`, `url`, and `lastCheckedAt`.

Errors use `{ error: { code, message } }`. Non-JSON responses, including sign-in HTML or a misrouted asset response, produce an actionable UI error rather than being interpreted as successful API data.

## Truthfulness and evidence boundaries

The six stage segments are Propose, Run, Compare, Confirm, Verify, and Release. Completing search only advances the first three. Fixture success never makes Verify or Flightdeck green. An eligibility display also checks that a receipt is unexpired and names the currently selected candidate, artifact, contract, dataset, and environment; this is a conservative display guard, not a substitute for server-side signature authentication.

The chart uses a 0–100% axis and recorded allocated-case denominators. It labels its output as observed rates and does not fabricate confidence intervals. Slice comparisons retain small sample counts. The candidate table keeps critical violations visible independently of the success rate. Incomplete and failed attempts remain inspectable in the evidence tab.

Fixture timing represents simulated tool-call units, not real network latency. The fixture provider spend is zero. Hosted Cloudflare compute charges are not yet reconciled into this ledger, and the budget panel says so. The UI does not claim a zero total operating cost.

Braintrust export controls are disabled with a visible explanation when the service is unconfigured. Successful UI feedback requires receipts from the export endpoint. Verify confirmation and Flightdeck release status come from their separate campaign fields; no integration is presented as successful because its adapter exists.

## Accessibility and verification

The UI includes native links and buttons, accessible input names, a skip link, keyboard-operable detail tabs, focus outlines, Kumo dialog focus management, reduced-motion support, text alongside color-coded status, a screen-reader summary for the SVG chart, and exact values in the candidate table. Mobile controls have enlarged touch targets. No accessibility certification is implied.

Meaningful display-boundary checks live under `platform/web/tests/`:

```sh
npx vitest run --config web/vitest.config.ts
```

They verify that a successful fixture cannot be displayed as confirmed or released, an expired or differently bound receipt is not shown as eligible, and fixture/invalidated evidence cannot use an eligible-looking receipt. The frontend production build and the platform TypeScript check also pass. Visual and end-to-end results are recorded with the platform's local verification artifacts; the existence of this document does not itself claim that live integrations were exercised.

## Current limits

The initial campaign inventory is capped at 100 snapshots. Counts describe loaded campaigns, and the evidence inventory covers that loaded set. Server-side cursor pagination and a lighter summary projection can be added without changing campaign authority.

The native view intentionally summarizes evidence without depending on Braintrust. Export receipts are displayed after the explicit export operation and persisted by the API; a dedicated export-history read endpoint and experiment deep links are not yet included in the UI. Current live Atlas, GEPA supervision, Verify issuance, and Flightdeck release availability remain visible in Connections. The interface does not provide secret entry or deployment controls.
