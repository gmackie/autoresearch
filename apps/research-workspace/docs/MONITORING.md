# Workspace-wide realtime monitoring

Implemented source: src/LiveMonitor.jsx, src/monitor-model.js, and src/monitor.css.
Route: #monitor; the dashboard also has **Watch live**. This is a separate
workspace-wide view from a single experiment's #live/:id page or a repository's
#repositories/:id page.

## Authoritative update path

1. The existing authenticated WorkspaceDO WebSocket emits committed workspace
   projections and cursors. This is one socket per workspace view, not one
   socket per experiment. The existing workspace client verifies scope, merges
   monotonic campaign/trial projections, and resets to an authorized snapshot
   after reconnect/gaps.
2. The monitor observes that workspace cursor. It coalesces changes into a
   bounded authorized GET /api/repository/runs request, at most one in flight,
   with a nominal 1.5-second refresh spacing. A 15-second visible-page
   reconciliation and a visibility-change refresh catch missed signals.
   RepositoryCampaignDO already projects compact run summaries into WorkspaceDO
   and emits repository.projected there.
3. Repository run indexes include IDs, statuses, committed sequence and
   timestamps, and aggregate admitted/completed/active counts. They do not
   include full candidate code, raw case observations, sealed holdout cases,
   or per-run history. Those remain in the exact authorized run detail view.
4. Selecting a row shows the current summary, in-flight trial list and
   relevant workspace events. Open the individual run for its own WebSocket,
   full evidence, commands, stage details, and review/handoff controls.
5. Research statuses are distinct from transport health. A connected socket
   is not evidence that a trial is active; stale repository indexes show a
   clear warning and their last successful read time. Simulation is labeled.
   When the workspace is unavailable, its previous local demo fixtures are
   not represented as a live fleet.

## UX

- A visible live/reconnecting/unavailable indicator with workspace cursor and
  timestamped repository index freshness.
- Counts for actual experiments, running searches/validation, active trials and
  failed/blocked items across retrieval and repository runs.
- Status, source, primary goal, actual best recorded value, admitted count and
  optional iteration-cap progress for each retrieval campaign.
- Repository state, admitted/completed/active counts, stage strip and direct
  deep link to actual candidate evidence and controls.
- Filters for all/running/attention/finished, type and text; active runs sort
  first. A two-pane desktop/tablet inspector becomes one column on phone.
- A recent activity panel distinguishing committed campaign events from
  observed repository-index snapshots.
- One explicit refresh action. Normal progress never depends on the user
  pressing it.

The repository strip is a compact orientation based on reported status, not
proof that all earlier stages passed. The full stage receipt comes from the
repository detail endpoint. A progress percentage is the count **admitted
against an optional user iteration cap**, not experiment completeness or
percent of agent work finished. When no cap is supplied, no percentage is
invented. Infrastructure CPU/storage charges remain unpriced in the owned
module profile.

## Recovery/security checks

A repository list response is authoritative for membership of the index:
removed/unauthorized rows are dropped. A delayed response with an older run
sequence cannot overwrite a newer observed run. The index resets when workspace
identity or availability changes, aborts in-flight reads at cleanup and uses
request-scoped workspace selection. A shared connection must never be copied
into another tenant's visible state. Source URLs, service credentials and
sealed fixtures are absent from the monitor.

Run npm run check:monitor for pure projection, row-identity, freshness,
authorization-boundary rendering and compiled SSR tests. npm run check:all adds
existing workspace, WebSocket, Durable Object, cancellation, recovery and
repository integration suites. Deployment still requires a private Site
publication and an interactive host/browser check; committing the UI does not
publish the private Site automatically.

## Further improvements

The workspace index currently has no versioned cross-run historical event
query. It exposes compact projections and notifications, while individual run
histories are available via their existing cursor APIs. For a long-term,
queryable organization-wide timeline, add a paginated read model with event
retention, filters, audit purpose, and exact provenance. Do not claim every
repository snapshot is a domain event. User-configured alerting, notification
delivery, SLO thresholds, and background monitoring are separate extensions.
