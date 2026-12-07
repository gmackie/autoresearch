import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Dialog } from "@cloudflare/kumo/components/dialog";
import {
  ArrowCounterClockwise,
  ArrowRight,
  ArrowSquareOut,
  ArrowUpRight,
  Bell,
  CaretDown,
  CaretLeft,
  ChartLineUp,
  Check,
  CheckCircle,
  Clock,
  Coins,
  Command,
  Flask,
  GitBranch,
  House,
  Lightning,
  List,
  MagnifyingGlass,
  Pause,
  Play,
  PlugsConnected,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Stack,
  Target,
  TerminalWindow,
  X,
} from "@phosphor-icons/react";
import { CampaignWorkspace, ComparePage } from "./CampaignWorkspace";
import { ConnectionsPage, SuitesPage, TracesPage } from "./ResearchPages";
import {
  createCandidate,
  loadCampaigns,
  seedCampaigns,
  seedConnections,
  seedRuns,
  seedSuites,
  stagesForStatus,
  STORAGE_KEY,
} from "./data";
import type {
  ActivityEvent,
  Campaign,
  CampaignAction,
  CampaignStatus,
  EvalSuite,
  PrototypePage,
} from "./types";
import "./prototype.css";

const pageLabels: Record<PrototypePage, string> = {
  overview: "Overview",
  campaigns: "Campaigns",
  suites: "Eval suites",
  compare: "Compare",
  traces: "Runs & traces",
  connections: "Connections",
};
const navItems: { page: PrototypePage; icon: typeof House }[] = [
  { page: "overview", icon: House },
  { page: "campaigns", icon: Flask },
  { page: "suites", icon: Stack },
  { page: "compare", icon: ChartLineUp },
  { page: "traces", icon: TerminalWindow },
  { page: "connections", icon: PlugsConnected },
];
function route() {
  const parts = window.location.hash.replace(/^#\/?/, "").split("/");
  let id: string | undefined;
  try {
    id = parts[1] ? decodeURIComponent(parts[1]) : undefined;
  } catch {}
  return {
    page: (Object.hasOwn(pageLabels, parts[0])
      ? parts[0]
      : "overview") as PrototypePage,
    id,
  };
}
const money = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(n);
const statusLabels: Record<CampaignStatus, string> = {
  draft: "Draft",
  running: "Running",
  paused: "Paused",
  review: "Needs review",
  completed: "Search complete",
  cancelled: "Stopped",
  failed: "Needs attention",
};
function Status({ status }: { status: CampaignStatus }) {
  return (
    <span className={`pr-status pr-status-${status}`}>
      <span />
      {statusLabels[status]}
    </span>
  );
}
function Sparkline({
  values,
  color = "#e67742",
}: {
  values: number[];
  color?: string;
}) {
  if (!values.length) return <span className="pr-spark-empty">—</span>;
  const min = Math.min(...values) - 4,
    max = Math.max(...values) + 4;
  const points = values
    .map(
      (v, i) =>
        `${3 + (i * 78) / Math.max(1, values.length - 1)},${27 - ((v - min) / (max - min)) * 23}`,
    )
    .join(" ");
  return (
    <svg
      viewBox="0 0 84 32"
      width="84"
      height="32"
      role="img"
      aria-label={`Score trend from ${values[0]} to ${values.at(-1)} percent`}
    >
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle
        cx="81"
        cy={27 - (((values.at(-1) ?? 0) - min) / (max - min)) * 23}
        r="2.6"
        fill={color}
      />
    </svg>
  );
}
function StageStrip({ campaign }: { campaign: Campaign }) {
  return (
    <div
      className="pr-stages"
      aria-label={`Campaign stages: ${campaign.stages.map((s) => `${s.label} ${s.status}`).join(", ")}`}
    >
      {campaign.stages.map((s) => (
        <span
          key={s.label}
          className={`pr-stage-${s.status}`}
          title={`${s.label}: ${s.status}`}
        />
      ))}
    </div>
  );
}

export function PrototypeApp() {
  const [current, setCurrent] = useState(route);
  const [campaigns, setCampaigns] = useState<Campaign[]>(loadCampaigns);
  const [project, setProject] = useState("All projects");
  const [projectMenu, setProjectMenu] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [notifications, setNotifications] = useState(false);
  const [readNotifications, setReadNotifications] = useState(false);
  const [help, setHelp] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<Campaign | null>(null);
  const [budgetCampaign, setBudgetCampaign] = useState<Campaign | null>(null);
  const [budgetInput, setBudgetInput] = useState("");
  const [playing, setPlaying] = useState(false);
  const [toast, setToast] = useState<string>();
  const [localWarning, setLocalWarning] = useState(false);
  const projects = useMemo(
    () => ["All projects", ...new Set(campaigns.map((c) => c.project))],
    [campaigns],
  );
  const scoped = useMemo(
    () =>
      project === "All projects"
        ? campaigns
        : campaigns.filter((c) => c.project === project),
    [campaigns, project],
  );
  const allEvents = useMemo(
    () => campaigns.flatMap((c) => c.events).slice(0, 16),
    [campaigns],
  );
  const navigate = (page: PrototypePage, id?: string) => {
    const target = campaigns.find((c) => c.id === id);
    if (target && project !== "All projects" && target.project !== project)
      setProject("All projects");
    window.location.hash = `/${page}${id ? `/${encodeURIComponent(id)}` : ""}`;
    setCurrent({ page, id });
    setMobileNav(false);
  };
  const selectProject = (value: string) => {
    setProject(value);
    setProjectMenu(false);
    if (
      current.id &&
      value !== "All projects" &&
      ["campaigns", "compare", "traces"].includes(current.page) &&
      campaigns.find((c) => c.id === current.id)?.project !== value
    )
      navigate(current.page);
  };
  useEffect(() => {
    const change = () => setCurrent(route());
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    document.title = `${pageLabels[current.page]} · Autoresearch`;
  }, [current.page]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [current.page, current.id]);
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ version: 1, campaigns }),
      );
      setLocalWarning(false);
    } catch {
      setLocalWarning(true);
    }
  }, [campaigns]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(undefined), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
      if (e.key === "Escape") {
        setProjectMenu(false);
        setMobileNav(false);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(
      () =>
        setCampaigns((previous) =>
          previous.map((c): Campaign => {
            if (c.status !== "running") return c;
            if (
              c.candidates.length >= c.trialLimit ||
              c.bestScore >= c.targetScore
            )
              return {
                ...c,
                status: "review",
                confirmationStatus: "pending",
                stages: stagesForStatus("review"),
                lastActivity: "Just now",
                events: [
                  {
                    id: crypto.randomUUID(),
                    campaignId: c.id,
                    title:
                      c.bestScore >= c.targetScore
                        ? "Search target reached"
                        : "Trial limit reached",
                    detail:
                      c.bestScore >= c.targetScore
                        ? "The selected candidate is ready for an independent confirmation request."
                        : "The bounded search has ended. Review the best candidate and remaining gaps.",
                    time: "Just now",
                    tone: "success",
                    type: "review",
                  },
                  ...c.events,
                ],
              };
            if (c.spentUsd + 0.9 > c.budgetUsd)
              return {
                ...c,
                status: "paused",
                stages: stagesForStatus("paused"),
                lastActivity: "Just now",
                events: [
                  {
                    id: crypto.randomUUID(),
                    campaignId: c.id,
                    title: "Budget guard paused the campaign",
                    detail:
                      "The next trial's allowance would exceed the sample spending limit.",
                    time: "Just now",
                    tone: "warning",
                    type: "budget",
                  },
                  ...c.events,
                ],
              };
            const iteration = c.candidates.length;
            const score = Number(
              Math.max(
                0,
                Math.min(
                  99.2,
                  c.bestScore +
                    (iteration % 4 === 3 ? -2.1 : iteration % 2 ? 1.3 : 2.1),
                ),
              ).toFixed(1),
            );
            const candidate = createCandidate(
              c.id,
              iteration,
              score,
              c.bestScore,
              c.suiteId,
              c.model,
            );
            candidate.parentId = [...c.candidates].sort(
              (a, b) => b.score - a.score,
            )[0]?.id;
            const best = Math.max(score, c.bestScore);
            return {
              ...c,
              candidates: [...c.candidates, candidate],
              bestScore: best,
              spentUsd: Number((c.spentUsd + candidate.costUsd).toFixed(2)),
              lastActivity: "Just now",
              events: [
                {
                  id: crypto.randomUUID(),
                  campaignId: c.id,
                  candidateId: candidate.id,
                  title:
                    score > c.bestScore
                      ? "New search incumbent"
                      : "Candidate evaluated",
                  detail: `${candidate.name} scored ${score.toFixed(1)}% on the sample development suite.`,
                  time: "Just now",
                  tone: score > c.bestScore ? "success" : "neutral",
                  type: "candidate",
                } satisfies ActivityEvent,
                ...c.events,
              ].slice(0, 30),
            };
          }),
        ),
      4200,
    );
    return () => window.clearInterval(timer);
  }, [playing]);
  const updateCampaign = (id: string, fn: (c: Campaign) => Campaign) =>
    setCampaigns((previous) => previous.map((c) => (c.id === id ? fn(c) : c)));
  const act = (id: string, action: CampaignAction) => {
    const selected = campaigns.find((c) => c.id === id);
    if (!selected) return;
    if (action === "confirm") {
      setConfirmation(selected);
      return;
    }
    if (action === "duplicate") {
      const copy = {
        ...structuredClone(selected),
        id: `draft-${crypto.randomUUID().slice(0, 8)}`,
        name: `${selected.name} · copy`,
        status: "draft" as const,
        candidates: [],
        baselineScore: 0,
        bestScore: 0,
        spentUsd: 0,
        events: [],
        stages: stagesForStatus("draft"),
        confirmationStatus: "not_requested" as const,
        lastActivity: "Just now",
        elapsed: "Not started",
      };
      setCampaigns((p) => [copy, ...p]);
      navigate("campaigns", copy.id);
      setToast("Campaign duplicated as a local draft.");
      return;
    }
    if (action === "resume" && selected.spentUsd + 0.9 > selected.budgetUsd) {
      setBudgetCampaign(selected);
      setBudgetInput(String(Math.max(10, selected.budgetUsd * 2)));
      return;
    }
    const next: CampaignStatus =
      action === "pause"
        ? "paused"
        : action === "cancel"
          ? "cancelled"
          : "running";
    updateCampaign(id, (c) => {
      let candidates = c.candidates;
      if (action === "start" && !candidates.length)
        candidates = [createCandidate(c.id, 0, 62.5, 0, c.suiteId, c.model)];
      return {
        ...c,
        status: next,
        stages: stagesForStatus(next),
        candidates,
        baselineScore: candidates[0]?.score ?? 0,
        bestScore: Math.max(0, ...candidates.map((x) => x.score)),
        spentUsd: candidates.reduce((n, x) => n + x.costUsd, 0),
        lastActivity: "Just now",
        elapsed: c.elapsed === "Not started" ? "Just started" : c.elapsed,
        events: [
          {
            id: crypto.randomUUID(),
            campaignId: c.id,
            title:
              action === "cancel"
                ? "Sample campaign stopped"
                : `Sample campaign ${action === "pause" ? "paused" : action === "resume" ? "resumed" : "started"}`,
            detail: "This action updates the local prototype only.",
            time: "Just now",
            tone: action === "pause" ? "warning" : "info",
            type: "run",
          },
          ...c.events,
        ],
      };
    });
    if (action === "start" || action === "resume") setPlaying(true);
    setToast(
      action === "cancel"
        ? "Sample campaign stopped. Its evidence is preserved."
        : `Sample campaign ${action === "pause" ? "paused" : action === "resume" ? "resumed" : "started"}.`,
    );
  };
  const onCreated = (c: Campaign) => {
    setCampaigns((p) => [c, ...p]);
    setCreateOpen(false);
    setProject("All projects");
    navigate("campaigns", c.id);
    setToast("Campaign draft created and saved in this browser.");
  };
  const openBudget = (c: Campaign) => {
    setBudgetCampaign(c);
    setBudgetInput(String(Math.max(10, c.budgetUsd * 2)));
  };
  const confirmationPreview = () => {
    if (!confirmation) return;
    updateCampaign(confirmation.id, (c) => ({
      ...c,
      status: "review",
      confirmationStatus: "pending",
      stages: stagesForStatus("review"),
      events: [
        {
          id: crypto.randomUUID(),
          campaignId: c.id,
          title: "Confirmation request prepared",
          detail:
            "Preview request recorded locally. Verify has not been contacted.",
          time: "Just now",
          tone: "info",
          type: "review",
        },
        ...c.events,
      ],
    }));
    setConfirmation(null);
    setToast(
      "Confirmation request prepared locally. No request was sent to Verify.",
    );
  };
  const notificationEvents = allEvents
    .filter((e) => e.type === "review" || e.type === "budget")
    .concat(allEvents.filter((e) => e.type !== "review" && e.type !== "budget"))
    .slice(0, 8);
  return (
    <div className="pr-app">
      <a
        href="#pr-main"
        className="pr-skip"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("pr-main")?.focus();
        }}
      >
        Skip to workspace
      </a>
      <aside
        className={`pr-sidebar ${mobileNav ? "pr-sidebar-open" : ""}`}
        aria-label="Main navigation"
      >
        <a
          className="pr-brand"
          href="#/overview"
          aria-label="Autoresearch home"
        >
          <span className="pr-brand-mark">
            <ChartLineUp size={22} weight="bold" />
          </span>
          <span>
            autoresearch
            <span className="pr-brand-caption">THE RESEARCH WORKSPACE</span>
          </span>
        </a>
        <div className="pr-workspace-switch">
          <div className="pr-avatar pr-avatar-workspace">G</div>
          <span>
            Personal lab<small>Private workspace</small>
          </span>
          <ShieldCheck size={16} />
        </div>
        <div className="pr-nav-label">Workspace</div>
        <nav>
          {navItems.map(({ page, icon: NavIcon }, index) => (
            <a
              key={page}
              href={`#/${page}`}
              className={`pr-nav-item ${current.page === page ? "pr-nav-active" : ""} ${index === 5 ? "pr-nav-separated" : ""}`}
              aria-current={current.page === page ? "page" : undefined}
              onClick={() => setMobileNav(false)}
              title={pageLabels[page]}
            >
              <NavIcon
                size={18}
                weight={current.page === page ? "duotone" : "regular"}
              />
              <span>{pageLabels[page]}</span>
              {page === "campaigns" && <small>{campaigns.length}</small>}
              {page === "traces" && <span className="pr-nav-indicator" />}
            </a>
          ))}
        </nav>
        <div className="pr-sidebar-bottom">
          <div className="pr-lab-note">
            <span className="pr-lab-icon">
              <Flask size={18} />
            </span>
            <strong>A space to get better.</strong>
            <p>
              Small experiments.
              <br />
              Evidence you can follow.
            </p>
            <button onClick={() => setHelp(true)}>
              Explore the workspace <ArrowUpRight size={13} />
            </button>
          </div>
          <a className="pr-runtime-link" href="/?mode=live#campaigns">
            <TerminalWindow size={16} />
            <span>Connected runtime</span>
            <ArrowSquareOut size={14} />
          </a>
          <button className="pr-profile" onClick={() => setHelp(true)}>
            <span className="pr-avatar">GM</span>
            <span>
              Graham Mackie<small>Workspace owner</small>
            </span>
            <CaretDown size={14} />
          </button>
        </div>
      </aside>
      {mobileNav && (
        <button
          className="pr-mobile-scrim"
          aria-label="Close navigation"
          onClick={() => setMobileNav(false)}
        />
      )}
      <div className="pr-workarea">
        <header className="pr-topbar">
          <button
            className="pr-mobile-menu"
            aria-label="Open navigation"
            onClick={() => setMobileNav(true)}
          >
            <List size={22} />
          </button>
          <div className="pr-breadcrumb">
            <span>Personal lab</span>
            <span className="pr-slash">/</span>
            <strong>{pageLabels[current.page]}</strong>
          </div>
          <div className="pr-topbar-right">
            <button
              className="pr-search-trigger"
              onClick={() => setSearchOpen(true)}
            >
              <MagnifyingGlass size={16} />
              <span>Search workspace</span>
              <kbd>⌘ K</kbd>
            </button>
            <span className="pr-sample-label">
              <span />
              Prototype · sample data
            </span>
            <button
              className="pr-icon-button pr-bell"
              aria-label="Open notifications"
              onClick={() => {
                setNotifications(true);
              }}
            >
              <Bell size={19} />
              {!readNotifications && <span />}
            </button>
            <button
              className="pr-topbar-avatar pr-avatar"
              onClick={() => setHelp(true)}
              aria-label="Workspace information"
            >
              GM
            </button>
          </div>
        </header>
        <div className="pr-workspace-toolbar">
          <div className="pr-project-picker">
            <button
              onClick={() => setProjectMenu((v) => !v)}
              aria-expanded={projectMenu}
            >
              <span className="pr-project-dot" />
              {project}
              <CaretDown size={13} />
            </button>
            {projectMenu && (
              <div className="pr-project-menu">
                {projects.map((p) => (
                  <button key={p} onClick={() => selectProject(p)}>
                    {p}
                    {p === project && <Check size={14} />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="pr-workspace-toolbar-actions">
            <button
              className={`pr-playback ${playing ? "is-playing" : ""}`}
              onClick={() => setPlaying((v) => !v)}
            >
              {playing ? (
                <Pause size={13} weight="fill" />
              ) : (
                <Play size={13} weight="fill" />
              )}
              <span>
                {playing ? "Pause sample activity" : "Play sample activity"}
              </span>
            </button>
            <span className="pr-toolbar-divider" />
            <Button
              size="sm"
              className="pr-new-button"
              onClick={() => setCreateOpen(true)}
            >
              <Plus size={14} />
              New campaign
            </Button>
          </div>
        </div>
        {localWarning && (
          <div className="pr-storage-warning" role="status">
            Browser storage is unavailable. Your changes are available for this
            session.
          </div>
        )}
        <main
          id="pr-main"
          tabIndex={-1}
          className={`pr-main pr-page-${current.page}`}
        >
          {current.page === "overview" && (
            <Overview
              campaigns={scoped}
              suites={seedSuites}
              onNavigate={navigate}
              onCreate={() => setCreateOpen(true)}
              onBudget={openBudget}
              onAction={act}
            />
          )}
          {current.page === "campaigns" && (
            <CampaignWorkspace
              campaigns={scoped}
              selectedId={current.id}
              onSelect={(id) => navigate("campaigns", id || undefined)}
              onAction={act}
              onCompare={(id) => navigate("compare", id)}
              onToast={setToast}
            />
          )}
          {current.page === "suites" && (
            <SuitesPage
              suites={seedSuites}
              initialSuiteId={current.id}
              onToast={setToast}
            />
          )}
          {current.page === "compare" && (
            <ComparePage
              campaigns={scoped}
              initialCampaignId={current.id}
              onNavigate={(id) => navigate("campaigns", id)}
              onToast={setToast}
            />
          )}
          {current.page === "traces" && (
            <TracesPage
              runs={seedRuns.filter((r) =>
                scoped.some((c) => c.id === r.campaignId),
              )}
              initialCampaignId={current.id}
              onOpenCampaign={(id) => navigate("campaigns", id)}
              onToast={setToast}
            />
          )}
          {current.page === "connections" && (
            <ConnectionsPage connections={seedConnections} onToast={setToast} />
          )}
        </main>
        <footer className="pr-footer">
          <span>
            <span className="pr-footer-dot" />
            Local prototype · no provider calls
          </span>
          <button onClick={() => setResetOpen(true)}>
            <ArrowCounterClockwise size={12} />
            Reset sample data
          </button>
          <span className="pr-footer-end">Built for deliberate progress.</span>
        </footer>
      </div>
      <CampaignWizard
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={onCreated}
      />
      <Dialog.Root open={searchOpen} onOpenChange={setSearchOpen}>
        <Dialog className="pr-dialog pr-search-dialog">
          <Dialog.Title className="pr-sr-only">Search workspace</Dialog.Title>
          <Dialog.Description className="pr-sr-only">
            Find a campaign, evaluation suite, or workspace page.
          </Dialog.Description>
          <div className="pr-search-input">
            <MagnifyingGlass size={21} />
            <input
              autoFocus
              placeholder="Search campaigns, suites, pages…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button
              aria-label="Close search"
              onClick={() => setSearchOpen(false)}
            >
              <X size={18} />
            </button>
          </div>
          <div className="pr-search-results">
            <span className="pr-section-eyebrow">Campaigns</span>
            {campaigns
              .filter((c) =>
                `${c.name} ${c.project}`
                  .toLowerCase()
                  .includes(search.toLowerCase()),
              )
              .map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    navigate("campaigns", c.id);
                    setSearchOpen(false);
                    setProject("All projects");
                  }}
                >
                  <Flask size={17} />
                  <span>
                    {c.name}
                    <small>{c.project}</small>
                  </span>
                  <Status status={c.status} />
                  <ArrowRight size={15} />
                </button>
              ))}
            <span className="pr-section-eyebrow">Evaluation suites</span>
            {seedSuites
              .filter((s) =>
                `${s.name} ${s.description}`
                  .toLowerCase()
                  .includes(search.toLowerCase()),
              )
              .map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    navigate("suites", s.id);
                    setSearchOpen(false);
                  }}
                >
                  <Stack size={17} />
                  <span>
                    {s.name}
                    <small>
                      {s.version} · {s.caseCount} cases
                    </small>
                  </span>
                  <ArrowRight size={15} />
                </button>
              ))}
            <span className="pr-section-eyebrow">Workspace</span>
            {Object.entries(pageLabels)
              .filter(([, label]) =>
                label.toLowerCase().includes(search.toLowerCase()),
              )
              .map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => {
                    navigate(id as PrototypePage);
                    setSearchOpen(false);
                  }}
                >
                  <Stack size={16} />
                  <span>{label}</span>
                  <ArrowRight size={15} />
                </button>
              ))}
            {!campaigns.some((c) =>
              `${c.name} ${c.project}`
                .toLowerCase()
                .includes(search.toLowerCase()),
            ) &&
              !seedSuites.some((s) =>
                `${s.name} ${s.description}`
                  .toLowerCase()
                  .includes(search.toLowerCase()),
              ) &&
              !Object.values(pageLabels).some((label) =>
                label.toLowerCase().includes(search.toLowerCase()),
              ) && (
                <p className="pr-search-empty">
                  No results. Try a campaign name or “eval suites”.
                </p>
              )}
          </div>
          <div className="pr-search-hint">
            <kbd>esc</kbd> to close <span>Search stays in this workspace</span>
          </div>
        </Dialog>
      </Dialog.Root>
      <Dialog.Root open={notifications} onOpenChange={setNotifications}>
        <Dialog className="pr-dialog pr-notification-dialog">
          <ModalHeading
            title="Notifications"
            eyebrow="WORKSPACE ACTIVITY"
            onClose={() => setNotifications(false)}
          />
          <Dialog.Description>
            Decisions and progress across your sample campaigns.
          </Dialog.Description>
          <div className="pr-notification-tools">
            <span>
              {readNotifications
                ? "All caught up"
                : `${notificationEvents.length} updates`}
            </span>
            <button
              onClick={() => {
                setReadNotifications(true);
                setToast("Notifications marked as read.");
              }}
            >
              Mark all as read
            </button>
          </div>
          <ActivityList
            events={notificationEvents}
            onOpen={(id) => {
              if (id) navigate("campaigns", id);
              setNotifications(false);
            }}
          />
        </Dialog>
      </Dialog.Root>
      <Dialog.Root open={help} onOpenChange={setHelp}>
        <Dialog className="pr-dialog pr-about-dialog">
          <ModalHeading
            title="Your research workspace"
            eyebrow="AUTORESEARCH"
            onClose={() => setHelp(false)}
          />
          <Dialog.Description>
            Explore the complete evaluation and improvement workflow in a
            standalone app.
          </Dialog.Description>
          <div className="pr-about-grid">
            <div>
              <Flask size={23} />
              <strong>Run an experiment</strong>
              <p>
                Define an objective, choose a versioned suite, and bound the
                search.
              </p>
            </div>
            <div>
              <ChartLineUp size={23} />
              <strong>Follow the evidence</strong>
              <p>
                Compare candidates, inspect case outcomes, and understand each
                change.
              </p>
            </div>
            <div>
              <ShieldCheck size={23} />
              <strong>Confirm independently</strong>
              <p>
                Prepare a Verify request before handing an artifact to
                Flightdeck.
              </p>
            </div>
          </div>
          <div className="pr-inline-note">
            <strong>You are exploring sample data.</strong>
            <p>
              Changes stay in this browser. No model, Braintrust, Verify, or
              delivery requests are sent. The connected runtime has its own real
              campaign records.
            </p>
          </div>
          <div className="pr-modal-actions">
            <Button
              variant="secondary"
              onClick={() => {
                setHelp(false);
                setResetOpen(true);
              }}
            >
              Reset prototype
            </Button>
            <a className="pr-button-link" href="/?mode=live#campaigns">
              Open connected runtime <ArrowSquareOut size={15} />
            </a>
          </div>
        </Dialog>
      </Dialog.Root>
      <Dialog.Root open={resetOpen} onOpenChange={setResetOpen}>
        <Dialog className="pr-dialog pr-small-dialog">
          <ModalHeading
            title="Reset the sample workspace?"
            onClose={() => setResetOpen(false)}
          />
          <Dialog.Description>
            This removes prototype campaign edits, suite drafts, and connection
            drafts saved in this browser. Connected runtime records are
            separate.
          </Dialog.Description>
          <div className="pr-modal-actions">
            <Button variant="secondary" onClick={() => setResetOpen(false)}>
              Keep my changes
            </Button>
            <Button
              onClick={() => {
                setCampaigns(structuredClone(seedCampaigns));
                setPlaying(false);
                setProject("All projects");
                try {
                  for (const key of Object.keys(localStorage))
                    if (key.startsWith("autoresearch.prototype."))
                      localStorage.removeItem(key);
                } catch {}
                setResetOpen(false);
                navigate("overview");
                setToast("Sample workspace reset.");
              }}
            >
              Reset sample data
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>
      <Dialog.Root
        open={!!confirmation}
        onOpenChange={(open) => !open && setConfirmation(null)}
      >
        <Dialog className="pr-dialog">
          <ModalHeading
            title="Prepare independent confirmation"
            eyebrow="VERIFY HANDOFF PREVIEW"
            onClose={() => setConfirmation(null)}
          />
          <Dialog.Description>
            Freeze the selected candidate and request an independent evaluation
            before any release decision.
          </Dialog.Description>
          {confirmation && (
            <>
              <div className="pr-review-block">
                <span>Campaign</span>
                <strong>{confirmation.name}</strong>
                <span>Selected development score</span>
                <strong>{confirmation.bestScore.toFixed(1)}%</strong>
                <span>Confirmation suite</span>
                <strong>
                  {
                    seedSuites.find((s) => s.id === confirmation.suiteId)
                      ?.confirmationCount
                  }{" "}
                  sealed cases
                </strong>
                <span>Release authority</span>
                <strong>Verify confirmation → Flightdeck clearance</strong>
              </div>
              <div className="pr-inline-note">
                <strong>Preview request only</strong>
                <p>
                  The independent evaluator and signing authority are not
                  connected in this prototype. Preparing this request creates a
                  local activity record.
                </p>
              </div>
              <div className="pr-modal-actions">
                <Button
                  variant="secondary"
                  onClick={() => setConfirmation(null)}
                >
                  Back to campaign
                </Button>
                <Button onClick={confirmationPreview}>
                  Prepare request <ArrowRight size={15} />
                </Button>
              </div>
            </>
          )}
        </Dialog>
      </Dialog.Root>
      <Dialog.Root
        open={!!budgetCampaign}
        onOpenChange={(open) => !open && setBudgetCampaign(null)}
      >
        <Dialog className="pr-dialog pr-small-dialog">
          <ModalHeading
            title="Adjust the research budget"
            eyebrow="SAMPLE CAMPAIGN"
            onClose={() => setBudgetCampaign(null)}
          />
          <Dialog.Description>
            {budgetCampaign?.name} has used{" "}
            {money(budgetCampaign?.spentUsd ?? 0)} of its sample budget.
          </Dialog.Description>
          <Input
            label="New total budget (USD)"
            type="number"
            min={Math.ceil((budgetCampaign?.spentUsd ?? 0) + 0.9)}
            max={1000}
            value={budgetInput}
            onChange={(e) => setBudgetInput(e.target.value)}
          />
          <p className="pr-field-hint">
            A sample trial requires up to $0.90 of available allowance. No real
            charges occur.
          </p>
          <div className="pr-modal-actions">
            <Button variant="secondary" onClick={() => setBudgetCampaign(null)}>
              Cancel
            </Button>
            <Button
              disabled={
                !Number.isFinite(Number(budgetInput)) ||
                Number(budgetInput) < (budgetCampaign?.spentUsd ?? 0) + 0.9 ||
                Number(budgetInput) > 1000
              }
              onClick={() => {
                if (!budgetCampaign) return;
                updateCampaign(budgetCampaign.id, (c) => ({
                  ...c,
                  budgetUsd: Number(budgetInput),
                  status: "running",
                  stages: stagesForStatus("running"),
                  lastActivity: "Just now",
                }));
                setBudgetCampaign(null);
                setPlaying(true);
                setToast("Sample budget updated. Campaign resumed.");
              }}
            >
              Save and resume
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>
      {toast && (
        <div className="pr-toast" role="status">
          <CheckCircle size={18} weight="fill" />
          <span>{toast}</span>
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast(undefined)}
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

function ModalHeading({
  title,
  eyebrow,
  onClose,
}: {
  title: string;
  eyebrow?: string;
  onClose: () => void;
}) {
  return (
    <div className="pr-modal-heading">
      <div>
        {eyebrow && <span className="pr-section-eyebrow">{eyebrow}</span>}
        <Dialog.Title>{title}</Dialog.Title>
      </div>
      <Button
        variant="ghost"
        size="sm"
        shape="square"
        aria-label="Close dialog"
        onClick={onClose}
      >
        <X size={18} />
      </Button>
    </div>
  );
}

function ActivityList({
  events,
  onOpen,
}: {
  events: ActivityEvent[];
  onOpen: (id?: string) => void;
}) {
  return (
    <div className="pr-activity-list">
      {events.map((event, index) => (
        <button
          key={`${event.id}-${index}`}
          className="pr-activity-item"
          onClick={() => onOpen(event.campaignId)}
        >
          <span className={`pr-activity-icon pr-tone-${event.tone}`}>
            {event.type === "review" ? (
              <ShieldCheck size={14} />
            ) : event.type === "budget" ? (
              <Coins size={14} />
            ) : event.type === "run" ? (
              <Play size={12} weight="fill" />
            ) : (
              <GitBranch size={14} />
            )}
          </span>
          <span>
            <strong>{event.title}</strong>
            <p>{event.detail}</p>
            <small>{event.time}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

function Overview({
  campaigns,
  suites,
  onNavigate,
  onCreate,
  onBudget,
  onAction,
}: {
  campaigns: Campaign[];
  suites: EvalSuite[];
  onNavigate: (page: PrototypePage, id?: string) => void;
  onCreate: () => void;
  onBudget: (c: Campaign) => void;
  onAction: (id: string, action: CampaignAction) => void;
}) {
  const [filter, setFilter] = useState("All campaigns");
  const [query, setQuery] = useState("");
  const active = campaigns.filter((c) => c.status === "running");
  const review = campaigns.filter(
    (c) =>
      c.status === "review" || c.status === "paused" || c.status === "failed",
  );
  const candidates = campaigns.reduce((n, c) => n + c.candidates.length, 0);
  const spend = campaigns.reduce((n, c) => n + c.spentUsd, 0);
  const visible = campaigns.filter(
    (c) =>
      (filter === "All campaigns" ||
        (filter === "Active" && c.status === "running") ||
        (filter === "Needs review" &&
          (c.status === "review" || c.status === "paused"))) &&
      `${c.name} ${c.project}`.toLowerCase().includes(query.toLowerCase()),
  );
  const events = campaigns.flatMap((c) => c.events.slice(0, 1)).slice(0, 5);
  return (
    <div className="pr-overview">
      <div className="pr-page-heading">
        <div>
          <div className="pr-section-eyebrow">YOUR WORKSPACE</div>
          <h1>Research overview</h1>
          <p>
            A clear view of what’s improving, what’s running, and what needs
            you.
          </p>
        </div>
        <span className="pr-date-label">
          <Clock size={14} />
          Sample session · Dec 6
        </span>
      </div>
      <div className="pr-summary-grid">
        <Metric
          label="Active campaigns"
          value={String(active.length)}
          caption={`${campaigns.length} campaigns in this view`}
          icon={<Flask size={17} />}
          trend={
            <span className="pr-metric-live">
              <span />
              Search in progress
            </span>
          }
        />
        <Metric
          label="Awaiting a decision"
          value={String(review.length)}
          caption="Confirmation and budget reviews"
          icon={<ShieldCheck size={17} />}
          trend={
            <button onClick={() => setFilter("Needs review")}>
              View decisions <ArrowRight size={13} />
            </button>
          }
        />
        <Metric
          label="Candidates evaluated"
          value={String(candidates)}
          caption="Across versioned development suites"
          icon={<GitBranch size={17} />}
          trend={
            <span className="pr-metric-positive">
              Every result has evidence
            </span>
          }
        />
        <Metric
          label="Research spend"
          value={money(spend)}
          caption={`of ${money(campaigns.reduce((n, c) => n + c.budgetUsd, 0))} allocated · sample`}
          icon={<Coins size={17} />}
          trend={
            <span className="pr-budget-mini">
              <span
                style={{
                  width: `${Math.min(
                    100,
                    (spend /
                      Math.max(
                        1,
                        campaigns.reduce((n, c) => n + c.budgetUsd, 0),
                      )) *
                      100,
                  )}%`,
                }}
              />
            </span>
          }
        />
      </div>
      {review.length > 0 && (
        <section className="pr-attention">
          <div className="pr-section-heading">
            <h2>
              <span className="pr-attention-dot" />
              Needs your attention{" "}
              <span className="pr-count">{review.length}</span>
            </h2>
            <span className="pr-section-meta">Your next decisions</span>
          </div>
          <div className="pr-attention-items">
            {review.slice(0, 2).map((c) => (
              <div className="pr-attention-row" key={c.id}>
                <span
                  className={`pr-attention-icon ${c.status === "paused" ? "pr-attention-budget" : ""}`}
                >
                  {c.status === "paused" ? (
                    <Coins size={20} />
                  ) : (
                    <ShieldCheck size={20} />
                  )}
                </span>
                <div>
                  <strong>
                    {c.status === "paused"
                      ? "A small budget decision"
                      : "A promising candidate to review"}
                  </strong>
                  <p>
                    <button onClick={() => onNavigate("campaigns", c.id)}>
                      {c.name}
                    </button>
                    <span>·</span>
                    {c.status === "paused"
                      ? `${money(c.spentUsd)} of ${money(c.budgetUsd)} used`
                      : `${c.bestScore.toFixed(1)}% success · +${(c.bestScore - c.baselineScore).toFixed(1)} pp from baseline`}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    c.status === "paused"
                      ? onBudget(c)
                      : onNavigate("campaigns", c.id)
                  }
                >
                  {c.status === "paused" ? "Adjust budget" : "Review candidate"}
                  <ArrowRight size={13} />
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}
      <div className="pr-overview-columns">
        <section className="pr-panel pr-campaign-panel">
          <div className="pr-panel-header">
            <div>
              <h2>
                Campaigns <span className="pr-count">{campaigns.length}</span>
              </h2>
              <p>From a useful hypothesis to a better agent.</p>
            </div>
            <button
              className="pr-text-link"
              onClick={() => onNavigate("campaigns")}
            >
              Open workspace <ArrowUpRight size={14} />
            </button>
          </div>
          <div className="pr-campaign-filters">
            <div className="pr-filter-tabs">
              {["All campaigns", "Active", "Needs review"].map((f) => (
                <button
                  key={f}
                  className={filter === f ? "is-active" : ""}
                  onClick={() => setFilter(f)}
                >
                  {f}
                  {f === "Active" && <small>{active.length}</small>}
                </button>
              ))}
            </div>
            <label className="pr-filter-search">
              <MagnifyingGlass size={15} />
              <input
                aria-label="Filter campaigns"
                placeholder="Filter…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </div>
          <div className="pr-table-scroll">
            <table className="pr-campaign-table">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Progress</th>
                  <th className="pr-align-right">Best score</th>
                  <th className="pr-align-right">Trend</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <button
                        className="pr-campaign-name"
                        onClick={() => onNavigate("campaigns", c.id)}
                      >
                        <span
                          className={`pr-campaign-symbol pr-symbol-${c.status}`}
                        >
                          <Flask size={17} />
                        </span>
                        <span>
                          <strong>{c.name}</strong>
                          <small>{c.project}</small>
                        </span>
                      </button>
                    </td>
                    <td>
                      <Status status={c.status} />
                      <StageStrip campaign={c} />
                    </td>
                    <td className="pr-align-right">
                      <strong className="pr-table-score">
                        {c.candidates.length
                          ? `${c.bestScore.toFixed(1)}%`
                          : "—"}
                      </strong>
                      <small className="pr-score-gain">
                        {c.candidates.length
                          ? `+${(c.bestScore - c.baselineScore).toFixed(1)} pp`
                          : "No baseline yet"}
                      </small>
                    </td>
                    <td className="pr-align-right">
                      <Sparkline
                        values={c.candidates.map((x) => x.score)}
                        color={c.status === "completed" ? "#508477" : "#dc7847"}
                      />
                    </td>
                    <td>
                      <button
                        className="pr-icon-button"
                        aria-label={`Open ${c.name}`}
                        onClick={() => onNavigate("campaigns", c.id)}
                      >
                        <ArrowUpRight size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!visible.length && (
              <div className="pr-table-empty">
                <Flask size={25} />
                <strong>No campaigns in this view</strong>
                <p>Try another filter or start with a new hypothesis.</p>
                <Button size="sm" variant="secondary" onClick={onCreate}>
                  New campaign
                </Button>
              </div>
            )}
          </div>
          <div className="pr-table-footer">
            <span>
              {visible.length} campaigns · all scores are sample development
              results
            </span>
            <button onClick={onCreate}>
              <Plus size={12} />
              New campaign
            </button>
          </div>
        </section>
        <section className="pr-panel pr-activity-panel">
          <div className="pr-panel-header">
            <div>
              <h2>Research activity</h2>
              <p>The latest from your lab.</p>
            </div>
            <span className="pr-live-dot" />
          </div>
          <ActivityList
            events={events}
            onOpen={(id) => onNavigate("campaigns", id)}
          />
          <button
            className="pr-activity-footer"
            onClick={() => onNavigate("traces")}
          >
            Explore runs & traces <ArrowRight size={14} />
          </button>
        </section>
      </div>
      <section className="pr-suites-section">
        <div className="pr-section-heading">
          <div>
            <h2>Your evaluation foundation</h2>
            <p>Versioned cases. Clear rubrics. Independent confirmation.</p>
          </div>
          <button className="pr-text-link" onClick={() => onNavigate("suites")}>
            Browse all suites <ArrowUpRight size={14} />
          </button>
        </div>
        <div className="pr-suite-preview-grid">
          {suites.slice(0, 3).map((suite, i) => (
            <button
              key={suite.id}
              className="pr-suite-preview"
              onClick={() => onNavigate("suites", suite.id)}
            >
              <div className="pr-suite-preview-top">
                <span className={`pr-suite-symbol pr-suite-symbol-${i}`}>
                  <Stack size={18} />
                </span>
                <span>{suite.version}</span>
                <ArrowUpRight size={15} />
              </div>
              <strong>{suite.name}</strong>
              <p>{suite.description}</p>
              <div className="pr-suite-split">
                <span
                  style={{
                    width: `${(suite.developmentCount / suite.caseCount) * 100}%`,
                  }}
                />
                <span
                  style={{
                    width: `${(suite.selectionCount / suite.caseCount) * 100}%`,
                  }}
                />
                <span
                  style={{
                    width: `${(suite.confirmationCount / suite.caseCount) * 100}%`,
                  }}
                />
              </div>
              <div className="pr-suite-preview-bottom">
                <span>{suite.caseCount} cases</span>
                <span>
                  <ShieldCheck size={12} />
                  {suite.confirmationCount} sealed
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>
      <div className="pr-workspace-footnote">
        <span className="pr-footnote-mark">
          <Lightning size={15} />
        </span>
        <p>
          Progress is a trail of good experiments. Open a campaign to see the
          hypotheses, tradeoffs, and evidence behind each improvement.
        </p>
      </div>
    </div>
  );
}
function Metric({
  label,
  value,
  caption,
  icon,
  trend,
}: {
  label: string;
  value: string;
  caption: string;
  icon: ReactNode;
  trend: ReactNode;
}) {
  return (
    <section className="pr-metric">
      <div className="pr-metric-label">
        <span>{label}</span>
        {icon}
      </div>
      <strong className="pr-metric-value">{value}</strong>
      <p>{caption}</p>
      <div className="pr-metric-trend">{trend}</div>
    </section>
  );
}

function CampaignWizard({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (c: Campaign) => void;
}) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [objective, setObjective] = useState("");
  const [project, setProject] = useState("Developer experience");
  const [repository, setRepository] = useState("gmackie/atlas");
  const [suiteId, setSuiteId] = useState(seedSuites[0].id);
  const [strategy, setStrategy] = useState("GEPA");
  const [model, setModel] = useState("Workspace balanced");
  const [budget, setBudget] = useState("20");
  const [trials, setTrials] = useState("20");
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) {
      setStep(0);
      setName("");
      setObjective("");
      setError("");
    }
  }, [open]);
  const suite = seedSuites.find((s) => s.id === suiteId) ?? seedSuites[0];
  const next = () => {
    if (step === 0 && (!name.trim() || !objective.trim())) {
      setError("Give the campaign a name and an objective before continuing.");
      return;
    }
    if (
      step === 2 &&
      (!Number.isFinite(Number(budget)) ||
        Number(budget) < 1 ||
        Number(budget) > 1000 ||
        !Number.isInteger(Number(trials)) ||
        Number(trials) < 2 ||
        Number(trials) > 100)
    ) {
      setError(
        "Use a budget from $1 to $1,000 and a whole-number trial limit from 2 to 100.",
      );
      return;
    }
    setError("");
    setStep((s) => Math.min(3, s + 1));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step < 3) {
      next();
      return;
    }
    const id = `campaign-${crypto.randomUUID().slice(0, 8)}`;
    onCreated({
      id,
      name: name.trim(),
      description: objective.trim(),
      objective: objective.trim(),
      project,
      repository: repository.trim() || "Unassigned repository",
      branch: `research/${id}`,
      owner: "Graham Mackie",
      model,
      strategy,
      suiteId,
      status: "draft",
      trialLimit: Number(trials),
      budgetUsd: Number(budget),
      spentUsd: 0,
      baselineScore: 0,
      bestScore: 0,
      targetScore: 94,
      candidates: [],
      stages: stagesForStatus("draft"),
      lastActivity: "Just now",
      startedAt: new Date().toISOString(),
      elapsed: "Not started",
      confirmationStatus: "not_requested",
      events: [
        {
          id: `${id}-created`,
          campaignId: id,
          title: "Campaign draft created",
          detail: "Objective and search configuration saved in this browser.",
          time: "Just now",
          tone: "info",
          type: "system",
        },
      ],
      tags: [project, strategy],
    });
  };
  return (
    <Dialog.Root open={open} onOpenChange={(value) => !value && onClose()}>
      <Dialog className="pr-dialog pr-wizard">
        <ModalHeading
          title="Start with a good question."
          eyebrow="NEW CAMPAIGN"
          onClose={onClose}
        />
        <Dialog.Description>
          Turn a hypothesis into a bounded, measurable experiment.
        </Dialog.Description>
        <ol className="pr-wizard-steps">
          {["Objective", "Evaluation", "Search & budget", "Review"].map(
            (label, i) => (
              <li
                key={label}
                className={
                  i === step ? "is-current" : i < step ? "is-done" : ""
                }
              >
                <span>{i < step ? <Check size={12} /> : i + 1}</span>
                {label}
              </li>
            ),
          )}
        </ol>
        <form onSubmit={submit}>
          <div className="pr-wizard-body">
            {step === 0 && (
              <>
                <Input
                  label="Campaign name"
                  placeholder="e.g. Better repository navigation"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={90}
                  autoFocus
                />
                <label className="pr-field">
                  What should get better?
                  <textarea
                    value={objective}
                    onChange={(e) => setObjective(e.target.value)}
                    maxLength={1200}
                    placeholder="Describe the behavior to improve, and what a successful outcome looks like."
                    rows={3}
                  />
                </label>
                <div className="pr-form-columns">
                  <label className="pr-field">
                    Project
                    <select
                      value={project}
                      onChange={(e) => setProject(e.target.value)}
                    >
                      {[
                        "Developer experience",
                        "Agent experience",
                        "Engineering systems",
                        "Customer experience",
                      ].map((p) => (
                        <option key={p}>{p}</option>
                      ))}
                    </select>
                  </label>
                  <Input
                    label="Source repository"
                    value={repository}
                    onChange={(e) => setRepository(e.target.value)}
                    placeholder="owner/repository"
                  />
                </div>
              </>
            )}
            {step === 1 && (
              <>
                <div className="pr-form-section-heading">
                  <h3>Choose the evaluation suite</h3>
                  <p>
                    Each version fixes the cases, splits, and scoring rubric for
                    this campaign.
                  </p>
                </div>
                <div className="pr-suite-options">
                  {seedSuites.map((s) => (
                    <label
                      key={s.id}
                      className={suiteId === s.id ? "is-selected" : ""}
                    >
                      <input
                        type="radio"
                        name="suite"
                        value={s.id}
                        checked={suiteId === s.id}
                        onChange={() => setSuiteId(s.id)}
                      />
                      <span>
                        <strong>
                          {s.name}
                          <small>{s.version}</small>
                        </strong>
                        <p>{s.description}</p>
                        <small>
                          {s.developmentCount} development · {s.selectionCount}{" "}
                          selection · {s.confirmationCount} confirmation
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
                <div className="pr-inline-note pr-note-small">
                  <ShieldCheck size={17} />
                  <p>
                    Confirmation cases remain sealed from the search process.
                  </p>
                </div>
              </>
            )}
            {step === 2 && (
              <>
                <div className="pr-form-section-heading">
                  <h3>How should the search run?</h3>
                  <p>
                    Choose a strategy and set the boundaries before the first
                    trial.
                  </p>
                </div>
                <div className="pr-strategy-options">
                  {[
                    {
                      name: "GEPA",
                      description:
                        "Reflect on failures and propose focused mutations.",
                    },
                    {
                      name: "Bounded search",
                      description:
                        "Explore an explicit set of policy or configuration changes.",
                    },
                    {
                      name: "Prompt search",
                      description:
                        "Compare instruction variants against a fixed baseline.",
                    },
                  ].map((s) => (
                    <label
                      key={s.name}
                      className={strategy === s.name ? "is-selected" : ""}
                    >
                      <input
                        type="radio"
                        name="strategy"
                        checked={strategy === s.name}
                        onChange={() => setStrategy(s.name)}
                      />
                      <span>
                        <strong>{s.name}</strong>
                        <small>{s.description}</small>
                      </span>
                    </label>
                  ))}
                </div>
                <label className="pr-field">
                  Model configuration
                  <select
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  >
                    <option>Workspace balanced</option>
                    <option>Workspace fast</option>
                    <option>Workspace reasoning</option>
                  </select>
                </label>
                <div className="pr-form-columns">
                  <Input
                    label="Total budget (USD)"
                    type="number"
                    value={budget}
                    min={1}
                    max={1000}
                    onChange={(e) => setBudget(e.target.value)}
                  />
                  <Input
                    label="Maximum trials"
                    type="number"
                    value={trials}
                    min={2}
                    max={100}
                    step={1}
                    onChange={(e) => setTrials(e.target.value)}
                  />
                </div>
                <p className="pr-field-hint">
                  The prototype simulates costs. These limits do not authorize
                  provider spending.
                </p>
              </>
            )}
            {step === 3 && (
              <>
                <div className="pr-wizard-review-title">
                  <span>
                    <Flask size={23} />
                  </span>
                  <div>
                    <h3>{name}</h3>
                    <p>{project}</p>
                  </div>
                </div>
                <p className="pr-review-objective">{objective}</p>
                <div className="pr-review-block">
                  <span>Evaluation suite</span>
                  <strong>
                    {suite.name} · {suite.version}
                  </strong>
                  <span>Search strategy</span>
                  <strong>{strategy}</strong>
                  <span>Model</span>
                  <strong>{model}</strong>
                  <span>Limits</span>
                  <strong>
                    {trials} trials · {money(Number(budget))}
                  </strong>
                  <span>Source</span>
                  <strong>{repository || "Unassigned"}</strong>
                </div>
                <div className="pr-inline-note">
                  <strong>Ready to create a local draft</strong>
                  <p>
                    You can inspect and start a simulated run from the campaign
                    workspace. No external services are contacted.
                  </p>
                </div>
              </>
            )}
            {error && (
              <p className="pr-form-error" role="alert">
                {error}
              </p>
            )}
          </div>
          <div className="pr-modal-actions pr-wizard-actions">
            <span>Step {step + 1} of 4</span>
            {step > 0 ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setStep((s) => s - 1);
                  setError("");
                }}
              >
                <CaretLeft size={14} />
                Back
              </Button>
            ) : (
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
            )}
            <Button type="submit">
              {step === 3 ? "Create campaign" : "Continue"}
              <ArrowRight size={14} />
            </Button>
          </div>
        </form>
      </Dialog>
    </Dialog.Root>
  );
}
