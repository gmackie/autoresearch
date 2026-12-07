import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Dialog } from "@cloudflare/kumo/components/dialog";
import type {
  CampaignSnapshot,
  EvaluatorResult,
  Candidate,
} from "../../src/domain/types";
import type { BraintrustExportReceipt } from "../../src/adapters/braintrust";
import {
  api,
  downloadJson,
  errorMessage,
  isAbort,
  safeExternalUrl,
} from "./api";
import {
  Badge,
  ComparisonChart,
  Digest,
  EmptyState,
  Icon,
  LoadingState,
  Money,
  ProgressStrip,
  Timestamp,
  type IconName,
} from "./components";
import {
  baselineFor,
  campaignStatus,
  eligibilityFor,
  formatRate,
  humanize,
  incumbentFor,
  phasesFor,
  pointsFor,
  parameterChanges,
  routeFromHash,
  statusTone,
  type CampaignAction,
  type Connection,
  type Dataset,
  type Page,
} from "./models";

const pages: {
  id: Page;
  label: string;
  icon: IconName;
  description: string;
}[] = [
  {
    id: "campaigns",
    label: "Campaigns",
    icon: "campaign",
    description:
      "Bounded experiments. Measurable progress. Evidence you can inspect.",
  },
  {
    id: "datasets",
    label: "Datasets",
    icon: "database",
    description: "Versioned cases and sealed evaluation contracts.",
  },
  {
    id: "evidence",
    label: "Evidence",
    icon: "evidence",
    description:
      "Trace each result to its candidate, evaluator, and exact inputs.",
  },
  {
    id: "connections",
    label: "Connections",
    icon: "connections",
    description:
      "Execution, observability, and release services for this workspace.",
  },
];

