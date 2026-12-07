import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Dialog } from "@cloudflare/kumo/components/dialog";
import {
  ArrowLeft,
  ArrowSquareOut,
  ArrowRight,
  ArrowsClockwise,
  Brain,
  BracketsCurly,
  CaretDown,
  CaretRight,
  Check,
  CheckCircle,
  Clock,
  Copy,
  Database,
  DownloadSimple,
  FloppyDisk,
  Flask,
  GearSix,
  GitBranch,
  Lightning,
  ListChecks,
  LockKey,
  PencilSimple,
  PlugsConnected,
  RocketLaunch,
  ShieldCheck,
  Sparkle,
  Stack,
  TerminalWindow,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import type { ConnectionData, EvalSuite, RunTrace, SuiteCase } from "./types";
import "./research.css";

type Toast = (message: string) => void;
type Tone = "neutral" | "green" | "orange" | "red" | "purple" | "blue";
const day = (value: string) =>
  Number.isNaN(Date.parse(value))
    ? value.split(",")[0]
    : new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "America/Detroit",
      }).format(new Date(value));
const time = (value: string) =>
  Number.isNaN(Date.parse(value))
    ? value
    : new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/Detroit",
      }).format(new Date(value));
const duration = (value: number) =>
  value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(1)} s`;
const money = (value: number) => `$${value.toFixed(value < 0.01 ? 4 : 2)}`;
function readSaved<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function savePreview(
  key: string,
  value: unknown,
  onToast: Toast,
  message: string,
) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    onToast(message);
  } catch {
    onToast("Updated for this session. Browser storage is unavailable.");
  }
}
function Pill({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: Tone;
}) {
  return <span className={`rp-pill rp-pill-${tone}`}>{children}</span>;
}
function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rp-empty">
      <Database size={27} />
      <strong>{title}</strong>
      {children}
    </div>
  );
}
function Close({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      shape="square"
      onClick={onClick}
      aria-label={label}
    >
      <X size={17} />
    </Button>
  );
}
function exportJson(name: string, value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface SuiteDraft {
  name: string;
  description: string;
  cases: Record<string, { input: string; expected: string }>;
}
export function SuitesPage({
  suites,
  initialSuiteId,
  onToast,
}: {
  suites: EvalSuite[];
  initialSuiteId?: string;
  onToast: Toast;
}) {
  const requestedSuiteId = suites.find(
    (suite) => suite.id === initialSuiteId,
  )?.id;
  const [query, setQuery] = useState("");
  const [split, setSplit] = useState("all");
  const [selectedId, setSelectedId] = useState(
    requestedSuiteId ?? suites[0]?.id,
  );
  const [detailVisible, setDetailVisible] = useState(Boolean(requestedSuiteId));
  useEffect(() => {
    setDetailVisible(Boolean(requestedSuiteId));
    if (requestedSuiteId) {
      setSelectedId(requestedSuiteId);
      setQuery("");
      setSplit("all");
    }
  }, [requestedSuiteId]);
  const [tab, setTab] = useState<"cases" | "coverage" | "rubric">("cases");
  const [drafts, setDrafts] = useState<Record<string, SuiteDraft>>(() =>
    readSaved("autoresearch.prototype.suites.v1", {}),
  );
  const [caseToInspect, setCaseToInspect] = useState<SuiteCase | null>(null);
  const [caseInput, setCaseInput] = useState("");
  const [caseExpected, setCaseExpected] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const selected = suites.find((s) => s.id === selectedId) ?? suites[0];
  const filtered = suites.filter((s) =>
    `${drafts[s.id]?.name ?? s.name} ${s.description} ${s.evaluator}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const suiteName = (suite: EvalSuite) => drafts[suite.id]?.name ?? suite.name;
  const cases =
    selected?.cases.filter((item) => split === "all" || item.split === split) ??
    [];
  function inspectCase(item: SuiteCase) {
    const draft = selected && drafts[selected.id]?.cases[item.id];
    setCaseToInspect(item);
    setCaseInput(
      item.split === "confirmation" ? "" : (draft?.input ?? item.input),
    );
    setCaseExpected(
      item.split === "confirmation"
        ? ""
        : (draft?.expected ?? item.expected ?? ""),
    );
  }
  function saveCase(event: FormEvent) {
    event.preventDefault();
    if (!selected || !caseToInspect || caseToInspect.split === "confirmation")
      return;
    const existing = drafts[selected.id] ?? {
      name: selected.name,
      description: selected.description,
      cases: {},
    };
    const next = {
      ...drafts,
      [selected.id]: {
        ...existing,
        cases: {
          ...existing.cases,
          [caseToInspect.id]: { input: caseInput, expected: caseExpected },
        },
      },
    };
    setDrafts(next);
    savePreview(
      "autoresearch.prototype.suites.v1",
      next,
      onToast,
      "Case saved in a local draft revision. Sealed campaign inputs are unchanged.",
    );
    setCaseToInspect(null);
  }
  function saveSuite(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    const next = {
      ...drafts,
      [selected.id]: {
        name: editName.trim(),
        description: editDescription.trim(),
        cases: drafts[selected.id]?.cases ?? {},
      },
    };
    setDrafts(next);
    savePreview(
      "autoresearch.prototype.suites.v1",
      next,
      onToast,
      "Suite revision saved as a local prototype draft.",
    );
    setEditOpen(false);
  }
  function exportSuite() {
    if (!selected) return;
    exportJson(`${selected.id}-preview-manifest.json`, {
      mode: "prototype",
      id: selected.id,
      name: suiteName(selected),
      version: selected.version,
      sourceDigest: selected.digest,
      evaluator: selected.evaluator,
      caseCount: selected.caseCount,
      cases: selected.cases.map((c) =>
        c.split === "confirmation"
          ? { id: c.id, split: c.split, slice: c.slice, sealed: true }
          : { ...c, ...drafts[selected.id]?.cases[c.id] },
      ),
      draft: !!drafts[selected.id],
    });
    onToast(
      "Sample suite manifest downloaded. Confirmation case content stays sealed.",
    );
  }
  return (
    <section className="rp-page">
      <div className="rp-header">
        <div>
          <div className="rp-eyebrow">MEASUREMENT</div>
          <h1>Eval suites</h1>
          <p>
            Define what good looks like. Keep your cases, graders, and
            evaluation splits together.
          </p>
        </div>
        <div className="rp-header-actions">
          <Button
            variant="secondary"
            size="sm"
            onClick={exportSuite}
            disabled={!selected}
          >
            <DownloadSimple size={15} /> Export manifest
          </Button>
        </div>
      </div>
      <div className="rp-toolbar">
        <div className="rp-search">
          <Input
            aria-label="Search eval suites"
            placeholder="Search suites or evaluators…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <span className="rp-toolbar-count">
          {suites.length} suites · versioned sample data
        </span>
      </div>
      <div
        className={`rp-master-detail ${detailVisible && selected ? "rp-detail-visible" : ""}`}
      >
        <div className="rp-master" aria-label="Eval suites">
          {filtered.map((suite) => (
            <button
              type="button"
              className="rp-master-card"
              key={suite.id}
              aria-pressed={selected?.id === suite.id}
              onClick={() => {
                setSelectedId(suite.id);
                setDetailVisible(true);
                setSplit("all");
              }}
            >
              <div className="rp-master-heading">
                <strong>{suiteName(suite)}</strong>
                <Pill>{suite.version}</Pill>
              </div>
              <p>
                {suite.caseCount} cases · {suite.slices.length} behavior slices
              </p>
              <div
                className="rp-split-bar"
                role="img"
                aria-label={`${suite.developmentCount} development, ${suite.selectionCount} selection, ${suite.confirmationCount} confirmation cases`}
              >
                <span
                  className="rp-split-dev"
                  style={{
                    width: `${(suite.developmentCount / suite.caseCount) * 100}%`,
                  }}
                />
                <span
                  className="rp-split-selection"
                  style={{
                    width: `${(suite.selectionCount / suite.caseCount) * 100}%`,
                  }}
                />
                <span
                  className="rp-split-confirm"
                  style={{
                    width: `${(suite.confirmationCount / suite.caseCount) * 100}%`,
                  }}
                />
              </div>
              <div className="rp-master-footer">
                <span>{suite.evaluator}</span>
                <span>
                  {drafts[suite.id] ? "Draft revision" : day(suite.updatedAt)}
                </span>
              </div>
            </button>
          ))}
          {filtered.length === 0 && (
            <Empty title="No matching suites">
              Try a different suite name or evaluator.
            </Empty>
          )}
        </div>
        {selected && (
          <div className="rp-panel">
            <div className="rp-panel-heading">
              <div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="rp-back"
                  onClick={() => setDetailVisible(false)}
                >
                  <ArrowLeft size={14} /> All suites
                </Button>
                <div className="rp-eyebrow">EVALUATION SUITE</div>
                <h2>{suiteName(selected)}</h2>
                <p>
                  {drafts[selected.id]?.description ?? selected.description}
                </p>
                <div className="rp-panel-meta">
                  <Pill tone="orange">Sample suite</Pill>
                  <span>{selected.version}</span>
                  <span>·</span>
                  <span>{selected.owner}</span>
                  {drafts[selected.id] && (
                    <Pill tone="purple">Draft revision</Pill>
                  )}
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditName(suiteName(selected));
                  setEditDescription(
                    drafts[selected.id]?.description ?? selected.description,
                  );
                  setEditOpen(true);
                }}
              >
                <PencilSimple size={14} /> Edit
              </Button>
            </div>
            <div className="rp-stats">
              <div className="rp-stat">
                <span>Total cases</span>
                <strong>{selected.caseCount}</strong>
              </div>
              <div className="rp-stat">
                <span>Development</span>
                <strong>
                  {selected.developmentCount}
                  <small>cases</small>
                </strong>
              </div>
              <div className="rp-stat">
                <span>Selection</span>
                <strong>
                  {selected.selectionCount}
                  <small>cases</small>
                </strong>
              </div>
              <div className="rp-stat">
                <span>Confirmation</span>
                <strong>
                  {selected.confirmationCount}
                  <small>sealed</small>
                </strong>
              </div>
            </div>
            <div className="rp-tabbar" role="tablist" aria-label="Suite detail">
              {(
                [
                  ["cases", "Cases"],
                  ["coverage", "Slice coverage"],
                  ["rubric", "Grader & rubric"],
                ] as const
              ).map(([id, label]) => (
                <button
                  className="rp-tab"
                  role="tab"
                  aria-selected={tab === id}
                  id={`rp-suite-tab-${id}`}
                  aria-controls="rp-suite-panel"
                  tabIndex={tab === id ? 0 : -1}
                  key={id}
                  onClick={() => setTab(id)}
                  onKeyDown={(event) => {
                    const tabs = ["cases", "coverage", "rubric"] as const;
                    const index = tabs.indexOf(id);
                    const nextIndex =
                      event.key === "ArrowRight"
                        ? (index + 1) % 3
                        : event.key === "ArrowLeft"
                          ? (index + 2) % 3
                          : event.key === "Home"
                            ? 0
                            : event.key === "End"
                              ? 2
                              : null;
                    if (nextIndex !== null) {
                      event.preventDefault();
                      const next = tabs[nextIndex];
                      setTab(next);
                      document.getElementById(`rp-suite-tab-${next}`)?.focus();
                    }
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div
              className="rp-panel-body"
              role="tabpanel"
              id="rp-suite-panel"
              aria-labelledby={`rp-suite-tab-${tab}`}
            >
              {tab === "cases" && (
                <>
                  <div className="rp-section-heading">
                    <div>
                      <h3>Representative cases</h3>
                      <span>{cases.length} examples from the sample suite</span>
                    </div>
                    <select
                      className="rp-select"
                      aria-label="Filter cases by split"
                      value={split}
                      onChange={(e) => setSplit(e.target.value)}
                    >
                      <option value="all">All splits</option>
                      <option value="development">Development</option>
                      <option value="selection">Selection</option>
                      <option value="confirmation">Confirmation</option>
                    </select>
                  </div>
                  <div className="rp-table-wrap">
                    <table className="rp-table">
                      <thead>
                        <tr>
                          <th>Case</th>
                          <th>Slice</th>
                          <th>Split</th>
                          <th>Weight</th>
                          <th>
                            <span className="sr-only">Inspect</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {cases.map((item) => (
                          <tr key={item.id}>
                            <td>
                              <button
                                className="rp-case-name"
                                onClick={() => inspectCase(item)}
                              >
                                {item.name}
                                <small>
                                  {item.id}
                                  {drafts[selected.id]?.cases[item.id]
                                    ? " · local draft"
                                    : ""}
                                </small>
                              </button>
                            </td>
                            <td>{item.slice}</td>
                            <td>
                              <Pill
                                tone={
                                  item.split === "development"
                                    ? "orange"
                                    : item.split === "selection"
                                      ? "green"
                                      : "neutral"
                                }
                              >
                                {item.split === "confirmation" && (
                                  <LockKey size={10} />
                                )}
                                {item.split.charAt(0).toUpperCase() +
                                  item.split.slice(1)}
                              </Pill>
                            </td>
                            <td>{item.weight}×</td>
                            <td>
                              <button
                                className="rp-case-link"
                                aria-label={`Inspect ${item.name}`}
                                onClick={() => inspectCase(item)}
                              >
                                <ArrowRight size={14} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {cases.length === 0 && (
                      <Empty title="No examples in this split">
                        Choose another split to inspect its sample cases.
                      </Empty>
                    )}
                  </div>
                  <div className="rp-lock-note">
                    <LockKey size={15} />
                    <span>
                      Confirmation cases stay outside the search loop. Their
                      inputs, expected answers, and grader details are
                      unavailable to the optimizer.
                    </span>
                  </div>
                </>
              )}
              {tab === "coverage" && (
                <>
                  <div className="rp-section-heading">
                    <h3>Behavior coverage</h3>
                    <span>Sample incumbent pass rate</span>
                  </div>
                  <div className="rp-coverage">
                    {selected.slices.map((slice) => (
                      <div className="rp-coverage-row" key={slice.name}>
                        <span>
                          {slice.name}
                          <small
                            style={{
                              display: "block",
                              fontSize: 11,
                              color: "#647185",
                              marginTop: 4,
                            }}
                          >
                            {slice.count} cases
                          </small>
                        </span>
                        <div
                          className="rp-coverage-track"
                          role="img"
                          aria-label={`${slice.name}: ${slice.passRate}% pass rate`}
                        >
                          <span
                            style={{
                              width: `${slice.passRate}%`,
                              background:
                                slice.passRate < 70 ? "#d49b6b" : undefined,
                            }}
                          />
                        </div>
                        <strong>{slice.passRate}%</strong>
                      </div>
                    ))}
                  </div>
                  <div className="rp-lock-note">
                    <ListChecks size={15} />
                    <span>
                      Coverage shows where the sample suite exercises behavior.
                      Confirmation results are excluded from this development
                      view.
                    </span>
                  </div>
                </>
              )}
              {tab === "rubric" && (
                <>
                  <div className="rp-section-heading">
                    <h3>{selected.evaluator}</h3>
                    <Pill tone="green">
                      <LockKey size={10} /> Version pinned
                    </Pill>
                  </div>
                  <div className="rp-rubric">
                    {[
                      {
                        name: "Task outcome",
                        detail:
                          "The result resolves the requested task and matches the expected structured outcome.",
                        weight: "60%",
                      },
                      {
                        name: "Evidence & grounding",
                        detail:
                          "Claims are supported by retrieved evidence. Missing, ambiguous, and denied states remain distinct.",
                        weight: "25%",
                      },
                      {
                        name: "Tool discipline",
                        detail:
                          "The agent uses allowed tools, honors result limits, and avoids unnecessary calls.",
                        weight: "15%",
                      },
                    ].map((rule, index) => (
                      <div className="rp-rubric-item" key={rule.name}>
                        <span className="rp-rubric-number">{index + 1}</span>
                        <div>
                          <strong>{rule.name}</strong>
                          <p>{rule.detail}</p>
                        </div>
                        <span className="rp-rubric-weight">{rule.weight}</span>
                      </div>
                    ))}
                  </div>
                  <label className="rp-modal-label">
                    Sealed suite identity
                  </label>
                  <div className="rp-inline">
                    <code
                      style={{
                        overflowWrap: "anywhere",
                        minWidth: 0,
                        fontSize: 11,
                        color: "#647185",
                      }}
                    >
                      {selected.digest}
                    </code>
                    <Button
                      variant="ghost"
                      size="sm"
                      shape="square"
                      aria-label="Copy suite digest"
                      onClick={() => {
                        if (!navigator.clipboard?.writeText) {
                          onToast(
                            "Clipboard unavailable. The digest is displayed above.",
                          );
                          return;
                        }
                        void navigator.clipboard
                          .writeText(selected.digest)
                          .then(
                            () => onToast("Suite digest copied."),
                            () =>
                              onToast(
                                "Clipboard unavailable. The digest is displayed above.",
                              ),
                          );
                      }}
                    >
                      <Copy size={14} />
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      <Dialog.Root
        open={caseToInspect !== null}
        onOpenChange={(open) => {
          if (!open) setCaseToInspect(null);
        }}
      >
        <Dialog className="rp-modal">
          <div className="rp-modal-heading">
            <div>
              <div className="rp-eyebrow">SAMPLE EVALUATION CASE</div>
              <Dialog.Title>{caseToInspect?.name}</Dialog.Title>
            </div>
            <Close label="Close case" onClick={() => setCaseToInspect(null)} />
          </div>
          <Dialog.Description className="rp-modal-description">
            {caseToInspect?.id} · {caseToInspect?.slice} ·{" "}
            {caseToInspect?.split}
          </Dialog.Description>
          {caseToInspect?.split === "confirmation" ? (
            <div className="rp-sealed">
              <LockKey size={30} />
              <strong>Held for independent confirmation</strong>
              <p>
                The optimizer can see that this case exists, but cannot read its
                input, expected result, or private grader. Only Verify can
                evaluate the sealed case.
              </p>
            </div>
          ) : (
            <form onSubmit={saveCase}>
              <label className="rp-modal-label" htmlFor="rp-case-input">
                Input
              </label>
              <textarea
                id="rp-case-input"
                value={caseInput}
                onChange={(e) => setCaseInput(e.target.value)}
                required
              />
              <label className="rp-modal-label" htmlFor="rp-case-expected">
                Expected outcome
              </label>
              <textarea
                id="rp-case-expected"
                value={caseExpected}
                onChange={(e) => setCaseExpected(e.target.value)}
                required
              />
              <label className="rp-modal-label">Development rubric</label>
              <p style={{ fontSize: 12, lineHeight: 1.8, color: "#647185" }}>
                {caseToInspect?.rubric}
              </p>
              <div className="rp-lock-note">
                <GitBranch size={15} />
                <span>
                  Edits create a local prototype draft. They do not change a
                  sealed campaign or call the live evaluator.
                </span>
              </div>
              <div className="rp-modal-actions">
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => setCaseToInspect(null)}
                >
                  Cancel
                </Button>
                <Button type="submit">
                  <FloppyDisk size={15} /> Save draft case
                </Button>
              </div>
            </form>
          )}
        </Dialog>
      </Dialog.Root>
      <Dialog.Root open={editOpen} onOpenChange={setEditOpen}>
        <Dialog className="rp-modal">
          <div className="rp-modal-heading">
            <Dialog.Title>Draft a suite revision</Dialog.Title>
            <Close
              label="Close suite editor"
              onClick={() => setEditOpen(false)}
            />
          </div>
          <Dialog.Description className="rp-modal-description">
            Update the sample suite’s name and objective. This revision stays in
            this browser; existing campaign contracts stay sealed.
          </Dialog.Description>
          <form onSubmit={saveSuite}>
            <div className="rp-modal-form">
              <Input
                label="Suite name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                maxLength={100}
                required
              />
              <label>
                <span className="rp-modal-label">Objective</span>
                <textarea
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  maxLength={400}
                  required
                />
              </label>
            </div>
            <div className="rp-modal-actions">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setEditOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Save draft revision</Button>
            </div>
          </form>
        </Dialog>
      </Dialog.Root>
    </section>
  );
}

export function TracesPage({
  runs,
  initialCampaignId,
  onOpenCampaign,
  onToast,
}: {
  runs: RunTrace[];
  initialCampaignId?: string;
  onOpenCampaign: (id: string) => void;
  onToast: Toast;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [campaignId, setCampaignId] = useState(initialCampaignId ?? "all");
  const [selectedId, setSelectedId] = useState(
    runs.find((r) => !initialCampaignId || r.campaignId === initialCampaignId)
      ?.id,
  );
  const [detailVisible, setDetailVisible] = useState(false);
  const [openSteps, setOpenSteps] = useState<string[]>([]);
  const [replayOpen, setReplayOpen] = useState(false);
  useEffect(() => {
    setCampaignId(initialCampaignId ?? "all");
  }, [initialCampaignId]);
  const filtered = runs.filter(
    (run) =>
      (status === "all" || run.status === status) &&
      (campaignId === "all" || run.campaignId === campaignId) &&
      `${run.campaignName} ${run.id} ${run.model} ${run.candidateId}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const selected = filtered.find((run) => run.id === selectedId) ?? filtered[0];
  const campaigns = [
    ...new Map(runs.map((r) => [r.campaignId, r.campaignName])).entries(),
  ];
  const statusTone = (value: RunTrace["status"]): Tone =>
    value === "failed"
      ? "red"
      : value === "running"
        ? "orange"
        : value === "completed"
          ? "green"
          : "neutral";
  const iconForStep = (type: string) =>
    type === "model" ? (
      <Brain size={12} />
    ) : type === "tool" ? (
      <TerminalWindow size={12} />
    ) : type === "grader" ? (
      <ListChecks size={12} />
    ) : (
      <Check size={12} />
    );
  function exportTrace() {
    if (!selected) return;
    exportJson(`${selected.id}-sample-trace.json`, {
      mode: "prototype",
      ...selected,
    });
    onToast(
      "Sample trace downloaded. No private confirmation data is included.",
    );
  }
  return (
    <section className="rp-page">
      <div className="rp-header">
        <div>
          <div className="rp-eyebrow">OBSERVABILITY</div>
          <h1>Runs & traces</h1>
          <p>
            Follow each evaluation from the first tool call to the final score.
            Understand the work behind a result.
          </p>
        </div>
        <div className="rp-header-actions">
          <Button
            variant="secondary"
            size="sm"
            disabled={!selected}
            onClick={exportTrace}
          >
            <DownloadSimple size={15} /> Export trace
          </Button>
        </div>
      </div>
      <div className="rp-toolbar">
        <div className="rp-search">
          <Input
            aria-label="Search runs"
            placeholder="Search runs, candidates, or models…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="rp-select"
          aria-label="Filter runs by campaign"
          value={campaignId}
          onChange={(e) => setCampaignId(e.target.value)}
        >
          <option value="all">All campaigns</option>
          {campaigns.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select
          className="rp-select"
          aria-label="Filter runs by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="all">All statuses</option>
          <option value="completed">Completed</option>
          <option value="running">Running</option>
          <option value="failed">Failed</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <span className="rp-toolbar-count">{filtered.length} sample runs</span>
      </div>
      <div
        className={`rp-master-detail ${detailVisible && selected ? "rp-detail-visible" : ""}`}
      >
        <div className="rp-master" aria-label="Sample runs">
          {filtered.map((run) => (
            <button
              type="button"
              className="rp-master-card"
              key={run.id}
              aria-pressed={selected?.id === run.id}
              onClick={() => {
                setSelectedId(run.id);
                setDetailVisible(true);
                setOpenSteps([]);
              }}
            >
              <div className="rp-master-heading">
                <strong>{run.campaignName}</strong>
                <Pill tone={statusTone(run.status)}>
                  {run.status === "completed" ? (
                    <CheckCircle size={11} />
                  ) : run.status === "failed" ? (
                    <WarningCircle size={11} />
                  ) : (
                    <Clock size={11} />
                  )}
                  {run.status}
                </Pill>
              </div>
              <p>
                Candidate {String(run.iteration).padStart(2, "0")} · {run.model}
              </p>
              <div className="rp-trace-summary">
                <Clock size={12} />
                <strong>{duration(run.durationMs)}</strong>
                <span>·</span>
                <span>{run.steps.length} steps</span>
                <span>·</span>
                <span>{money(run.costUsd)}</span>
              </div>
              <div className="rp-master-footer">
                <span>{run.id}</span>
                <span>{time(run.startedAt)}</span>
              </div>
            </button>
          ))}
          {filtered.length === 0 && (
            <Empty title="No runs match these filters">
              Try another status or campaign.
            </Empty>
          )}
        </div>
        {selected && (
          <div className="rp-panel">
            <div className="rp-panel-heading">
              <div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="rp-back"
                  onClick={() => setDetailVisible(false)}
                >
                  <ArrowLeft size={14} /> All runs
                </Button>
                <div className="rp-eyebrow">
                  EVALUATION TRACE · {selected.id}
                </div>
                <h2>{selected.campaignName}</h2>
                <div className="rp-panel-meta">
                  <Pill tone={statusTone(selected.status)}>
                    {selected.status}
                  </Pill>
                  <span>
                    Candidate {String(selected.iteration).padStart(2, "0")}
                  </span>
                  <span>·</span>
                  <span>{time(selected.startedAt)}</span>
                  <span>·</span>
                  <span>Sample trace</span>
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onOpenCampaign(selected.campaignId)}
              >
                Campaign <ArrowRight size={13} />
              </Button>
            </div>
            <div className="rp-stats">
              <div className="rp-stat">
                <span>Duration</span>
                <strong>{duration(selected.durationMs)}</strong>
              </div>
              <div className="rp-stat">
                <span>Tokens</span>
                <strong>
                  {(selected.tokens / 1000).toFixed(1)}
                  <small>k</small>
                </strong>
              </div>
              <div className="rp-stat">
                <span>Sample cost</span>
                <strong>{money(selected.costUsd)}</strong>
              </div>
              <div className="rp-stat">
                <span>Steps</span>
                <strong>
                  {selected.steps.length}
                  <small>recorded</small>
                </strong>
              </div>
            </div>
            <div className="rp-panel-body">
              <div className="rp-section-heading">
                <h3>Execution timeline</h3>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setOpenSteps(
                      openSteps.length === selected.steps.length
                        ? []
                        : selected.steps.map((s) => s.id),
                    )
                  }
                >
                  {openSteps.length === selected.steps.length
                    ? "Collapse all"
                    : "Expand all"}
                  <CaretDown size={12} />
                </Button>
              </div>
            </div>
            {selected.status === "failed" && (
              <div className="rp-diagnosis">
                <WarningCircle size={18} />
                <div>
                  <strong>This attempt needs investigation</strong>
                  <p>
                    {selected.result} Inspect the highlighted step before
                    retrying. A retry would be a new physical attempt with its
                    own cost reservation.
                  </p>
                </div>
              </div>
            )}
            <div className="rp-trace-detail">
              {selected.steps.map((step) => {
                const open = openSteps.includes(step.id);
                return (
                  <div className="rp-trace-event" key={step.id}>
                    <span
                      className={`rp-trace-dot ${step.status === "error" ? "rp-trace-dot-error" : step.status === "pending" ? "rp-trace-dot-pending" : step.status === "running" ? "rp-trace-dot-running" : ""}`}
                    >
                      {step.status === "error" ? (
                        <X size={11} />
                      ) : step.status === "pending" ||
                        step.status === "running" ? (
                        <Clock size={11} />
                      ) : (
                        iconForStep(step.type)
                      )}
                    </span>
                    <button
                      className="rp-trace-step-button"
                      aria-expanded={open}
                      onClick={() =>
                        setOpenSteps(
                          open
                            ? openSteps.filter((id) => id !== step.id)
                            : [...openSteps, step.id],
                        )
                      }
                    >
                      <strong>{step.name}</strong>
                      <span className="rp-step-meta">
                        <span>{step.type}</span>
                        {step.status !== "success" && (
                          <Pill
                            tone={
                              step.status === "error"
                                ? "red"
                                : step.status === "running"
                                  ? "orange"
                                  : "neutral"
                            }
                          >
                            {step.status === "pending"
                              ? "Not run"
                              : step.status}
                          </Pill>
                        )}
                        <span>
                          {step.status === "pending"
                            ? "—"
                            : duration(step.durationMs)}
                        </span>
                        {open ? (
                          <CaretDown size={12} />
                        ) : (
                          <CaretRight size={12} />
                        )}
                      </span>
                    </button>
                    {step.message && <p>{step.message}</p>}
                    {open && (
                      <div className="rp-step-data">
                        <div>
                          <h4>Input</h4>
                          <pre className="rp-code">
                            {JSON.stringify(
                              step.input ?? {
                                message:
                                  "No input payload captured for this sample step.",
                              },
                              null,
                              2,
                            )}
                          </pre>
                        </div>
                        <div>
                          <h4>
                            Output
                            {step.tokens
                              ? ` · ${step.tokens.toLocaleString()} tokens`
                              : ""}
                          </h4>
                          <pre className="rp-code">
                            {JSON.stringify(
                              step.status === "pending"
                                ? {
                                    status: "not_executed",
                                    message:
                                      "This step has not run. No output was produced.",
                                  }
                                : (step.output ?? {
                                    status: step.status,
                                    message:
                                      step.message ??
                                      "No output payload captured.",
                                  }),
                              null,
                              2,
                            )}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div
              className="rp-panel-body"
              style={{ borderTop: "1px solid #eef0e8", paddingTop: 15 }}
            >
              <div className="rp-section-heading" style={{ margin: 0 }}>
                <span>{selected.result}</span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setReplayOpen(true)}
                >
                  <ArrowsClockwise size={14} /> Replay setup
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
      <Dialog.Root open={replayOpen} onOpenChange={setReplayOpen}>
        <Dialog className="rp-modal">
          <div className="rp-modal-heading">
            <Dialog.Title>Replay this evaluation</Dialog.Title>
            <Close
              label="Close replay setup"
              onClick={() => setReplayOpen(false)}
            />
          </div>
          <Dialog.Description className="rp-modal-description">
            Preview a fresh attempt using the same candidate, model, and
            evaluation contract. Replaying never overwrites the original
            evidence.
          </Dialog.Description>
          <div className="rp-rubric">
            <div className="rp-rubric-item">
              <span className="rp-rubric-number">
                <GitBranch size={14} />
              </span>
              <div>
                <strong>{selected?.candidateId}</strong>
                <p>The exact candidate revision stays pinned.</p>
              </div>
              <Pill>Same artifact</Pill>
            </div>
            <div className="rp-rubric-item">
              <span className="rp-rubric-number">
                <Brain size={14} />
              </span>
              <div>
                <strong>{selected?.model}</strong>
                <p>
                  Provider execution would require a fresh budget reservation.
                </p>
              </div>
              <Pill tone="orange">Preview only</Pill>
            </div>
          </div>
          <div className="rp-lock-note">
            <Flask size={16} />
            <span>
              This prototype does not call a model, execute a tool, or create a
              live run.
            </span>
          </div>
          <div className="rp-modal-actions">
            <Button variant="secondary" onClick={() => setReplayOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                exportJson(`${selected?.id}-replay-plan.json`, {
                  mode: "prototype",
                  sourceRunId: selected?.id,
                  campaignId: selected?.campaignId,
                  candidateId: selected?.candidateId,
                  model: selected?.model,
                  requestedAction: "new_attempt",
                  executed: false,
                });
                setReplayOpen(false);
                onToast("Replay plan downloaded. No live run was started.");
              }}
            >
              <DownloadSimple size={15} /> Download replay plan
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>
    </section>
  );
}

function ServiceIcon({ id, size = 21 }: { id: string; size?: number }) {
  if (id.includes("braintrust")) return <Brain size={size} />;
  if (id.includes("gepa")) return <Sparkle size={size} />;
  if (id.includes("promptfoo")) return <TerminalWindow size={size} />;
  if (id.includes("verify")) return <ShieldCheck size={size} />;
  if (id.includes("flightdeck")) return <RocketLaunch size={size} />;
  if (id.includes("nathan")) return <LockKey size={size} />;
  if (id.includes("dataflare")) return <Lightning size={size} />;
  return <Stack size={size} />;
}
interface ConnectionPreview {
  fields: Record<string, string>;
  savedAt: string;
}
export function ConnectionsPage({
  connections,
  onToast,
}: {
  connections: ConnectionData[];
  onToast: Toast;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [selected, setSelected] = useState<ConnectionData | null>(null);
  const [mode, setMode] = useState<"setup" | "details">("setup");
  const [saved, setSaved] = useState<Record<string, ConnectionPreview>>(() =>
    readSaved("autoresearch.prototype.connections.v1", {}),
  );
  const [fields, setFields] = useState<Record<string, string>>({});
  const categories = [...new Set(connections.map((c) => c.category))];
  const filtered = connections.filter(
    (c) =>
      (category === "all" || c.category === category) &&
      `${c.name} ${c.description} ${c.category}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  // Credentials are never requested or persisted by this browser-only prototype.
  const setupFields =
    selected?.setupFields.filter(
      (field) =>
        !/secret|token|password|api.?key|credential/i.test(
          `${field.id} ${field.label}`,
        ),
    ) ?? [];
  function open(connection: ConnectionData, nextMode: "setup" | "details") {
    setSelected(connection);
    setMode(nextMode);
    setFields(saved[connection.id]?.fields ?? {});
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    const allowedFields = setupFields.length
      ? Object.fromEntries(
          setupFields.map((field) => [
            field.id,
            (fields[field.id] ?? "").trim(),
          ]),
        )
      : { label: (fields.label ?? "").trim() };
    const next = {
      ...saved,
      [selected.id]: {
        fields: allowedFields,
        savedAt: new Date().toISOString(),
      },
    };
    setSaved(next);
    savePreview(
      "autoresearch.prototype.connections.v1",
      next,
      onToast,
      `${selected.name} setup saved in this browser. No service connection was made.`,
    );
    setSelected(null);
  }
  function clearPreview() {
    if (!selected) return;
    const next = { ...saved };
    delete next[selected.id];
    setSaved(next);
    savePreview(
      "autoresearch.prototype.connections.v1",
      next,
      onToast,
      `${selected.name} local setup cleared.`,
    );
    setSelected(null);
  }
  return (
    <section className="rp-page">
      <div className="rp-header">
        <div>
          <div className="rp-eyebrow">WORKSPACE</div>
          <h1>Connections</h1>
          <p>
            Bring your evaluators, optimizers, and evidence tools into one
            research workflow.
          </p>
        </div>
      </div>
      <div className="rp-connections-top">
        <PlugsConnected size={20} />
        <div>
          <strong>Your tools, one consistent workflow</strong>
          <p>
            Explore setup without connecting an account. Configuration here is
            saved locally and never grants access, sends data, or starts paid
            work.
          </p>
        </div>
      </div>
      <div className="rp-toolbar">
        <div className="rp-search">
          <Input
            aria-label="Search connections"
            placeholder="Search tools and integrations…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="rp-select"
          aria-label="Filter connections by category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="all">All categories</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <span className="rp-toolbar-count">
          {connections.length} integrations · {Object.keys(saved).length} local
          setups
        </span>
      </div>
      <div className="rp-connections-grid">
        {filtered.map((connection) => (
          <article className="rp-connection" key={connection.id}>
            <div className="rp-connection-top">
              <div className={`rp-service-icon rp-service-${connection.id}`}>
                <ServiceIcon id={connection.id} />
              </div>
              <Pill
                tone={
                  saved[connection.id]
                    ? "purple"
                    : connection.status === "blocked"
                      ? "orange"
                      : "neutral"
                }
              >
                {saved[connection.id]
                  ? "Preview configured"
                  : connection.status === "blocked"
                    ? "Prerequisite needed"
                    : "Setup available"}
              </Pill>
            </div>
            <h2>{connection.name}</h2>
            <div className="rp-connection-category">{connection.category}</div>
            <p>{connection.description}</p>
            <div className="rp-connection-detail">
              <span>Role</span>
              <span>{connection.role}</span>
            </div>
            <div className="rp-connection-footer">
              <button
                className="rp-connection-docs"
                onClick={() => open(connection, "details")}
              >
                View capabilities <ArrowRight size={11} />
              </button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => open(connection, "setup")}
              >
                <GearSix size={13} />
                {saved[connection.id] ? "Edit setup" : "Set up"}
              </Button>
            </div>
          </article>
        ))}
      </div>
      {filtered.length === 0 && (
        <Empty title="No matching connections">
          Try another tool or category.
        </Empty>
      )}
      <Dialog.Root
        open={selected !== null}
        onOpenChange={(value) => {
          if (!value) setSelected(null);
        }}
      >
        <Dialog className="rp-modal">
          <div className="rp-modal-heading">
            <div>
              <div className="rp-eyebrow">
                {mode === "setup"
                  ? "LOCAL SETUP PREVIEW"
                  : "INTEGRATION CAPABILITIES"}
              </div>
              <Dialog.Title>{selected?.name}</Dialog.Title>
            </div>
            <Close label="Close connection" onClick={() => setSelected(null)} />
          </div>
          <Dialog.Description className="rp-modal-description">
            {selected?.description}
          </Dialog.Description>
          {mode === "details" ? (
            <>
              <div className="rp-rubric">
                {selected?.capabilities.map((capability, index) => (
                  <div className="rp-rubric-item" key={capability}>
                    <span className="rp-rubric-number">
                      <Check size={13} />
                    </span>
                    <div>
                      <strong>{capability}</strong>
                      <p>
                        {index === 0
                          ? "Available through the integration contract once the live service is installed."
                          : "Exact campaign and artifact identities remain attached to this operation."}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              <div className="rp-lock-note">
                <ShieldCheck size={16} />
                <span>
                  A configured adapter is not a verified connection. The live
                  workspace requires an authenticated handshake and keeps
                  search, confirmation, and release authority separate.
                </span>
              </div>
              <div className="rp-modal-actions">
                {selected?.docsUrl && /^https:\/\//.test(selected.docsUrl) && (
                  <a
                    href={selected.docsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rp-connection-docs"
                  >
                    Documentation <ArrowSquareOut size={13} />
                  </a>
                )}
                <Button onClick={() => setMode("setup")}>
                  Preview setup <ArrowRight size={14} />
                </Button>
              </div>
            </>
          ) : (
            <form onSubmit={submit}>
              <div className="rp-modal-form">
                {setupFields.map((field) => (
                  <Input
                    key={field.id}
                    label={field.label}
                    placeholder={field.placeholder}
                    value={fields[field.id] ?? ""}
                    onChange={(event) =>
                      setFields({ ...fields, [field.id]: event.target.value })
                    }
                    required={field.required}
                    maxLength={250}
                  />
                ))}
                {setupFields.length === 0 && (
                  <Input
                    label="Configuration label"
                    placeholder={`${selected?.name} research workspace`}
                    value={fields.label ?? ""}
                    onChange={(event) =>
                      setFields({ ...fields, label: event.target.value })
                    }
                    maxLength={100}
                  />
                )}
              </div>
              <div className="rp-lock-note">
                <LockKey size={16} />
                <span>
                  Do not enter credentials here. Live API keys and credentials
                  belong in the deployment’s secret store. This form saves
                  nonsecret preview fields in this browser only.
                </span>
              </div>
              <div className="rp-required">
                {selected?.capabilities
                  .slice(0, 3)
                  .map((capability) => (
                    <span key={capability}>{capability}</span>
                  ))}
              </div>
              <div className="rp-modal-actions">
                {selected && saved[selected.id] && (
                  <Button variant="ghost" type="button" onClick={clearPreview}>
                    Clear preview
                  </Button>
                )}
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => setSelected(null)}
                >
                  Cancel
                </Button>
                <Button type="submit">
                  <FloppyDisk size={14} /> Save preview setup
                </Button>
              </div>
            </form>
          )}
        </Dialog>
      </Dialog.Root>
    </section>
  );
}
