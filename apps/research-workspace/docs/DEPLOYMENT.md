# Deployment guide

The workspace supports local simulation and an authenticated Cloudflare runtime. The owner-private prototype uses a Site Worker proxy and separately deployed CampaignDO/TrialDO classes. Agents and trial measurements remain simulated.

## Reproduce the source

From the research workspace package root (apps/research-workspace in the GitHub repository), run npm ci, then npm run build, then npm run check. Node 24 is the recommended test runtime. The build works without a private Sites identity; registering a Site supplies its hosting manifest. Generated bundles, credentials, account identifiers, and private hosting metadata are not part of this export.

## Deploy the runtime

Copy backend/wrangler.example.jsonc to a local deployment configuration, choose your Worker name/account, and provision the CampaignDO and TrialDO bindings with the v1 SQLite migration. Set a random RESEARCH_SERVICE_TOKEN as a Worker secret. Set the matching secret and RESEARCH_BACKEND_ORIGIN on the authenticated UI proxy. Preserve the namespace identities for subsequent code releases. Do not run a fresh-namespace migration as a routine UI update.

The proxy in worker/index.js relies on the hosting platform's verified visitor header. A different host needs its own authenticated identity adapter before exposing APIs. It must strip caller-supplied identity headers and enforce tenant authorization. The backend service token is not a browser credential.

Read [BACKEND.md](BACKEND.md) for implemented routes and guarantees, [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md) for release gates, and [CLOSEOUT.md](CLOSEOUT.md) for observed checks and remaining limitations. Real runners, durable workspace discovery, and production multi-tenant authorization are planned rather than supplied by this prototype.