function ErrorNotice({
  message,
  onRetry,
  compact = false,
}: {
  message: string;
  onRetry?: () => void;
  compact?: boolean;
}) {
  return (
    <div
      className={`notice notice-error ${compact ? "notice-compact" : ""}`}
      role="alert"
    >
      <Icon name="warning" />
      <div>
        <strong>Couldn’t complete the request</strong>
        <p>{message}</p>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function App() {
  const [route, setRoute] = useState(routeFromHash);
  const [campaigns, setCampaigns] = useState<CampaignSnapshot[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [snapshot, setSnapshot] = useState<CampaignSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [errors, setErrors] = useState<{
    campaigns?: string;
    datasets?: string;
    connections?: string;
  }>({});
  const [detailError, setDetailError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [lastUpdated, setLastUpdated] = useState<string>();
  const [newCampaignOpen, setNewCampaignOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<CampaignAction | null>(
    null,
  );
  const [cancelOpen, setCancelOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [evidenceToInspect, setEvidenceToInspect] =
    useState<EvaluatorResult | null>(null);
  const workspaceRequest = useRef(0);
  const detailRequest = useRef(0);
  const selectedId = route.campaignId ?? campaigns[0]?.id;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  useEffect(() => {
    const listener = () => setRoute(routeFromHash());
    window.addEventListener("hashchange", listener);
    return () => window.removeEventListener("hashchange", listener);
  }, []);

  const refreshWorkspace = useCallback(async (signal?: AbortSignal) => {
    const request = ++workspaceRequest.current;
    setRefreshing(true);
    const results = await Promise.allSettled([
      api<{ campaigns: CampaignSnapshot[] }>("/campaigns", { signal }),
      api<{ datasets: Dataset[] }>("/datasets", { signal }),
      api<{ connections: Connection[] }>("/connections", { signal }),
    ]);
    if (signal?.aborted || request !== workspaceRequest.current) return;
    const nextErrors: typeof errors = {};
    const [campaignResult, datasetResult, connectionResult] = results;
    if (campaignResult.status === "fulfilled") {
      setCampaigns(campaignResult.value.campaigns);
      setLastUpdated(new Date().toISOString());
    } else if (!isAbort(campaignResult.reason))
      nextErrors.campaigns = errorMessage(campaignResult.reason);
    if (datasetResult.status === "fulfilled")
      setDatasets(datasetResult.value.datasets);
    else if (!isAbort(datasetResult.reason))
      nextErrors.datasets = errorMessage(datasetResult.reason);
    if (connectionResult.status === "fulfilled")
      setConnections(connectionResult.value.connections);
    else if (!isAbort(connectionResult.reason))
      nextErrors.connections = errorMessage(connectionResult.reason);
    setErrors(nextErrors);
    setLoading(false);
    setRefreshing(false);
  }, []);

  const refreshDetail = useCallback(
    async (id: string, signal?: AbortSignal, quiet = false) => {
      const request = ++detailRequest.current;
      if (!quiet) setDetailLoading(true);
      try {
        const result = await api<CampaignSnapshot>(
          `/campaigns/${encodeURIComponent(id)}`,
          { signal },
        );
        if (
          !signal?.aborted &&
          request === detailRequest.current &&
          selectedIdRef.current === id
        ) {
          setSnapshot(result);
          setDetailError(undefined);
        }
      } catch (error) {
        if (
          !isAbort(error) &&
          request === detailRequest.current &&
          selectedIdRef.current === id
        )
          setDetailError(errorMessage(error));
      } finally {
        if (!signal?.aborted && request === detailRequest.current)
          setDetailLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void refreshWorkspace(controller.signal);
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshWorkspace(controller.signal);
    }, 10_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [refreshWorkspace]);

  useEffect(() => {
    setSnapshot(null);
    setDetailError(undefined);
    setActionError(undefined);
    if (!selectedId) return;
    const controller = new AbortController();
    void refreshDetail(selectedId, controller.signal);
    const timer = window.setInterval(() => {
      if (!document.hidden)
        void refreshDetail(selectedId, controller.signal, true);
    }, 5_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [selectedId, refreshDetail]);

  const activePage = pages.find((page) => page.id === route.page)!;
  useEffect(() => {
    document.title = `Autoresearch · ${activePage.label}`;
  }, [activePage.label]);

  const refreshAll = () => {
    void refreshWorkspace();
    if (selectedId) void refreshDetail(selectedId, undefined, true);
  };

  const runAction = async (action: CampaignAction) => {
    if (!snapshot || pendingAction) return;
    const id = snapshot.id;
    setPendingAction(action);
    setActionError(undefined);
    try {
      const next = await api<CampaignSnapshot>(
        `/campaigns/${encodeURIComponent(id)}/${action}`,
        { method: "POST", body: {} },
      );
      ++detailRequest.current;
      if (selectedIdRef.current === id) setSnapshot(next);
      setCampaigns((current) =>
        current.map((campaign) => (campaign.id === id ? next : campaign)),
      );
      setAnnouncement(
        `${snapshot.name}: ${action === "confirm" ? "confirmation requested" : campaignStatus(next).toLowerCase()}.`,
      );
      setCancelOpen(false);
      void refreshWorkspace();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setPendingAction(null);
    }
  };

  const campaignCreated = async (id: string) => {
    setNewCampaignOpen(false);
    window.location.hash = `campaigns/${encodeURIComponent(id)}`;
    setAnnouncement("Campaign created. Start the campaign when you’re ready.");
    await refreshWorkspace();
  };

  const allEvidence = campaigns.flatMap((campaign) =>
    (snapshot?.id === campaign.id ? snapshot : campaign).evidence.map(
      (evidence) => ({ campaign, evidence }),
    ),
  );

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="topbar">
        <a
          className="brand"
          href="#campaigns"
          aria-label="Autoresearch campaigns"
        >
          <span className="brand-mark">
            <Icon name="flask" size={23} />
          </span>
          <span>
            Autoresearch<span className="brand-subtitle">AUTOLAB</span>
          </span>
        </a>
        <div className="workspace-name">
          <span className="workspace-divider" />
          <Icon name="branch" size={15} />
          <span>Agent development</span>
        </div>
        <div className="topbar-actions">
          <span
            className={`api-status ${errors.campaigns ? "api-status-error" : loading ? "api-status-loading" : ""}`}
            title={
              lastUpdated
                ? `Last successful sync: ${new Date(lastUpdated).toLocaleString()}`
                : "Waiting for the API"
            }
          >
            <span className="status-dot" />
            {errors.campaigns
              ? "Sync interrupted"
              : loading
                ? "Connecting"
                : "API reachable"}
          </span>
          <Button
            className="topbar-refresh"
            variant="ghost"
            size="sm"
            shape="square"
            aria-label="Refresh workspace"
            onClick={refreshAll}
            disabled={refreshing}
          >
            <Icon name="refresh" className={refreshing ? "is-spinning" : ""} />
          </Button>
        </div>
      </header>
      <aside className="sidebar">
        <div className="nav-section-label">Workspace</div>
        <nav aria-label="Workspace navigation">
          {pages.map((page) => (
            <a
              href={`#${page.id}`}
              key={page.id}
              className={`nav-item ${route.page === page.id ? "nav-active" : ""}`}
              aria-current={route.page === page.id ? "page" : undefined}
            >
              <Icon name={page.icon} />
              <span>{page.label}</span>
              {page.id === "campaigns" && campaigns.length > 0 && (
                <span className="nav-count">{campaigns.length}</span>
              )}
            </a>
          ))}
        </nav>
        <div className="sidebar-note">
          <span className="sidebar-note-icon">
            <Icon name="lock" size={15} />
          </span>
          <strong>Evidence before release</strong>
          <p>Search, confirmation, and release keep separate decisions.</p>
        </div>
        <div className="sidebar-footer">
          <span className="mini-logo">A</span>
          <span>Autolab control plane</span>
        </div>
      </aside>
      <main id="main-content" className={`main-content page-${route.page}`}>
        <div className="page-heading">
          <div>
            <div className="eyebrow">
              AGENT DEVELOPMENT / {activePage.label.toUpperCase()}
            </div>
            <h1>{activePage.label}</h1>
            <p>{activePage.description}</p>
          </div>
          {route.page === "campaigns" && (
            <Button
              variant="primary"
              className="new-campaign-button"
              onClick={() => setNewCampaignOpen(true)}
              disabled={loading || Boolean(errors.campaigns)}
            >
              <Icon name="plus" size={17} />
              New campaign
            </Button>
          )}
        </div>
        {errors.campaigns && (
          <ErrorNotice
            message={`${errors.campaigns}${lastUpdated ? " Previously loaded values remain visible." : ""}`}
            onRetry={refreshAll}
          />
        )}
        {loading ? (
          <LoadingState />
        ) : route.page === "campaigns" ? (
          <>
            <WorkspaceStats campaigns={campaigns} />
            <div
              className={`campaign-workspace ${route.campaignId ? "mobile-detail-open" : ""}`}
            >
              <CampaignList
                campaigns={campaigns}
                selectedId={selectedId}
                onCreate={() => setNewCampaignOpen(true)}
              />
              <section className="detail-pane" aria-label="Campaign details">
                <a href="#campaigns" className="mobile-back">
                  <Icon name="back" size={16} />
                  All campaigns
                </a>
                {detailError && (
                  <ErrorNotice
                    message={detailError}
                    onRetry={() => selectedId && void refreshDetail(selectedId)}
                    compact
                  />
                )}
                {detailLoading && !snapshot ? (
                  <LoadingState label="Loading campaign" />
                ) : snapshot ? (
                  <CampaignDetail
                    campaign={snapshot}
                    connections={connections}
                    pendingAction={pendingAction}
                    actionError={actionError}
                    onAction={(action) =>
                      action === "cancel"
                        ? setCancelOpen(true)
                        : void runAction(action)
                    }
                    onInspect={setEvidenceToInspect}
                  />
                ) : (
                  !detailError && (
                    <EmptyState
                      icon="flask"
                      title={
                        campaigns.length
                          ? "Select a campaign"
                          : "Make the first result reproducible"
                      }
                      description={
                        campaigns.length
                          ? "Inspect candidates, comparisons, and the evidence behind each decision."
                          : "Create an Atlas fixture campaign to exercise the complete search and evidence loop without provider spend."
                      }
                    >
                      {!campaigns.length && (
                        <Button
                          variant="secondary"
                          onClick={() => setNewCampaignOpen(true)}
                        >
                          <Icon name="plus" size={16} />
                          Create a campaign
                        </Button>
                      )}
                    </EmptyState>
                  )
                )}
              </section>
            </div>
          </>
        ) : route.page === "datasets" ? (
          <DatasetsPage
            datasets={datasets}
            error={errors.datasets}
            onRetry={refreshAll}
          />
        ) : route.page === "evidence" ? (
          <EvidencePage
            entries={allEvidence}
            onInspect={setEvidenceToInspect}
          />
        ) : (
          <ConnectionsPage
            connections={connections}
            error={errors.connections}
            onRetry={refreshAll}
          />
        )}
        <footer className="page-footer">
          <span>Autoresearch · bounded improvement</span>
          <span>
            {lastUpdated ? (
              <>
                Synced <Timestamp value={lastUpdated} />
              </>
            ) : (
              "Waiting for workspace data"
            )}
          </span>
        </footer>
      </main>
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
      <NewCampaignDialog
        open={newCampaignOpen}
        onOpenChange={setNewCampaignOpen}
        onCreated={campaignCreated}
        connections={connections}
      />
      <Dialog.Root open={cancelOpen} onOpenChange={setCancelOpen}>
        <Dialog className="app-dialog cancel-dialog">
          <Dialog.Title>Cancel this campaign?</Dialog.Title>
          <Dialog.Description>
            New trials will stop. Existing evidence and cost records remain
            available; any work already dispatched still needs reconciliation.
          </Dialog.Description>
          {actionError && <ErrorNotice message={actionError} compact />}
          <div className="dialog-actions">
            <Button
              variant="secondary"
              onClick={() => setCancelOpen(false)}
              disabled={pendingAction !== null}
            >
              Keep campaign
            </Button>
            <Button
              variant="destructive"
              loading={pendingAction === "cancel"}
              onClick={() => void runAction("cancel")}
            >
              Cancel campaign
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>
      <EvidenceDialog
        evidence={evidenceToInspect}
        onClose={() => setEvidenceToInspect(null)}
      />
    </div>
  );
}

function WorkspaceStats({ campaigns }: { campaigns: CampaignSnapshot[] }) {
  const running = campaigns.filter(
    (campaign) => campaign.status === "running",
  ).length;
  const waiting = campaigns.filter(
    (campaign) =>
      campaign.search.incumbentCandidateId &&
      campaign.confirmation.status !== "passed",
  ).length;
  const spent = campaigns.reduce(
    (total, campaign) => total + campaign.budget.spentMicrousd,
    0,
  );
  return (
    <div className="workspace-stats" aria-label="Workspace summary">
      <div>
        <span>Campaigns</span>
        <strong>
          {campaigns.length}
          <small>loaded</small>
        </strong>
      </div>
      <div>
        <span>
          <i className="small-dot blue" />
          Running
        </span>
        <strong>
          {running}
          <small>active searches</small>
        </strong>
      </div>
      <div>
        <span>
          <i className="small-dot amber" />
          Unconfirmed incumbents
        </span>
        <strong>
          {waiting}
          <small>search results only</small>
        </strong>
      </div>
      <div>
        <span>Recorded spend</span>
        <strong>
          <Money microusd={spent} />
          <small>recorded ledger only</small>
        </strong>
      </div>
    </div>
  );
}

function CampaignList({
  campaigns,
  selectedId,
  onCreate,
}: {
  campaigns: CampaignSnapshot[];
  selectedId?: string;
  onCreate: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "results">("all");
  const filtered = campaigns.filter(
    (campaign) =>
      (!query ||
        `${campaign.name} ${campaign.id} ${campaign.contract.suite.id}`
          .toLowerCase()
          .includes(query.toLowerCase())) &&
      (filter === "all" ||
        (filter === "active"
          ? ["running", "paused", "draft"].includes(campaign.status)
          : campaign.search.evaluations > 0)),
  );
  return (
    <section className="campaign-list-pane" aria-label="Campaign list">
      <div className="list-toolbar">
        <div className="list-heading">
          <h2>Recent campaigns</h2>
          <span>{campaigns.length}</span>
        </div>
        <div className="search-input">
          <Icon name="search" size={16} />
          <Input
            aria-label="Search campaigns"
            size="sm"
            placeholder="Find a campaign…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div
          className="list-filters"
          role="group"
          aria-label="Filter campaigns"
        >
          {(["all", "active", "results"] as const).map((value) => (
            <button
              key={value}
              className={filter === value ? "filter-active" : ""}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {humanize(value)}
            </button>
          ))}
        </div>
      </div>
      <div className="campaign-list">
        {filtered.map((campaign) => (
          <a
            key={campaign.id}
            href={`#campaigns/${encodeURIComponent(campaign.id)}`}
            className={`campaign-row ${selectedId === campaign.id ? "campaign-row-selected" : ""}`}
            aria-current={selectedId === campaign.id ? "true" : undefined}
          >
            <div className="campaign-row-top">
              <span
                className={`row-target-icon ${campaign.status === "running" ? "row-target-active" : ""}`}
              >
                <Icon name="flask" size={17} />
              </span>
              <span className="campaign-name">{campaign.name}</span>
              <Icon name="arrow" size={13} />
            </div>
            <div className="campaign-row-meta">
              <span>{campaign.contract.suite.id}</span>
              <Badge tone={statusTone(campaign.status)} dot>
                {campaignStatus(campaign)}
              </Badge>
            </div>
            <ProgressStrip phases={phasesFor(campaign)} compact />
            <div className="campaign-row-bottom">
              <span>
                {campaign.search.evaluations}/{campaign.search.maxTrials} evals
                <span className="meta-dot">·</span>
                {campaign.evidenceMode === "fixture" ? "Fixture" : "Live"}
              </span>
              <Timestamp value={campaign.updatedAt} />
            </div>
          </a>
        ))}
        {!filtered.length && (
          <EmptyState
            compact
            title={
              campaigns.length ? "No matching campaigns" : "No campaigns yet"
            }
            description={
              campaigns.length
                ? "Try a different name or filter."
                : "Start with a bounded Atlas fixture run."
            }
          >
            {!campaigns.length && (
              <Button size="sm" variant="secondary" onClick={onCreate}>
                Create campaign
              </Button>
            )}
          </EmptyState>
        )}
      </div>
    </section>
  );
}

function CampaignDetail({
  campaign,
  connections,
  pendingAction,
  actionError,
  onAction,
  onInspect,
}: {
  campaign: CampaignSnapshot;
  connections: Connection[];
  pendingAction: CampaignAction | null;
  actionError?: string;
  onAction: (action: CampaignAction) => void;
  onInspect: (evidence: EvaluatorResult) => void;
}) {
  const [tab, setTab] = useState<"overview" | "candidates" | "evidence">(
    "overview",
  );
  useEffect(() => setTab("overview"), [campaign.id]);
  const incumbent = incumbentFor(campaign);
  const baseline = baselineFor(campaign);
  const points = pointsFor(campaign);
  const eligibility = eligibilityFor(campaign);
  const delta =
    incumbent?.metrics && baseline?.metrics
      ? (incumbent.metrics.successRate - baseline.metrics.successRate) * 100
      : undefined;
  const canConfirm =
    campaign.evidenceMode === "live" &&
    Boolean(incumbent) &&
    connections.some(
      (connection) =>
        connection.id === "verify" &&
        ["configured", "verified"].includes(connection.status),
    ) &&
    campaign.confirmation.status === "not_requested";
  const action: CampaignAction | undefined =
    campaign.status === "draft"
      ? "start"
      : campaign.status === "running"
        ? "pause"
        : String(campaign.status) === "paused"
          ? "resume"
          : undefined;
  return (
    <>
      <header className="detail-header">
        <div className="detail-breadcrumb">
          <span>Atlas</span>
          <span>/</span>
          <code>{campaign.id}</code>
        </div>
        <div className="detail-title-row">
          <h2>{campaign.name}</h2>
          <Badge tone={statusTone(campaign.status)} dot>
            {campaignStatus(campaign)}
          </Badge>
        </div>
        <div className="detail-metadata">
          <span>
            <Icon name="branch" size={14} />
            {campaign.search.strategy === "bounded-policy"
              ? "Bounded policy"
              : "GEPA"}
          </span>
          <span>
            <Icon name="clock" size={14} />
            Updated <Timestamp value={campaign.updatedAt} />
          </span>
          <Badge tone={campaign.evidenceMode === "fixture" ? "amber" : "blue"}>
            {campaign.evidenceMode === "fixture"
              ? "Synthetic fixture"
              : "Live evidence"}
          </Badge>
        </div>
        <div className="detail-actions">
          {action && (
            <Button
              variant="primary"
              size="sm"
              disabled={pendingAction !== null}
              loading={pendingAction === action}
              onClick={() => onAction(action)}
            >
              <Icon name={action === "pause" ? "pause" : "play"} size={14} />
              {action === "start"
                ? "Start campaign"
                : action === "pause"
                  ? "Pause"
                  : "Resume"}
            </Button>
          )}
          {!["completed", "cancelled", "failed"].includes(campaign.status) && (
            <Button
              variant="secondary"
              size="sm"
              disabled={pendingAction !== null}
              onClick={() => onAction("cancel")}
            >
              Cancel
            </Button>
          )}
          <Button
            className="manifest-button"
            variant="ghost"
            size="sm"
            onClick={() =>
              downloadJson(`${campaign.id}-snapshot.json`, campaign)
            }
          >
            <Icon name="download" size={14} />
            Snapshot
          </Button>
        </div>
      </header>
      <div className="detail-progress">
        <ProgressStrip phases={phasesFor(campaign)} />
      </div>
      <div
        className="detail-tabs"
        role="tablist"
        aria-label="Campaign detail sections"
      >
        {(["overview", "candidates", "evidence"] as const).map((value) => (
          <button
            key={value}
            id={`detail-tab-${value}`}
            role="tab"
            aria-selected={tab === value}
            aria-controls="detail-tab-panel"
            tabIndex={tab === value ? 0 : -1}
            onClick={() => setTab(value)}
            onKeyDown={(event) => {
              if (
                ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              ) {
                event.preventDefault();
                const options = ["overview", "candidates", "evidence"] as const;
                const index = options.indexOf(tab);
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? 2
                      : (index + (event.key === "ArrowRight" ? 1 : 2)) % 3;
                setTab(options[next]!);
                document.getElementById(`detail-tab-${options[next]}`)?.focus();
              }
            }}
          >
            {humanize(value)}
            {value !== "overview" && (
              <span>
                {value === "candidates"
                  ? campaign.candidates.length
                  : campaign.evidence.length}
              </span>
            )}
          </button>
        ))}
      </div>
      <div
        className="detail-content"
        id="detail-tab-panel"
        role="tabpanel"
        aria-labelledby={`detail-tab-${tab}`}
        tabIndex={0}
      >
        {actionError && <ErrorNotice message={actionError} compact />}
        {campaign.evidenceMode === "fixture" && (
          <div className="fixture-note">
            <Icon name="flask" size={16} />
            <p>
              <strong>Fixture execution.</strong> These results exercise the
              evaluator and search loop. They do not measure live Atlas or model
              quality. Duration values simulate tool-call units, not measured
              network latency.
            </p>
          </div>
        )}
        {tab === "overview" ? (
          <>
            <section className="detail-section">
              <div className="section-heading">
                <h3>Search performance</h3>
                <span className="section-meta">
                  {campaign.search.evaluations} completed evaluations
                </span>
              </div>
              {points.length ? (
                <>
                  <div className="result-stats">
                    <div>
                      <span>Baseline success</span>
                      <strong>
                        {formatRate(baseline?.metrics?.successRate)}
                      </strong>
                      <small>
                        {baseline?.metrics
                          ? `${baseline.metrics.successes} / ${baseline.metrics.allocated} cases`
                          : "No baseline result"}
                      </small>
                    </div>
                    <div>
                      <span>Search incumbent</span>
                      <strong>
                        {formatRate(incumbent?.metrics?.successRate)}
                      </strong>
                      <small>
                        {incumbent ? incumbent.id : "No feasible incumbent"}
                      </small>
                    </div>
                    <div>
                      <span>Observed difference</span>
                      <strong
                        className={
                          delta !== undefined && delta > 0
                            ? "positive-number"
                            : ""
                        }
                      >
                        {delta === undefined
                          ? "—"
                          : `${delta > 0 ? "+" : ""}${delta.toFixed(1)}`}
                        <em>{delta === undefined ? "" : " pp"}</em>
                      </strong>
                      <small>Same sealed contract</small>
                    </div>
                  </div>
                  <ComparisonChart points={points} />
                  <p className="chart-disclaimer">
                    Observed rates on {campaign.contract.suite.split} cases. No
                    confidence interval or independent confirmation has been
                    established by this chart.
                  </p>
                  {campaign.search.reason && (
                    <div className="search-reason">
                      <Icon name="branch" size={15} />
                      <p>{campaign.search.reason}</p>
                    </div>
                  )}
                </>
              ) : (
                <EmptyState
                  compact
                  icon="campaign"
                  title={
                    campaign.status === "running"
                      ? "Trials are in progress"
                      : "Ready for a baseline"
                  }
                  description={
                    campaign.status === "running"
                      ? "Results will appear as the evaluator records them. This view refreshes automatically."
                      : "Start the campaign to evaluate the baseline and bounded candidate changes."
                  }
                />
              )}
            </section>
            <div className="detail-grid">
              <BudgetPanel campaign={campaign} />
              <section className="detail-section contract-panel">
                <div className="section-heading">
                  <h3>Evaluation contract</h3>
                  <Icon name="lock" size={15} />
                </div>
                <dl className="key-values">
                  <div>
                    <dt>Contract</dt>
                    <dd>
                      <Digest value={campaign.contract.digest} />
                    </dd>
                  </div>
                  <div>
                    <dt>Suite</dt>
                    <dd>{campaign.contract.suite.id}</dd>
                  </div>
                  <div>
                    <dt>Cases</dt>
                    <dd>
                      {campaign.contract.suite.caseIds.length} ·{" "}
                      {humanize(campaign.contract.suite.split)}
                    </dd>
                  </div>
                  <div>
                    <dt>Success floor</dt>
                    <dd>
                      {formatRate(campaign.contract.objective.minSuccessRate)}
                    </dd>
                  </div>
                  <div>
                    <dt>Minimum effect</dt>
                    <dd>
                      {(
                        campaign.contract.objective.minImprovement * 100
                      ).toFixed(1)}{" "}
                      pp
                    </dd>
                  </div>
                  <div>
                    <dt>Critical violations</dt>
                    <dd>
                      {campaign.contract.objective.maxCriticalViolations}{" "}
                      allowed
                    </dd>
                  </div>
                  <div>
                    <dt>Evaluator</dt>
                    <dd>
                      {campaign.contract.evaluator.id}{" "}
                      <code>{campaign.contract.evaluator.version}</code>
                    </dd>
                  </div>
                </dl>
              </section>
            </div>
            <section className="detail-section release-panel">
              <div className="section-heading">
                <h3>Confirmation & release</h3>
                <Icon name="lock" size={15} />
              </div>
              <div className="release-stages">
                <div>
                  <span>Confirmation</span>
                  <Badge tone={statusTone(campaign.confirmation.status)}>
                    {humanize(campaign.confirmation.status)}
                  </Badge>
                </div>
                <div>
                  <span>Verify eligibility</span>
                  <Badge tone={eligibility.tone}>{eligibility.label}</Badge>
                </div>
                <div>
                  <span>Flightdeck release</span>
                  <Badge tone={statusTone(campaign.release.status)}>
                    {humanize(campaign.release.status)}
                  </Badge>
                </div>
              </div>
              <p>
                {campaign.confirmation.reason ||
                  (campaign.evidenceMode === "fixture"
                    ? "Fixture evidence is not eligible for production confirmation."
                    : "Independent confirmation must bind the exact candidate, artifact, and evaluation contract.")}
              </p>
              {campaign.release.reason && <p>{campaign.release.reason}</p>}
              {campaign.confirmation.receipt && (
                <div className="receipt-line">
                  <span>
                    Receipt{" "}
                    <code>{campaign.confirmation.receipt.receiptId}</code>
                  </span>
                  <span>
                    Artifact{" "}
                    <Digest
                      value={
                        campaign.confirmation.receipt.subject.artifactDigest
                      }
                    />
                  </span>
                </div>
              )}
              {campaign.evidenceMode === "live" && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!canConfirm || pendingAction !== null}
                  loading={pendingAction === "confirm"}
                  title={
                    !canConfirm
                      ? "Requires a search incumbent, live evidence, and a configured Verify connection."
                      : undefined
                  }
                  onClick={() => onAction("confirm")}
                >
                  Request confirmation
                </Button>
              )}
            </section>
            <BraintrustExportPanel
              campaign={campaign}
              connection={connections.find(
                (connection) => connection.id === "braintrust",
              )}
            />
            <ActivityFeed campaign={campaign} />
          </>
        ) : tab === "candidates" ? (
          <CandidatePanel campaign={campaign} />
        ) : (
          <CampaignEvidence campaign={campaign} onInspect={onInspect} />
        )}
      </div>
    </>
  );
}

function BudgetPanel({ campaign }: { campaign: CampaignSnapshot }) {
  const budget = campaign.budget;
  const portions = [
    { label: "Spent", value: budget.spentMicrousd, className: "spent" },
    {
      label: "Reserved",
      value: budget.reservedMicrousd,
      className: "reserved",
    },
    {
      label: "Uncertain",
      value: budget.uncertainMicrousd,
      className: "uncertain",
    },
  ];
  return (
    <section className="detail-section budget-panel">
      <div className="section-heading">
        <h3>Budget ledger</h3>
        {budget.overdrawn && <Badge tone="red">Overdrawn</Badge>}
      </div>
      <div className="budget-total">
        <strong>
          <Money microusd={budget.spentMicrousd} precise />
        </strong>
        <span>
          of <Money microusd={budget.limitMicrousd} /> limit
        </span>
      </div>
      <div
        className="budget-meter"
        role="img"
        aria-label={`Spent ${budget.spentMicrousd / 1e6} dollars, reserved ${budget.reservedMicrousd / 1e6}, uncertain ${budget.uncertainMicrousd / 1e6}, available ${budget.availableMicrousd / 1e6}`}
      >
        {budget.limitMicrousd > 0 &&
          portions.map((portion) => (
            <span
              key={portion.label}
              className={portion.className}
              style={{
                width: `${Math.min(100, (portion.value / budget.limitMicrousd) * 100)}%`,
              }}
            />
          ))}
      </div>
      <dl className="key-values">
        {portions.slice(1).map((portion) => (
          <div key={portion.label}>
            <dt>
              <i className={`ledger-dot ${portion.className}`} />
              {portion.label}
            </dt>
            <dd>
              <Money microusd={portion.value} precise />
            </dd>
          </div>
        ))}
        <div>
          <dt>
            <i className="ledger-dot available" />
            Available
          </dt>
          <dd>
            <Money microusd={budget.availableMicrousd} precise />
          </dd>
        </div>
        <div>
          <dt>Confirmation holdback</dt>
          <dd>
            <Money microusd={budget.confirmationHoldbackMicrousd} precise />
          </dd>
        </div>
      </dl>
      {campaign.evidenceMode === "fixture" && (
        <p className="muted small">
          No paid provider calls in this profile. Hosted compute costs are not
          reconciled in this ledger.
        </p>
      )}
      {budget.uncertainMicrousd > 0 && (
        <p className="muted small">
          Uncertain spend stays unavailable until reconciled.
        </p>
      )}
    </section>
  );
}

function ActivityFeed({ campaign }: { campaign: CampaignSnapshot }) {
  const events = [...campaign.events].reverse().slice(0, 12);
  return (
    <section className="detail-section activity-panel">
      <div className="section-heading">
        <h3>Recent activity</h3>
        <span className="section-meta">{campaign.events.length} events</span>
      </div>
      {events.length ? (
        <ol className="activity-list">
          {events.map((event) => (
            <li key={event.id}>
              <span className="activity-node" />
              <div>
                <p>{event.message}</p>
                <span>
                  <code>{event.type}</code>
                  {event.candidateId && <> · {event.candidateId}</>}
                </span>
              </div>
              <Timestamp value={event.at} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted small">No events have been recorded.</p>
      )}
    </section>
  );
}

function BraintrustExportPanel({
  campaign,
  connection,
}: {
  campaign: CampaignSnapshot;
  connection?: Connection;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [receipts, setReceipts] = useState<BraintrustExportReceipt[]>([]);
  useEffect(() => {
    setReceipts([]);
    setError(undefined);
  }, [campaign.id]);
  const configured =
    connection && ["configured", "verified"].includes(connection.status);
  const canExport =
    configured &&
    campaign.status === "completed" &&
    campaign.evidence.length > 0;
  const disabledReason = !configured
    ? "Configure the Braintrust project and API secret in this workspace to enable export."
    : campaign.status !== "completed"
      ? "Complete the campaign search before exporting."
      : !campaign.evidence.length
        ? "No evaluation evidence is available to export."
        : undefined;
  const exportEvidence = async () => {
    if (!canExport || pending) return;
    setPending(true);
    setError(undefined);
    try {
      const result = await api<{ receipts: BraintrustExportReceipt[] }>(
        `/campaigns/${encodeURIComponent(campaign.id)}/export/braintrust`,
        { method: "POST", body: {} },
      );
      setReceipts(result.receipts);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="detail-section export-panel">
      <div className="section-heading">
        <h3>Braintrust comparison</h3>
        <Badge tone={statusTone(connection?.status ?? "unconfigured")}>
          {humanize(connection?.status ?? "unconfigured")}
        </Badge>
      </div>
      <p>
        Export permitted search metrics to Braintrust for comparison. Fixture
        provenance stays attached; export does not grant release eligibility.
      </p>
      {disabledReason && <p className="export-reason">{disabledReason}</p>}
      <div className="export-actions">
        <Button
          variant="secondary"
          size="sm"
          disabled={!canExport || pending}
          loading={pending}
          onClick={() => void exportEvidence()}
          title={disabledReason}
        >
          <Icon name="external" size={14} />
          Export search evidence
        </Button>
        {receipts.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              downloadJson(`${campaign.id}-braintrust-receipts.json`, {
                receipts,
              })
            }
          >
            <Icon name="download" size={14} />
            Export receipts
          </Button>
        )}
      </div>
      {error && <ErrorNotice message={error} compact />}
      {receipts.length > 0 && (
        <div className="export-receipts" role="status">
          <strong>
            <Icon name="check" size={13} />
            {receipts.length} experiment export
            {receipts.length === 1 ? "" : "s"} acknowledged
          </strong>
          <ul>
            {receipts.map((receipt) => (
              <li key={receipt.exportDigest}>
                <code title={receipt.experimentName}>
                  {receipt.experimentId}
                </code>
                <Digest value={receipt.exportDigest} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function CandidatePanel({ campaign }: { campaign: CampaignSnapshot }) {
  const [selected, setSelected] = useState<string>();
  const candidate =
    campaign.candidates.find((value) => value.id === selected) ??
    incumbentFor(campaign) ??
    campaign.candidates[0];
  const baseline = baselineFor(campaign);
  const parent = campaign.candidates.find(
    (value) => value.digest === candidate?.parentDigest,
  );
  const changes =
    parent && candidate
      ? parameterChanges(parent.parameters, candidate.parameters)
      : [];
  const candidateEvidence =
    candidate &&
    campaign.evidence.find(
      (evidence) => evidence.candidateDigest === candidate.digest,
    );
  const baselineEvidence =
    baseline &&
    campaign.evidence.find(
      (evidence) => evidence.candidateDigest === baseline.digest,
    );
  if (!campaign.candidates.length)
    return (
      <EmptyState
        compact
        icon="branch"
        title="No candidates yet"
        description="Starting the campaign seals the baseline before evaluating permitted changes."
      />
    );
  return (
    <>
      <section className="detail-section">
        <div className="section-heading">
          <h3>Candidate history</h3>
          <span className="section-meta">
            {campaign.candidates.length} candidates
          </span>
        </div>
        <div className="table-scroll">
          <table className="data-table candidate-table">
            <caption className="sr-only">
              Candidate metrics on the campaign evaluation suite
            </caption>
            <thead>
              <tr>
                <th>Candidate</th>
                <th>Status</th>
                <th className="numeric">Success</th>
                <th className="numeric">Cases</th>
                <th className="numeric">Critical</th>
                <th className="numeric">Tool calls</th>
              </tr>
            </thead>
            <tbody>
              {campaign.candidates.map((value, index) => (
                <tr
                  key={value.id}
                  className={
                    candidate?.id === value.id ? "table-row-selected" : ""
                  }
                >
                  <th scope="row">
                    <button
                      className="table-select"
                      onClick={() => setSelected(value.id)}
                      aria-pressed={candidate?.id === value.id}
                    >
                      <span>
                        {value.id === baseline?.id
                          ? "Baseline"
                          : `Candidate ${index}`}
                      </span>
                      <code>{value.id}</code>
                    </button>
                  </th>
                  <td>
                    <Badge tone={statusTone(value.status)}>
                      {value.id === campaign.search.incumbentCandidateId
                        ? "Incumbent"
                        : humanize(value.status)}
                    </Badge>
                  </td>
                  <td className="numeric">
                    {formatRate(value.metrics?.successRate)}
                  </td>
                  <td className="numeric">
                    {value.metrics
                      ? `${value.metrics.completed}/${value.metrics.allocated}`
                      : "—"}
                  </td>
                  <td
                    className={`numeric ${value.metrics?.criticalViolations ? "error-number" : ""}`}
                  >
                    {value.metrics?.criticalViolations ?? "—"}
                  </td>
                  <td className="numeric">{value.metrics?.toolCalls ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {candidate && (
        <>
          <section className="detail-section">
            <div className="section-heading">
              <h3>Candidate details</h3>
              <Digest value={candidate.digest} />
            </div>
            <p className="hypothesis">{candidate.hypothesis}</p>
            <dl className="key-values candidate-provenance">
              <div>
                <dt>Parent</dt>
                <dd>
                  {candidate.parentDigest ? (
                    <Digest value={candidate.parentDigest} />
                  ) : (
                    "Baseline — no parent"
                  )}
                </dd>
              </div>
              <div>
                <dt>Artifact</dt>
                <dd>
                  <Digest value={candidate.artifactDigest} />
                </dd>
              </div>
              <div>
                <dt>Source revision</dt>
                <dd>
                  <code>{candidate.sourceRevision}</code>
                </dd>
              </div>
              <div>
                <dt>Model</dt>
                <dd>
                  {candidate.model.provider} / {candidate.model.name}{" "}
                  <Badge>{candidate.model.revisionKind}</Badge>
                </dd>
              </div>
              <div>
                <dt>Mutable paths</dt>
                <dd>
                  {candidate.mutationPaths.length
                    ? candidate.mutationPaths.map((path) => (
                        <code key={path}>{path}</code>
                      ))
                    : "No changes"}
                </dd>
              </div>
            </dl>
            {parent && (
              <div className="mutation-diff">
                <h4>Changes from parent</h4>
                {changes.length ? (
                  <div className="table-scroll">
                    <table className="data-table">
                      <caption className="sr-only">
                        Changed parameters relative to the candidate’s recorded
                        parent
                      </caption>
                      <thead>
                        <tr>
                          <th>Parameter</th>
                          <th>Before</th>
                          <th>After</th>
                        </tr>
                      </thead>
                      <tbody>
                        {changes.map((change) => (
                          <tr key={change.path}>
                            <th scope="row">
                              <code>{change.path}</code>
                            </th>
                            <td>
                              <code>
                                {change.before === undefined
                                  ? "(absent)"
                                  : JSON.stringify(change.before)}
                              </code>
                            </td>
                            <td>
                              <code>
                                {change.after === undefined
                                  ? "(absent)"
                                  : JSON.stringify(change.after)}
                              </code>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="muted small">
                    No parameter changes from the recorded parent.
                  </p>
                )}
              </div>
            )}
            <details className="parameters-disclosure">
              <summary>Full candidate parameters</summary>
              <pre>{JSON.stringify(candidate.parameters, null, 2)}</pre>
            </details>
          </section>
          {candidate.metrics && (
            <SliceComparison candidate={candidate} baseline={baseline} />
          )}
          {candidateEvidence && (
            <section className="detail-section">
              <div className="section-heading">
                <h3>Per-case outcomes</h3>
                <span className="section-meta">
                  {candidateEvidence.rows.length} recorded rows
                </span>
              </div>
              <div className="table-scroll">
                <table className="data-table cases-table">
                  <caption className="sr-only">
                    Case outcomes for the selected candidate compared with the
                    baseline
                  </caption>
                  <thead>
                    <tr>
                      <th>Case / slice</th>
                      <th>Baseline</th>
                      <th>Selected</th>
                      <th className="numeric">Calls</th>
                      <th>Feedback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {candidateEvidence.rows.map((row) => (
                      <tr key={row.caseId}>
                        <th scope="row">
                          <code>{row.caseId}</code>
                          <small>{row.slice}</small>
                        </th>
                        <td>
                          <Outcome
                            value={
                              baselineEvidence?.rows.find(
                                (value) => value.caseId === row.caseId,
                              )?.outcome
                            }
                          />
                        </td>
                        <td>
                          <Outcome value={row.outcome} />
                        </td>
                        <td className="numeric">{row.toolCalls}</td>
                        <td className="case-feedback">
                          {row.feedback}
                          {row.criticalViolations.length > 0 && (
                            <strong className="error-number">
                              {" "}
                              {row.criticalViolations.join(", ")}
                            </strong>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

function Outcome({ value }: { value?: string }) {
  return value ? (
    <span className={`outcome outcome-${value}`}>
      {value === "success" && <Icon name="check" size={12} />}
      {humanize(value)}
    </span>
  ) : (
    <span className="muted">Not recorded</span>
  );
}

function SliceComparison({
  candidate,
  baseline,
}: {
  candidate: Candidate;
  baseline?: Candidate;
}) {
  const slices = Object.entries(candidate.metrics!.slices);
  return (
    <section className="detail-section">
      <div className="section-heading">
        <h3>Results by slice</h3>
        <span className="section-meta">Observed success rate</span>
      </div>
      <div className="slice-comparison">
        {slices.map(([name, value]) => {
          const base = baseline?.metrics?.slices[name];
          const rate = value.allocated ? value.successes / value.allocated : 0;
          const baseRate = base?.allocated
            ? base.successes / base.allocated
            : undefined;
          return (
            <div className="slice-row" key={name}>
              <div className="slice-name">
                <strong>{humanize(name)}</strong>
                <span>
                  {value.successes}/{value.allocated} cases
                </span>
              </div>
              <div
                className="slice-bars"
                role="img"
                aria-label={`${name}: selected ${formatRate(rate)}, baseline ${formatRate(baseRate)}`}
              >
                <div>
                  {baseRate !== undefined && (
                    <i
                      className="slice-baseline"
                      style={{ width: `${baseRate * 100}%` }}
                    />
                  )}
                </div>
                <div>
                  <i
                    className="slice-selected"
                    style={{ width: `${rate * 100}%` }}
                  />
                </div>
              </div>
              <strong className="slice-value">{formatRate(rate)}</strong>
            </div>
          );
        })}
      </div>
      <p className="muted small">
        Gray: baseline · orange: selected candidate. Small slices are
        diagnostic; they do not establish statistical significance.
      </p>
    </section>
  );
}

function CampaignEvidence({
  campaign,
  onInspect,
}: {
  campaign: CampaignSnapshot;
  onInspect: (evidence: EvaluatorResult) => void;
}) {
  const incomplete = campaign.attempts.filter(
    (attempt) => !attempt.terminal?.evidenceDigest,
  );
  return (
    <>
      {incomplete.length > 0 && (
        <div className="notice notice-neutral">
          <Icon name="clock" />
          <p>
            {incomplete.length} attempt
            {incomplete.length === 1 ? " has" : "s have"} no evidence digest
            recorded yet. Missing evidence is not a passing result.
          </p>
        </div>
      )}
      <EvidenceTable
        entries={campaign.evidence.map((evidence) => ({ campaign, evidence }))}
        onInspect={onInspect}
      />
      {campaign.attempts.length > 0 && (
        <section className="detail-section">
          <div className="section-heading">
            <h3>Execution attempts</h3>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <caption className="sr-only">
                All allocated execution attempts, including incomplete and
                failed attempts
              </caption>
              <thead>
                <tr>
                  <th>Attempt</th>
                  <th>State</th>
                  <th>Disposition</th>
                  <th>Executor</th>
                </tr>
              </thead>
              <tbody>
                {campaign.attempts.map((attempt) => (
                  <tr key={attempt.id}>
                    <th scope="row">
                      <code>{attempt.id}</code>
                    </th>
                    <td>{humanize(attempt.state)}</td>
                    <td>
                      <Badge
                        tone={statusTone(
                          attempt.terminal?.disposition ?? "unknown",
                        )}
                      >
                        {attempt.terminal
                          ? humanize(attempt.terminal.disposition)
                          : "Pending"}
                      </Badge>
                    </td>
                    <td>
                      <code>{attempt.executorId ?? "Not assigned"}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

function EvidenceTable({
  entries,
  onInspect,
  showCampaign = false,
}: {
  entries: { campaign: CampaignSnapshot; evidence: EvaluatorResult }[];
  onInspect: (evidence: EvaluatorResult) => void;
  showCampaign?: boolean;
}) {
  if (!entries.length)
    return (
      <EmptyState
        icon="evidence"
        title="No evidence recorded"
        description="Completed evaluator results appear here with their candidate, contract, dataset, and environment digests."
      />
    );
  return (
    <div className="table-scroll evidence-table-wrap">
      <table className="data-table evidence-table">
        <caption className="sr-only">Recorded evaluation evidence</caption>
        <thead>
          <tr>
            <th>Evidence</th>
            {showCampaign && <th>Campaign</th>}
            <th>Mode / split</th>
            <th className="numeric">Cases</th>
            <th className="numeric">Success</th>
            <th>Evaluator</th>
            <th>
              <span className="sr-only">Inspect</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map(({ campaign, evidence }) => (
            <tr key={evidence.digest}>
              <th scope="row">
                <button
                  className="table-select"
                  onClick={() => onInspect(evidence)}
                >
                  <Digest value={evidence.digest} />
                  <small>{evidence.trialId}</small>
                </button>
              </th>
              {showCampaign && (
                <td>
                  <a href={`#campaigns/${encodeURIComponent(campaign.id)}`}>
                    {campaign.name}
                  </a>
                </td>
              )}
              <td>
                <Badge
                  tone={evidence.evidenceMode === "fixture" ? "amber" : "blue"}
                >
                  {evidence.evidenceMode === "fixture" ? "Fixture" : "Live"}
                </Badge>
                <small>{humanize(evidence.split)}</small>
              </td>
              <td className="numeric">
                {evidence.metrics.completed}/{evidence.metrics.allocated}
              </td>
              <td className="numeric">
                {formatRate(evidence.metrics.successRate)}
              </td>
              <td>
                <code>{evidence.evaluatorId}</code>
              </td>
              <td>
                <Button
                  variant="ghost"
                  size="sm"
                  shape="square"
                  aria-label={`Inspect evidence for ${evidence.trialId}`}
                  onClick={() => onInspect(evidence)}
                >
                  <Icon name="arrow" size={15} />
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DatasetsPage({
  datasets,
  error,
  onRetry,
}: {
  datasets: Dataset[];
  error?: string;
  onRetry: () => void;
}) {
  return (
    <>
      {error && <ErrorNotice message={error} onRetry={onRetry} />}
      <div className="inventory-panel">
        <div className="inventory-heading">
          <div>
            <h2>Evaluation datasets</h2>
            <p>
              Membership and expected outcomes are sealed by the evaluation
              contract.
            </p>
          </div>
          <Badge>{datasets.length} datasets</Badge>
        </div>
        {datasets.length ? (
          <div className="table-scroll">
            <table className="data-table dataset-table">
              <caption className="sr-only">
                Evaluation datasets available to the search service
              </caption>
              <thead>
                <tr>
                  <th>Dataset</th>
                  <th>Split</th>
                  <th className="numeric">Cases</th>
                  <th>Evidence mode</th>
                  <th>Access</th>
                  <th>Version digest</th>
                </tr>
              </thead>
              <tbody>
                {datasets.map((dataset) => (
                  <tr key={`${dataset.id}-${dataset.split}`}>
                    <th scope="row">
                      <strong>{dataset.name}</strong>
                      <code>{dataset.id}</code>
                      <p>{dataset.description}</p>
                    </th>
                    <td>{humanize(dataset.split)}</td>
                    <td className="numeric">{dataset.caseCount}</td>
                    <td>
                      <Badge
                        tone={
                          dataset.evidenceMode === "fixture" ? "amber" : "blue"
                        }
                      >
                        {dataset.evidenceMode === "fixture"
                          ? "Synthetic fixture"
                          : "Live"}
                      </Badge>
                    </td>
                    <td>
                      <span className="access-label">
                        <Icon name="lock" size={13} />
                        {humanize(dataset.access)}
                      </span>
                    </td>
                    <td>
                      <Digest value={dataset.digest} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon="database"
            title="No datasets available"
            description="Register a versioned dataset and evaluator contract before starting a new campaign."
          />
        )}
      </div>
      <div className="dataset-policy">
        <div>
          <span className="policy-number">01</span>
          <h3>Development</h3>
          <p>Visible examples and diagnostic feedback guide bounded changes.</p>
        </div>
        <div>
          <span className="policy-number">02</span>
          <h3>Selection</h3>
          <p>
            Adaptive comparisons choose an incumbent under a sealed contract.
          </p>
        </div>
        <div>
          <span className="policy-number">03</span>
          <h3>Confirmation</h3>
          <p>
            Verify owns independent confirmation. Search scores alone do not
            confer eligibility.
          </p>
        </div>
      </div>
    </>
  );
}

function EvidencePage({
  entries,
  onInspect,
}: {
  entries: { campaign: CampaignSnapshot; evidence: EvaluatorResult }[];
  onInspect: (evidence: EvaluatorResult) => void;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(
    () =>
      entries.filter(({ campaign, evidence }) =>
        `${campaign.name} ${evidence.digest} ${evidence.candidateDigest} ${evidence.trialId}`
          .toLowerCase()
          .includes(query.toLowerCase()),
      ),
    [entries, query],
  );
  return (
    <div className="inventory-panel">
      <div className="inventory-heading">
        <div>
          <h2>Evaluation evidence</h2>
          <p>Immutable result references from the loaded campaigns.</p>
        </div>
        <div className="search-input inventory-search">
          <Icon name="search" size={16} />
          <Input
            aria-label="Search evidence"
            placeholder="Campaign, trial, or digest…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            size="sm"
          />
        </div>
      </div>
      <EvidenceTable entries={filtered} onInspect={onInspect} showCampaign />
      {entries.length > 0 && (
        <div className="inventory-footer">
          Showing {filtered.length} of {entries.length} results · Search
          evidence is separate from Verify confirmation.
        </div>
      )}
    </div>
  );
}

function ConnectionsPage({
  connections,
  error,
  onRetry,
}: {
  connections: Connection[];
  error?: string;
  onRetry: () => void;
}) {
  return (
    <>
      {error && <ErrorNotice message={error} onRetry={onRetry} />}
      <div className="connections-note">
        <Icon name="connections" size={18} />
        <p>
          <strong>Configuration and verification are separate.</strong> A
          configured endpoint has not necessarily completed a live request. Each
          service reports its own state below.
        </p>
      </div>
      {connections.length ? (
        <div className="connections-grid">
          {connections.map((connection) => {
            const url = safeExternalUrl(connection.url);
            return (
              <section className="connection-card" key={connection.id}>
                <div className="connection-top">
                  <span
                    className={`connection-symbol connection-symbol-${connection.id}`}
                  >
                    <Icon
                      name={
                        connection.id.includes("braintrust")
                          ? "evidence"
                          : connection.id.includes("atlas")
                            ? "database"
                            : connection.id.includes("gepa")
                              ? "branch"
                              : "connections"
                      }
                      size={22}
                    />
                  </span>
                  <Badge tone={statusTone(connection.status)} dot>
                    {humanize(connection.status)}
                  </Badge>
                </div>
                <h2>{connection.name}</h2>
                <p>{connection.description}</p>
                <div className="connection-detail">
                  {connection.reason ||
                    (connection.status === "unconfigured"
                      ? "Service configuration has not been provided."
                      : connection.status === "configured"
                        ? "Configured; live verification has not been reported."
                        : connection.status === "verified"
                          ? "The API reports this connection as verified."
                          : "The service reports an error.")}
                </div>
                <div className="connection-footer">
                  {connection.lastCheckedAt ? (
                    <span>
                      Checked <Timestamp value={connection.lastCheckedAt} />
                    </span>
                  ) : (
                    <span>No verification timestamp</span>
                  )}
                  {url && (
                    <a href={url} target="_blank" rel="noopener noreferrer">
                      Open service
                      <Icon name="external" size={13} />
                    </a>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon="connections"
          title="No service configuration returned"
          description="Connection status appears when the workspace API reports configured integrations."
        />
      )}
      <div className="integration-boundary">
        <Icon name="lock" size={18} />
        <div>
          <h3>Decisions stay with their owners</h3>
          <p>
            Autoresearch selects search incumbents. Verify determines
            eligibility against exact evidence. Flightdeck owns release and
            recovery. Braintrust enriches observability without becoming the
            release authority.
          </p>
        </div>
      </div>
    </>
  );
}

function NewCampaignDialog({
  open,
  onOpenChange,
  onCreated,
  connections,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (id: string) => Promise<void>;
  connections: Connection[];
}) {
  const [name, setName] = useState("Atlas entity resolution");
  const [strategy, setStrategy] = useState<"bounded-policy" | "gepa">(
    "bounded-policy",
  );
  const [maxTrials, setMaxTrials] = useState("5");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const createAttempt = useRef<{ fingerprint: string; key: string } | null>(
    null,
  );
  const gepaAvailable = connections.some(
    (connection) =>
      connection.id === "gepa" &&
      ["configured", "verified"].includes(connection.status),
  );
  useEffect(() => {
    if (open) setError(undefined);
  }, [open]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(undefined);
    try {
      const trials = Number(maxTrials);
      if (!Number.isInteger(trials) || trials < 1 || trials > 5)
        throw new Error("Choose a trial limit between 1 and 5.");
      const body = {
        name: name.trim(),
        suiteId: "atlas-fixture-v1",
        strategy,
        budgetUsd: 0,
        maxTrials: trials,
      };
      const fingerprint = JSON.stringify(body);
      if (
        !createAttempt.current ||
        createAttempt.current.fingerprint !== fingerprint
      ) {
        createAttempt.current = { fingerprint, key: crypto.randomUUID() };
      }
      const result = await api<{ id: string }>("/campaigns", {
        body,
        idempotencyKey: createAttempt.current.key,
      });
      await onCreated(result.id);
      createAttempt.current = null;
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!pending) onOpenChange(value);
      }}
    >
      <Dialog className="app-dialog new-campaign-dialog">
        <div className="dialog-heading">
          <div>
            <span className="dialog-eyebrow">
              <Icon name="flask" size={16} />
              NEW EXPERIMENT
            </span>
            <Dialog.Title>Create a campaign</Dialog.Title>
          </div>
          <Button
            variant="ghost"
            size="sm"
            shape="square"
            aria-label="Close create campaign"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            <Icon name="close" size={18} />
          </Button>
        </div>
        <Dialog.Description>
          Start with a sealed Atlas fixture suite and a bounded search. The
          campaign is created as a draft.
        </Dialog.Description>
        <form onSubmit={(event) => void submit(event)}>
          <div className="form-fields">
            <Input
              label="Campaign name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={100}
              autoFocus
            />
            <div className="template-preview">
              <div className="template-icon">
                <Icon name="database" size={21} />
              </div>
              <div>
                <strong>Atlas entity resolution</strong>
                <code>atlas-fixture-v1</code>
                <p>
                  Deterministic cases for ambiguity, access denial, missing
                  entities, and pagination.
                </p>
              </div>
              <Badge tone="amber">Fixture</Badge>
            </div>
            <div className="form-row">
              <label className="native-field">
                <span>Search strategy</span>
                <select
                  value={strategy}
                  onChange={(event) =>
                    setStrategy(event.target.value as typeof strategy)
                  }
                >
                  <option value="bounded-policy">Bounded policy</option>
                  <option value="gepa" disabled={!gepaAvailable}>
                    GEPA{!gepaAvailable ? " — not configured" : ""}
                  </option>
                </select>
              </label>
              <Input
                label="Maximum trials"
                type="number"
                min={1}
                max={5}
                step={1}
                value={maxTrials}
                onChange={(event) => setMaxTrials(event.target.value)}
                required
              />
            </div>
            <div className="creation-budget">
              <span>Provider budget</span>
              <strong>$0.00</strong>
              <p>
                This fixture profile does not call paid model providers. Live
                campaigns require a separately configured execution profile.
              </p>
            </div>
            {error && <ErrorNotice message={error} compact />}
          </div>
          <div className="dialog-actions">
            <Button
              variant="secondary"
              type="button"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              loading={pending}
              disabled={!name.trim()}
            >
              Create campaign
              <Icon name="arrow" size={14} />
            </Button>
          </div>
        </form>
      </Dialog>
    </Dialog.Root>
  );
}

function EvidenceDialog({
  evidence,
  onClose,
}: {
  evidence: EvaluatorResult | null;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => setError(undefined), [evidence?.digest]);
  const download = async () => {
    if (!evidence) return;
    setPending(true);
    setError(undefined);
    try {
      const artifact = await api<unknown>(
        `/evidence/${encodeURIComponent(evidence.digest)}`,
      );
      downloadJson(`${evidence.trialId}-evidence.json`, artifact);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog.Root
      open={evidence !== null}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <Dialog className="app-dialog evidence-dialog">
        <div className="dialog-heading">
          <Dialog.Title>Evidence record</Dialog.Title>
          <Button
            variant="ghost"
            size="sm"
            shape="square"
            aria-label="Close evidence record"
            onClick={onClose}
          >
            <Icon name="close" size={18} />
          </Button>
        </div>
        <Dialog.Description>
          Inspect the recorded result and its provenance. Download retrieves the
          artifact from the evidence API.
        </Dialog.Description>
        {evidence && (
          <>
            <div className="evidence-dialog-meta">
              <Badge
                tone={evidence.evidenceMode === "fixture" ? "amber" : "blue"}
              >
                {humanize(evidence.evidenceMode)}
              </Badge>
              <Digest value={evidence.digest} />
              <span>{evidence.rows.length} cases</span>
            </div>
            <dl className="key-values">
              <div>
                <dt>Candidate</dt>
                <dd>
                  <Digest value={evidence.candidateDigest} />
                </dd>
              </div>
              <div>
                <dt>Artifact</dt>
                <dd>
                  <Digest value={evidence.artifactDigest} />
                </dd>
              </div>
              <div>
                <dt>Contract</dt>
                <dd>
                  <Digest value={evidence.contractDigest} />
                </dd>
              </div>
              <div>
                <dt>Dataset</dt>
                <dd>
                  <Digest value={evidence.suiteDigest} />
                </dd>
              </div>
              <div>
                <dt>Environment</dt>
                <dd>
                  <Digest value={evidence.environmentDigest} />
                </dd>
              </div>
              <div>
                <dt>Evaluator</dt>
                <dd>
                  <code>{evidence.evaluatorId}</code>
                </dd>
              </div>
            </dl>
            <details className="parameters-disclosure">
              <summary>Full result JSON</summary>
              <pre>{JSON.stringify(evidence, null, 2)}</pre>
            </details>
            {error && <ErrorNotice message={error} compact />}
            <div className="dialog-actions">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
              <Button
                variant="primary"
                loading={pending}
                onClick={() => void download()}
              >
                <Icon name="download" size={16} />
                Download evidence
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </Dialog.Root>
  );
}
