import { useEffect, useId, useMemo, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  ArrowsLeftRight,
  Check,
  CheckCircle,
  Clock,
  Copy,
  DownloadSimple,
  GitBranch,
  Info,
  MagnifyingGlass,
  Pause,
  Play,
  ShieldCheck,
  Sparkle,
  Stop,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import type { Campaign, CampaignAction, Candidate, CaseResult } from "./types";
import "./campaign.css";

const labels: Record<string, string> = {
  draft: "Draft",
  running: "Running",
  paused: "Paused",
  review: "Needs review",
  completed: "Search complete",
  cancelled: "Stopped",
  failed: "Stopped",
  baseline: "Baseline",
  retained: "Retained",
  rejected: "Rejected",
};
const rate = (n: number) => `${n.toFixed(1)}%`;
const dollars = (n: number) => `$${n.toFixed(2)}`;
const seconds = (n: number) => `${(n / 1000).toFixed(1)}s`;
const bestOf = (c: Campaign) =>
  [...c.candidates]
    .filter((x) => x.disposition !== "running")
    .sort((a, b) => b.score - a.score)[0] ?? c.candidates[0];
const baselineOf = (c: Campaign) =>
  c.candidates.find((x) => x.disposition === "baseline") ?? c.candidates[0];
const trialName = (c: Candidate) =>
  c.disposition === "baseline"
    ? "Baseline"
    : `Trial ${String(c.iteration).padStart(2, "0")}`;
const difference = (a: number, b: number, suffix = "pp") =>
  `${a - b >= 0 ? "+" : ""}${(a - b).toFixed(1)} ${suffix}`;

function Status({ value }: { value: string }) {
  return (
    <span className={`cw-status cw-status-${value}`}>
      <span className={`cw-dot cw-dot-${value}`} />
      {labels[value] ?? value}
    </span>
  );
}

function Sparkline({ campaign }: { campaign: Campaign }) {
  const scores = campaign.candidates
    .filter((x) => x.disposition !== "running")
    .map((x) => x.score);
  if (scores.length < 2)
    return (
      <svg className="cw-sparkline" viewBox="0 0 66 25" aria-hidden="true">
        <path
          d="M2 18H64"
          fill="none"
          stroke="#d3d8d2"
          strokeWidth="1.5"
          strokeDasharray="3 3"
        />
      </svg>
    );
  let best = scores[0];
  const values = scores.map((s) => (best = Math.max(best, s)));
  const min = Math.min(...values) - 4,
    max = Math.max(...values) + 4;
  const points = values
    .map(
      (s, i) =>
        `${2 + (i * 62) / (values.length - 1)},${23 - ((s - min) / (max - min)) * 21}`,
    )
    .join(" ");
  return (
    <svg className="cw-sparkline" viewBox="0 0 66 25" aria-hidden="true">
      <polyline
        points={points}
        fill="none"
        stroke={campaign.status === "failed" ? "#b99992" : "#94ab98"}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function StageRail({ campaign }: { campaign: Campaign }) {
  return (
    <ol className="cw-stages" aria-label="Campaign progress">
      {campaign.stages.map((stage, index) => {
        const state = stage.status === "blocked" ? "review" : stage.status;
        return (
          <li
            className={`cw-stage cw-stage-${state}`}
            key={`${stage.label}-${index}`}
            aria-label={`${stage.label}: ${stage.status}`}
          >
            <div className="cw-stage-track" />
            <span className="cw-stage-label">
              {stage.status === "complete" ? (
                <Check size={10} weight="bold" />
              ) : null}
              {stage.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function SearchChart({
  campaign,
  onSelect,
}: {
  campaign: Campaign;
  onSelect: (candidate: Candidate) => void;
}) {
  const id = useId();
  const points = campaign.candidates.filter((x) => x.disposition !== "running");
  const [hovered, setHovered] = useState<string>();
  const active = points.find((x) => x.id === hovered);
  const minScore = Math.min(
    campaign.baselineScore,
    ...points.map((x) => x.score),
  );
  const floor = Math.max(0, Math.floor((minScore - 4) / 10) * 10);
  const ceiling = Math.min(
    100,
    Math.ceil(
      (Math.max(campaign.targetScore, ...points.map((x) => x.score)) + 3) / 10,
    ) * 10,
  );
  const y = (score: number) =>
    168 - ((score - floor) / Math.max(1, ceiling - floor)) * 140;
  const x = (i: number) => 42 + (i / Math.max(1, points.length - 1)) * 570;
  let best = points[0]?.score ?? campaign.baselineScore;
  const retained = points.map((p) => (best = Math.max(best, p.score)));
  const incumbentPath = retained
    .map((s, i) => (i === 0 ? `M${x(i)},${y(s)}` : `H${x(i)}V${y(s)}`))
    .join(" ");
  const rawPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.score)}`)
    .join(" ");
  const ticks = Array.from(
    { length: 5 },
    (_, i) => floor + ((ceiling - floor) / 4) * i,
  );
  if (!points.length)
    return (
      <div className="cw-empty-panel" style={{ minHeight: 210 }}>
        <div>
          <Sparkle size={26} />
          <h3>Every experiment starts with a baseline</h3>
          <p>
            Start the sample campaign to see candidates, scores, and the search
            trajectory here.
          </p>
        </div>
      </div>
    );
  return (
    <>
      <svg
        className="cw-chart"
        viewBox="0 0 640 200"
        role="group"
        aria-labelledby={`${id}-title ${id}-description`}
      >
        <title id={`${id}-title`}>
          {`Candidate success rate across ${points.length} sample evaluations`}
        </title>
        <desc id={`${id}-description`}>
          Baseline {rate(campaign.baselineScore)}. Best observed score{" "}
          {rate(campaign.bestScore)}. Orange is the best score so far; green and
          gray points show retained and rejected candidates. Select a point to
          inspect its hypothesis.
        </desc>
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1="42"
              x2="612"
              y1={y(t)}
              y2={y(t)}
              stroke="#edf0e9"
              strokeDasharray="3 4"
            />
            <text x="29" y={y(t) + 3} textAnchor="end">
              {Math.round(t)}%
            </text>
          </g>
        ))}
        <line
          x1="42"
          x2="612"
          y1={y(campaign.baselineScore)}
          y2={y(campaign.baselineScore)}
          stroke="#b9c0bb"
          strokeDasharray="4 4"
        />
        {campaign.targetScore <= ceiling && (
          <g>
            <line
              x1="42"
              x2="612"
              y1={y(campaign.targetScore)}
              y2={y(campaign.targetScore)}
              stroke="#cad7bd"
              strokeDasharray="2 5"
            />
            <text
              x="612"
              y={y(campaign.targetScore) - 6}
              textAnchor="end"
              style={{ fill: "#667e59", fontSize: 10 }}
            >
              TARGET {rate(campaign.targetScore)}
            </text>
          </g>
        )}
        <path
          d={rawPath}
          fill="none"
          stroke="#d7dfd8"
          strokeWidth="1.15"
          strokeDasharray="2 3"
        />
        <path
          d={`${incumbentPath} L${x(points.length - 1)},168 L42,168 Z`}
          fill="#edb17a"
          fillOpacity=".055"
        />
        <path
          d={incumbentPath}
          fill="none"
          stroke="#db945f"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {points.map((candidate, index) => {
          const selected = candidate.id === hovered;
          return (
            <g key={candidate.id}>
              {selected && (
                <line
                  x1={x(index)}
                  x2={x(index)}
                  y1="25"
                  y2="168"
                  stroke="#dfd8c8"
                  strokeDasharray="3 4"
                />
              )}
              <circle
                className="cw-chart-point"
                cx={x(index)}
                cy={y(candidate.score)}
                r={selected ? 5 : 3.5}
                fill={
                  selected
                    ? "#ce8a53"
                    : candidate.disposition === "rejected"
                      ? "#c0c9c1"
                      : "#82a289"
                }
                stroke="white"
                strokeWidth="1.5"
                role="button"
                tabIndex={0}
                aria-label={`${trialName(candidate)}, ${rate(candidate.score)}, ${candidate.disposition}. Inspect candidate.`}
                onMouseEnter={() => setHovered(candidate.id)}
                onFocus={() => setHovered(candidate.id)}
                onClick={() => onSelect(candidate)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(candidate);
                  }
                }}
              />
              {(index === 0 ||
                index === points.length - 1 ||
                index % Math.max(1, Math.ceil(points.length / 7)) === 0) && (
                <text x={x(index)} y="187" textAnchor="middle">
                  {candidate.disposition === "baseline"
                    ? "Baseline"
                    : `#${candidate.iteration}`}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="cw-chart-tooltip" aria-live="polite">
        {active ? (
          <>
            <strong>{trialName(active)}</strong>
            <span>{active.name}</span>
            <strong>{rate(active.score)}</strong>
            <span>{dollars(active.costUsd)}</span>
          </>
        ) : (
          <>
            <span>Explore a point to inspect the candidate</span>
            <ArrowUpRight size={10} />
          </>
        )}
      </div>
      <div className="cw-chart-legend">
        <span>
          <i className="cw-legend-line" />
          Best so far
        </span>
        <span>
          <i className="cw-legend-dot" />
          Retained
        </span>
        <span>
          <i className="cw-legend-dot cw-legend-dot-muted" />
          Rejected
        </span>
        <span>
          <i className="cw-legend-dash" />
          Baseline
        </span>
      </div>
    </>
  );
}

function CandidateInspector({
  campaign,
  candidate,
  onClose,
  onCompare,
  onToast,
}: {
  campaign: Campaign;
  candidate: Candidate;
  onClose: () => void;
  onCompare: () => void;
  onToast: (message: string) => void;
}) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(
          { mode: "prototype", campaignId: campaign.id, candidate },
          null,
          2,
        ),
      );
      onToast("Sample candidate copied to clipboard.");
    } catch {
      onToast(
        "Clipboard access is unavailable. Use Export sample evidence instead.",
      );
    }
  };
  return (
    <section
      className="cw-candidate-inspector"
      aria-label={`Inspect ${candidate.name}`}
    >
      <div className="cw-inspector-head">
        <div>
          <Status value={candidate.disposition} />
          <h3>
            {trialName(candidate)} · {candidate.name}
          </h3>
          <p>{candidate.hypothesis}</p>
        </div>
        <button
          className="cw-close"
          onClick={onClose}
          aria-label="Close candidate inspector"
        >
          <X size={16} />
        </button>
      </div>
      <div className="cw-change">
        <span className="cw-change-label">Evaluation</span>
        <span className="cw-change-value">
          <strong>{rate(candidate.score)}</strong>
          <span>success</span>
          <span>·</span>
          <span>{seconds(candidate.latencyMs)} median latency</span>
          <span>·</span>
          <span>{dollars(candidate.costUsd)}</span>
        </span>
      </div>
      <div className="cw-change">
        <span className="cw-change-label">Model</span>
        <span className="cw-change-value">
          {candidate.model}
          <span>·</span>
          {candidate.tokens.toLocaleString()} tokens
        </span>
      </div>
      {candidate.changes.length ? (
        candidate.changes.map((change) => (
          <div className="cw-change" key={change.path}>
            <code className="cw-change-label">{change.path}</code>
            <div className="cw-change-value">
              <span className="cw-before">{change.before}</span>
              <ArrowRight size={10} />
              <span className="cw-after">{change.after}</span>
            </div>
          </div>
        ))
      ) : (
        <div className="cw-change">
          <span className="cw-change-label">Changes</span>
          <span className="cw-change-value">
            Frozen baseline configuration.
          </span>
        </div>
      )}
      <div className="cw-inspector-actions">
        <Button variant="secondary" size="sm" onClick={onCompare}>
          <ArrowsLeftRight size={13} />
          Compare candidates
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void copy()}>
          <Copy size={13} />
          Copy sample
        </Button>
      </div>
    </section>
  );
}

function Metrics({ campaign }: { campaign: Campaign }) {
  const evaluated = campaign.candidates.filter(
    (x) => x.disposition !== "running",
  ).length;
  const hasScores = evaluated > 0;
  return (
    <div className="cw-metrics">
      <div className="cw-metric">
        <div className="cw-metric-label">Best success rate</div>
        <div className="cw-metric-value">
          {hasScores ? campaign.bestScore.toFixed(1) : "—"}
          <small>{hasScores ? "%" : ""}</small>
        </div>
        <div className="cw-metric-caption cw-positive">
          <ArrowUpRight size={10} />
          {hasScores
            ? `${difference(campaign.bestScore, campaign.baselineScore)} from baseline`
            : "Awaiting baseline"}
        </div>
      </div>
      <div className="cw-metric">
        <div className="cw-metric-label">Evaluations</div>
        <div className="cw-metric-value">
          {evaluated}
          <small> / {campaign.trialLimit}</small>
        </div>
        <div className="cw-metric-caption">
          {Math.max(0, campaign.trialLimit - evaluated)} trials remaining
        </div>
      </div>
      <div className="cw-metric">
        <div className="cw-metric-label">Research spend</div>
        <div className="cw-metric-value">{dollars(campaign.spentUsd)}</div>
        <div className="cw-metric-caption">
          of {dollars(campaign.budgetUsd)} sample budget
        </div>
      </div>
      <div className="cw-metric">
        <div className="cw-metric-label">Elapsed time</div>
        <div className="cw-metric-value" style={{ fontSize: 23 }}>
          {campaign.elapsed}
        </div>
        <div className="cw-metric-caption">
          <Clock size={10} />
          {campaign.status === "running"
            ? "Sample run active"
            : labels[campaign.status]}
        </div>
      </div>
    </div>
  );
}

function OverviewPanel({
  campaign,
  onCompare,
  onAction,
  onToast,
}: {
  campaign: Campaign;
  onCompare: () => void;
  onAction: (action: CampaignAction) => void;
  onToast: (message: string) => void;
}) {
  const [inspectedId, setInspectedId] = useState<string>();
  useEffect(() => setInspectedId(undefined), [campaign.id]);
  const inspected = campaign.candidates.find((x) => x.id === inspectedId);
  return (
    <div className="cw-panel">
      <Metrics campaign={campaign} />
      <section className="cw-chart-panel">
        <div className="cw-section-heading">
          <div>
            <h3>The search trajectory</h3>
            <p>Success rate across sample evaluations</p>
          </div>
          <span className="cw-mini-tag">
            <span className="cw-dot cw-dot-completed" />
            Development set
          </span>
        </div>
        <SearchChart
          campaign={campaign}
          onSelect={(c) => setInspectedId(c.id)}
        />
      </section>
      {inspected && (
        <CandidateInspector
          campaign={campaign}
          candidate={inspected}
          onClose={() => setInspectedId(undefined)}
          onCompare={onCompare}
          onToast={onToast}
        />
      )}
      <div className="cw-overview-bottom">
        <section className="cw-search-space">
          <div className="cw-section-heading">
            <div>
              <h3>Search configuration</h3>
              <p>The boundaries of this experiment</p>
            </div>
            <GitBranch size={14} color="#a5ada9" />
          </div>
          <dl className="cw-definition-list">
            <div className="cw-definition-row">
              <dt>Strategy</dt>
              <dd>{campaign.strategy}</dd>
            </div>
            <div className="cw-definition-row">
              <dt>Target model</dt>
              <dd>{campaign.model}</dd>
            </div>
            <div className="cw-definition-row">
              <dt>Objective</dt>
              <dd>Task success ≥ {rate(campaign.targetScore)}</dd>
            </div>
            <div className="cw-definition-row">
              <dt>Mutable surface</dt>
              <dd>
                <code>prompt + tool policy</code>
              </dd>
            </div>
          </dl>
        </section>
        <section>
          <div className="cw-section-heading">
            <div>
              <h3>Limits & guardrails</h3>
              <p>Applied to every candidate</p>
            </div>
            <ShieldCheck size={14} color="#a5ada9" />
          </div>
          <div className="cw-guardrail">
            <CheckCircle size={13} />
            Evaluation contract frozen<small>Sample v1</small>
          </div>
          <div className="cw-guardrail">
            <CheckCircle size={13} />
            Confirmation cases held out<small>Independent</small>
          </div>
          <div className="cw-guardrail">
            <CheckCircle size={13} />
            Hard trial limit<small>{campaign.trialLimit} evaluations</small>
          </div>
          <div className="cw-budget-track">
            <span
              style={{
                width: `${Math.min(100, (campaign.spentUsd / Math.max(1, campaign.budgetUsd)) * 100)}%`,
              }}
            />
          </div>
          <div className="cw-budget-label">
            <span>{dollars(campaign.spentUsd)} used</span>
            <span>
              {dollars(Math.max(0, campaign.budgetUsd - campaign.spentUsd))}{" "}
              remaining
            </span>
          </div>
        </section>
      </div>
      <div className="cw-decision">
        <Sparkle size={20} />
        <div className="cw-decision-copy">
          <strong>
            {campaign.status === "review"
              ? "An improved candidate is ready for review"
              : campaign.status === "draft"
                ? "Your next experiment starts here"
                : "Every improvement has a paper trail"}
          </strong>
          <p>
            {campaign.status === "review"
              ? `${difference(campaign.bestScore, campaign.baselineScore)} on the sample development set. Independent confirmation comes next.`
              : campaign.status === "draft"
                ? "Start a sample run to explore the full research workflow."
                : "Compare the behavior, inspect the cases, then decide what to try next."}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={
            campaign.status === "draft" ? () => onAction("start") : onCompare
          }
        >
          {campaign.status === "draft"
            ? "Start sample run"
            : "Compare candidates"}
          <ArrowRight size={12} />
        </Button>
      </div>
      <div className="cw-footer-note">
        <Info size={11} />
        Sample campaign. Scores, costs, and timings are illustrative.
      </div>
    </div>
  );
}

function CandidatesPanel({
  campaign,
  onCompare,
  onToast,
}: {
  campaign: Campaign;
  onCompare: () => void;
  onToast: (message: string) => void;
}) {
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState<"iteration" | "score">("iteration");
  const [inspectedId, setInspectedId] = useState<string>();
  useEffect(() => {
    setInspectedId(undefined);
    setFilter("all");
  }, [campaign.id]);
  const candidates = useMemo(
    () =>
      [...campaign.candidates]
        .filter((c) => filter === "all" || c.disposition === filter)
        .sort((a, b) =>
          sort === "score" ? b.score - a.score : b.iteration - a.iteration,
        ),
    [campaign.candidates, filter, sort],
  );
  const inspected = campaign.candidates.find((c) => c.id === inspectedId);
  return (
    <div className="cw-panel">
      <div className="cw-toolbar">
        <div className="cw-toolbar-title">
          <h3>Candidate history</h3>
          <p>Every hypothesis, including the ones that did not improve.</p>
        </div>
        <div className="cw-toolbar-actions">
          <select
            aria-label="Filter candidates by outcome"
            className="cw-select"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">All outcomes</option>
            <option value="retained">Retained</option>
            <option value="rejected">Rejected</option>
            <option value="running">Running</option>
          </select>
          <Button variant="secondary" size="sm" onClick={onCompare}>
            <ArrowsLeftRight size={13} />
            Compare
          </Button>
        </div>
      </div>
      <div className="cw-table-wrap">
        <table className="cw-table">
          <thead>
            <tr>
              <th>
                <button
                  className="cw-sort"
                  onClick={() => setSort("iteration")}
                >
                  Candidate {sort === "iteration" && <ArrowDown size={10} />}
                </button>
              </th>
              <th className="cw-number">
                <button className="cw-sort" onClick={() => setSort("score")}>
                  Success {sort === "score" && <ArrowDown size={10} />}
                </button>
              </th>
              <th className="cw-number">vs. baseline</th>
              <th className="cw-number">Latency</th>
              <th className="cw-number">Cost</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => (
              <tr
                key={c.id}
                className={inspectedId === c.id ? "cw-selected-row" : ""}
              >
                <td className="cw-table-name">
                  <button onClick={() => setInspectedId(c.id)}>{c.name}</button>
                  <small>
                    {trialName(c)} ·{" "}
                    {c.parentId
                      ? `from ${c.parentId.split("-").at(-1)}`
                      : "Original configuration"}
                  </small>
                </td>
                <td className="cw-number cw-score">
                  {c.disposition === "running" ? "—" : rate(c.score)}
                </td>
                <td
                  className={`cw-number ${c.score >= campaign.baselineScore ? "cw-positive" : "cw-negative"}`}
                >
                  {c.disposition === "running"
                    ? "—"
                    : difference(c.score, campaign.baselineScore)}
                </td>
                <td className="cw-number">
                  {c.disposition === "running" ? "—" : seconds(c.latencyMs)}
                </td>
                <td className="cw-number">{dollars(c.costUsd)}</td>
                <td>
                  <Status value={c.disposition} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!candidates.length && (
          <div className="cw-list-empty">No candidates match this outcome.</div>
        )}
      </div>
      {inspected && (
        <CandidateInspector
          campaign={campaign}
          candidate={inspected}
          onClose={() => setInspectedId(undefined)}
          onCompare={onCompare}
          onToast={onToast}
        />
      )}
      <div className="cw-footer-note">
        <Info size={11} />
        Retention reflects sample development performance. It does not grant
        release clearance.
      </div>
    </div>
  );
}

function Outcome({ passed }: { passed: boolean | undefined }) {
  return (
    <span
      className={`cw-case-outcome cw-case-outcome-${passed === undefined ? "none" : passed ? "pass" : "fail"}`}
    >
      {passed === undefined ? (
        "Not evaluated"
      ) : passed ? (
        <>
          <Check size={12} />
          Pass
        </>
      ) : (
        <>
          <X size={12} />
          Fail
        </>
      )}
    </span>
  );
}

function CaseDetail({
  row,
  baseline,
  candidate,
  onClose,
}: {
  row: CaseResult;
  baseline?: Candidate;
  candidate: Candidate;
  onClose: () => void;
}) {
  const original = baseline?.caseResults.find((c) => c.caseId === row.caseId);
  return (
    <section className="cw-evidence-detail">
      <div className="cw-evidence-detail-head">
        <strong>{row.title}</strong>
        <button
          className="cw-close"
          onClick={onClose}
          aria-label="Close case details"
        >
          <X size={15} />
        </button>
      </div>
      <div className="cw-evidence-columns">
        <div className="cw-evidence-column">
          <h4>{baseline ? trialName(baseline) : "Reference"} response</h4>
          <Outcome passed={original?.passed ?? row.baselinePassed} />
          <p style={{ marginTop: 10 }}>
            {original?.actual ??
              "A baseline response preview is not available for this case."}
          </p>
        </div>
        <div className="cw-evidence-column">
          <h4>{trialName(candidate)} response</h4>
          <Outcome passed={row.passed} />
          <p style={{ marginTop: 10 }}>{row.actual}</p>
        </div>
      </div>
      <div
        className="cw-evidence-column"
        style={{ borderTop: "1px solid #e9ede3" }}
      >
        <h4>Evaluation expectation</h4>
        <p>{row.expected}</p>
      </div>
    </section>
  );
}

function EvidencePanel({
  campaign,
  onToast,
}: {
  campaign: Campaign;
  onToast: (message: string) => void;
}) {
  const [candidateId, setCandidateId] = useState<string>();
  const [caseId, setCaseId] = useState<string>();
  const [filter, setFilter] = useState("all");
  useEffect(() => {
    setCandidateId(undefined);
    setCaseId(undefined);
    setFilter("all");
  }, [campaign.id]);
  const candidate =
    campaign.candidates.find((x) => x.id === candidateId) ?? bestOf(campaign);
  const baseline = baselineOf(campaign);
  const baselineCases = new Map(
    baseline?.caseResults.map((c) => [c.caseId, c]) ?? [],
  );
  const passedBefore = (row: CaseResult) =>
    baselineCases.get(row.caseId)?.passed ?? row.baselinePassed;
  const rows =
    candidate?.caseResults.filter(
      (c) =>
        filter === "all" ||
        (filter === "improved" ? !passedBefore(c) && c.passed : !c.passed),
    ) ?? [];
  const selected = candidate?.caseResults.find((c) => c.caseId === caseId);
  const download = () => {
    const content = JSON.stringify(
      {
        mode: "prototype",
        evidenceMode: "sample",
        campaignId: campaign.id,
        candidate,
      },
      null,
      2,
    );
    const url = URL.createObjectURL(
      new Blob([content], { type: "application/json" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${campaign.id}-sample-evidence.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast("Sample evidence exported as JSON.");
  };
  return (
    <div className="cw-panel">
      <div className="cw-toolbar">
        <div className="cw-toolbar-title">
          <h3>Inspect the evidence</h3>
          <p>Representative case details from the sample development set.</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={download}
          disabled={!candidate}
        >
          <DownloadSimple size={13} />
          Export sample
        </Button>
      </div>
      <div className="cw-evidence-note">
        <ShieldCheck size={14} />
        Confirmation cases belong to the independent evaluator and are not
        exposed to the search loop.
      </div>
      <div className="cw-toolbar">
        <select
          className="cw-select"
          value={candidate?.id ?? ""}
          onChange={(e) => {
            setCandidateId(e.target.value);
            setCaseId(undefined);
          }}
          aria-label="Candidate evidence"
        >
          {campaign.candidates
            .filter((c) => c.disposition !== "running")
            .map((c) => (
              <option key={c.id} value={c.id}>
                {trialName(c)} · {c.name}
              </option>
            ))}
        </select>
        <div
          className="cw-filters"
          style={{ marginTop: 0 }}
          role="group"
          aria-label="Case outcome filter"
        >
          {[
            ["all", "All cases"],
            ["improved", "Improved"],
            ["failed", "Still failing"],
          ].map(([value, label]) => (
            <button
              className="cw-filter"
              aria-pressed={filter === value}
              key={value}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="cw-table-wrap">
        <table className="cw-table">
          <thead>
            <tr>
              <th>Evaluation case</th>
              <th>Slice</th>
              <th>Baseline</th>
              <th>Candidate</th>
              <th className="cw-number">Latency</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.caseId}
                className={caseId === row.caseId ? "cw-selected-row" : ""}
              >
                <td className="cw-table-name">
                  <button onClick={() => setCaseId(row.caseId)}>
                    {row.title}
                  </button>
                  <small>{row.caseId}</small>
                </td>
                <td>{row.slice}</td>
                <td>
                  <Outcome passed={passedBefore(row)} />
                </td>
                <td>
                  <Outcome passed={row.passed} />
                </td>
                <td className="cw-number">{seconds(row.durationMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <div className="cw-list-empty">
            {candidate
              ? "No sample cases match this filter."
              : "Run a sample evaluation to inspect its evidence."}
          </div>
        )}
      </div>
      {selected && candidate && (
        <CaseDetail
          row={selected}
          baseline={baseline}
          candidate={candidate}
          onClose={() => setCaseId(undefined)}
        />
      )}
    </div>
  );
}

function ActivityPanel({ campaign }: { campaign: Campaign }) {
  return (
    <div className="cw-panel">
      <div className="cw-toolbar">
        <div className="cw-toolbar-title">
          <h3>Research activity</h3>
          <p>The decisions and events behind this campaign.</p>
        </div>
        <span className="cw-mini-tag">Sample event stream</span>
      </div>
      <ol className="cw-timeline">
        {campaign.events.map((event) => (
          <li className="cw-event" key={event.id}>
            <span
              className={`cw-event-icon ${event.tone === "warning" ? "cw-event-icon-running" : ""}`}
            >
              {event.tone === "error" ? (
                <X size={11} />
              ) : event.type === "candidate" ? (
                <GitBranch size={11} />
              ) : event.type === "review" ? (
                <ShieldCheck size={12} />
              ) : event.type === "budget" ? (
                <WarningCircle size={12} />
              ) : (
                <Check size={11} />
              )}
            </span>
            <div>
              <p className="cw-event-title">{event.title}</p>
              <p className="cw-event-description">{event.detail}</p>
            </div>
            <span className="cw-event-time">{event.time}</span>
          </li>
        ))}
      </ol>
      {!campaign.events.length && (
        <div className="cw-list-empty">
          Activity will appear when this sample campaign starts.
        </div>
      )}
    </div>
  );
}

export interface CampaignWorkspaceProps {
  campaigns: Campaign[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onAction: (id: string, action: CampaignAction) => void;
  onCompare: (id: string) => void;
  onToast: (message: string) => void;
}

export function CampaignWorkspace({
  campaigns,
  selectedId,
  onSelect,
  onAction,
  onCompare,
  onToast,
}: CampaignWorkspaceProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [tab, setTab] = useState("overview");
  const selected = campaigns.find((x) => x.id === selectedId) ?? campaigns[0];
  useEffect(() => setTab("overview"), [selected?.id]);
  const visible = campaigns.filter(
    (c) =>
      (filter === "all" || c.status === filter) &&
      `${c.name} ${c.project} ${c.repository}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const action = (name: CampaignAction) =>
    selected && onAction(selected.id, name);
  return (
    <div className={`cw-workspace ${selectedId ? "cw-has-selection" : ""}`}>
      <aside className="cw-master" aria-label="Campaign list">
        <div className="cw-master-head">
          <div className="cw-master-title">
            All campaigns<span className="cw-count">{campaigns.length}</span>
          </div>
          <label className="cw-search">
            <MagnifyingGlass size={14} />
            <input
              aria-label="Search campaigns"
              placeholder="Find a campaign…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div
            className="cw-filters"
            role="group"
            aria-label="Campaign status filter"
          >
            {[
              ["all", "All"],
              ["running", "Running"],
              ["review", "Needs review"],
            ].map(([value, label]) => (
              <button
                key={value}
                className="cw-filter"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="cw-campaign-list">
          {visible.map((c) => (
            <button
              key={c.id}
              className="cw-campaign-card"
              aria-current={selected?.id === c.id}
              onClick={() => onSelect(c.id)}
            >
              <div className="cw-card-heading">
                <span className={`cw-dot cw-dot-${c.status}`} />
                <strong>{c.name}</strong>
              </div>
              <p className="cw-card-project">
                {c.project} · {c.strategy}
              </p>
              <div className="cw-card-bottom">
                <div className="cw-card-stat">
                  {c.candidates.length ? (
                    <>
                      <strong>{rate(c.bestScore)}</strong>
                      <small>
                        +{(c.bestScore - c.baselineScore).toFixed(1)}pp
                      </small>
                    </>
                  ) : (
                    <strong className="cw-no-score">No evaluations yet</strong>
                  )}
                </div>
                <Sparkline campaign={c} />
              </div>
              <div className="cw-card-foot">
                <span>{labels[c.status]}</span>
                <span>·</span>
                <span>
                  {
                    c.candidates.filter((x) => x.disposition !== "running")
                      .length
                  }
                  /{c.trialLimit} trials
                </span>
                <span>·</span>
                <span>{c.lastActivity}</span>
              </div>
            </button>
          ))}
          {!visible.length && (
            <div className="cw-list-empty">
              No campaigns found.
              <br />
              Try another name or status.
            </div>
          )}
        </div>
        <div className="cw-master-note">
          <Info size={12} style={{ marginTop: 2, flex: "none" }} />
          <span>Sample workspace. Your changes stay in this browser.</span>
        </div>
      </aside>
      <section
        className="cw-detail"
        aria-label={
          selected ? `${selected.name} campaign details` : "Campaign details"
        }
      >
        {selected ? (
          <>
            <div className="cw-detail-header">
              <button className="cw-mobile-back" onClick={() => onSelect("")}>
                <ArrowLeft size={13} />
                All campaigns
              </button>
              <div className="cw-detail-topline">
                <div>
                  <div className="cw-eyebrow">
                    {selected.project}
                    <span>/</span>Campaign
                  </div>
                  <h2>{selected.name}</h2>
                  <p className="cw-subtitle">{selected.description}</p>
                </div>
                <div className="cw-detail-actions">
                  {selected.status === "running" ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => action("pause")}
                    >
                      <Pause size={13} />
                      Pause
                    </Button>
                  ) : selected.status === "paused" ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => action("resume")}
                    >
                      <Play size={13} />
                      Resume
                    </Button>
                  ) : selected.status === "draft" ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => action("start")}
                    >
                      <Play size={13} />
                      Start run
                    </Button>
                  ) : selected.status === "review" ||
                    selected.status === "completed" ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => action("confirm")}
                    >
                      <ShieldCheck size={13} />
                      Review
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => action("duplicate")}
                    >
                      <Copy size={13} />
                      Duplicate
                    </Button>
                  )}
                  {["running", "paused"].includes(selected.status) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      shape="square"
                      aria-label="Stop sample campaign"
                      title="Stop sample campaign"
                      onClick={() => action("cancel")}
                    >
                      <Stop size={13} />
                    </Button>
                  )}
                </div>
              </div>
              <div className="cw-header-meta">
                <Status value={selected.status} />
                <span>
                  <GitBranch size={12} />
                  {selected.repository}
                </span>
                <span>
                  <Clock size={12} />
                  {selected.lastActivity}
                </span>
              </div>
              <StageRail campaign={selected} />
            </div>
            <div
              className="cw-tabs"
              role="tablist"
              aria-label="Campaign sections"
            >
              {[
                ["overview", "Overview"],
                ["candidates", "Candidates"],
                ["evidence", "Evidence"],
                ["activity", "Activity"],
              ].map(([id, label]) => (
                <button
                  id={`cw-tab-${id}`}
                  aria-controls="cw-active-panel"
                  key={id}
                  className="cw-tab"
                  role="tab"
                  aria-selected={tab === id}
                  tabIndex={tab === id ? 0 : -1}
                  onClick={() => setTab(id)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                      e.preventDefault();
                      const tabs = [
                        "overview",
                        "candidates",
                        "evidence",
                        "activity",
                      ];
                      const next =
                        tabs[
                          (tabs.indexOf(id) +
                            (e.key === "ArrowRight" ? 1 : 3)) %
                            tabs.length
                        ];
                      setTab(next);
                      document.getElementById(`cw-tab-${next}`)?.focus();
                    }
                  }}
                >
                  {label}
                  {id === "candidates" && (
                    <span className="cw-count">
                      {selected.candidates.length}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div
              id="cw-active-panel"
              role="tabpanel"
              aria-labelledby={`cw-tab-${tab}`}
            >
              {tab === "overview" ? (
                <OverviewPanel
                  campaign={selected}
                  onCompare={() => onCompare(selected.id)}
                  onAction={action}
                  onToast={onToast}
                />
              ) : tab === "candidates" ? (
                <CandidatesPanel
                  campaign={selected}
                  onCompare={() => onCompare(selected.id)}
                  onToast={onToast}
                />
              ) : tab === "evidence" ? (
                <EvidencePanel campaign={selected} onToast={onToast} />
              ) : (
                <ActivityPanel campaign={selected} />
              )}
            </div>
          </>
        ) : (
          <div className="cw-empty-panel">
            <div>
              <Sparkle size={30} />
              <h3>A fresh research workspace</h3>
              <p>
                Create a campaign to define an objective, choose an eval suite,
                and explore candidate improvements.
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export interface ComparePageProps {
  campaigns: Campaign[];
  initialCampaignId?: string;
  onNavigate: (id: string) => void;
  onToast: (message: string) => void;
}

export function ComparePage({
  campaigns,
  initialCampaignId,
  onNavigate,
  onToast,
}: ComparePageProps) {
  const [campaignId, setCampaignId] = useState(
    initialCampaignId ??
      campaigns.find((c) => c.candidates.length > 1)?.id ??
      campaigns[0]?.id,
  );
  const [leftId, setLeftId] = useState<string>();
  const [rightId, setRightId] = useState<string>();
  const [caseId, setCaseId] = useState<string>();
  const [showChanges, setShowChanges] = useState(false);
  const [onlyChanged, setOnlyChanged] = useState(false);
  useEffect(() => {
    if (initialCampaignId) {
      setCampaignId(initialCampaignId);
      setLeftId(undefined);
      setRightId(undefined);
      setCaseId(undefined);
    }
  }, [initialCampaignId]);
  const campaign = campaigns.find((c) => c.id === campaignId) ?? campaigns[0];
  const candidates =
    campaign?.candidates.filter((c) => c.disposition !== "running") ?? [];
  const left =
    candidates.find((c) => c.id === leftId) ??
    (campaign ? baselineOf(campaign) : undefined);
  const right =
    candidates.find((c) => c.id === rightId) ??
    (campaign ? bestOf(campaign) : undefined);
  if (!campaign || !left || !right)
    return (
      <div className="cw-empty-panel">
        <div>
          <ArrowsLeftRight size={30} />
          <h3>Compare two candidates</h3>
          <p>
            Run a sample campaign first, then inspect the differences in
            quality, latency, cost, and behavior.
          </p>
          {campaign && (
            <Button
              style={{ marginTop: 16 }}
              variant="secondary"
              onClick={() => onNavigate(campaign.id)}
            >
              Open campaign
              <ArrowRight size={13} />
            </Button>
          )}
        </div>
      </div>
    );
  const leftCases = new Map(left.caseResults.map((c) => [c.caseId, c]));
  const rows = right.caseResults.filter(
    (c) => !onlyChanged || c.passed !== leftCases.get(c.caseId)?.passed,
  );
  const improved = right.caseResults.filter(
    (c) => c.passed && leftCases.get(c.caseId)?.passed === false,
  ).length;
  const regressed = right.caseResults.filter(
    (c) => !c.passed && leftCases.get(c.caseId)?.passed === true,
  ).length;
  const selectedCase = right.caseResults.find((c) => c.caseId === caseId);
  const swap = () => {
    setLeftId(right.id);
    setRightId(left.id);
    setCaseId(undefined);
  };
  const exportComparison = () => {
    const content = JSON.stringify(
      {
        evidenceMode: "sample",
        releaseEligible: false,
        campaignId: campaign.id,
        left,
        right,
        representativeCases: { improved, regressed },
      },
      null,
      2,
    );
    const url = URL.createObjectURL(
      new Blob([content], { type: "application/json" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${campaign.id}-sample-comparison.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast("Sample comparison exported. No release clearance is included.");
  };
  return (
    <div className="cw-compare">
      <div className="cw-compare-controls">
        <div className="cw-compare-field">
          <label htmlFor="cw-compare-campaign">Campaign</label>
          <select
            id="cw-compare-campaign"
            className="cw-select"
            value={campaign.id}
            onChange={(e) => {
              setCampaignId(e.target.value);
              setLeftId(undefined);
              setRightId(undefined);
              setCaseId(undefined);
            }}
          >
            {campaigns
              .filter((c) => c.candidates.length > 0)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </div>
        <div className="cw-compare-field">
          <label htmlFor="cw-compare-left">Reference</label>
          <select
            id="cw-compare-left"
            className="cw-select"
            value={left.id}
            onChange={(e) => {
              setLeftId(e.target.value);
              setCaseId(undefined);
            }}
          >
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {trialName(c)} · {rate(c.score)}
              </option>
            ))}
          </select>
        </div>
        <button
          className="cw-compare-swap"
          onClick={swap}
          aria-label="Swap comparison candidates"
        >
          <ArrowsLeftRight size={16} />
        </button>
        <div className="cw-compare-field">
          <label htmlFor="cw-compare-right">Compare with</label>
          <select
            id="cw-compare-right"
            className="cw-select"
            value={right.id}
            onChange={(e) => {
              setRightId(e.target.value);
              setCaseId(undefined);
            }}
          >
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {trialName(c)} · {rate(c.score)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <dl className="cw-compare-summary">
        <div>
          <dt>Success rate</dt>
          <dd>
            <span>{rate(left.score)}</span>
            <ArrowRight size={15} />
            <span>{rate(right.score)}</span>
          </dd>
          <small
            className={
              right.score >= left.score ? "cw-positive" : "cw-negative"
            }
          >
            {difference(right.score, left.score)}{" "}
            {right.score >= left.score ? "improvement" : "regression"}
          </small>
        </div>
        <div>
          <dt>Median latency</dt>
          <dd>
            <span>{seconds(left.latencyMs)}</span>
            <ArrowRight size={15} />
            <span>{seconds(right.latencyMs)}</span>
          </dd>
          <small>
            {left.latencyMs === 0
              ? "No reference timing"
              : `${Math.abs((right.latencyMs / left.latencyMs - 1) * 100).toFixed(1)}% ${right.latencyMs <= left.latencyMs ? "faster" : "slower"}`}
          </small>
        </div>
        <div>
          <dt>Evaluation cost</dt>
          <dd>
            <span>{dollars(left.costUsd)}</span>
            <ArrowRight size={15} />
            <span>{dollars(right.costUsd)}</span>
          </dd>
          <small>Sample provider cost per evaluation</small>
        </div>
      </dl>
      <section className="cw-compare-content">
        <div className="cw-toolbar">
          <div className="cw-toolbar-title">
            <h3>{showChanges ? "What changed" : "Where behavior changed"}</h3>
            <p>
              {showChanges
                ? right.hypothesis
                : `${improved} improved · ${regressed} regressed · ${right.caseResults.length - improved - regressed} unchanged in representative sample cases`}
            </p>
          </div>
          <div className="cw-toolbar-actions">
            <button
              className="cw-filter"
              aria-pressed={showChanges}
              onClick={() => setShowChanges(!showChanges)}
            >
              {showChanges ? "View case results" : "View configuration diff"}
            </button>
            <Button variant="secondary" size="sm" onClick={exportComparison}>
              <DownloadSimple size={13} />
              Export
            </Button>
          </div>
        </div>
        {showChanges ? (
          <div>
            <div className="cw-evidence-note">
              <Info size={13} />
              The changes below describe the candidate’s mutation from its
              recorded parent. The selected reference is shown in the metrics
              above.
            </div>
            {right.changes.length ? (
              right.changes.map((change) => (
                <div className="cw-change" key={change.path}>
                  <code className="cw-change-label">{change.path}</code>
                  <div className="cw-change-value">
                    <span className="cw-before">{change.before}</span>
                    <ArrowRight size={11} />
                    <span className="cw-after">{change.after}</span>
                  </div>
                </div>
              ))
            ) : (
              <div className="cw-list-empty">
                The selected candidate is the baseline; it has no mutations.
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="cw-filters" style={{ margin: "0 0 10px" }}>
              <button
                className="cw-filter"
                aria-pressed={!onlyChanged}
                onClick={() => setOnlyChanged(false)}
              >
                All sample cases
              </button>
              <button
                className="cw-filter"
                aria-pressed={onlyChanged}
                onClick={() => setOnlyChanged(true)}
              >
                Changed outcomes only
              </button>
            </div>
            <div className="cw-table-wrap">
              <table className="cw-table">
                <thead>
                  <tr>
                    <th>Case</th>
                    <th>Slice</th>
                    <th>{trialName(left)}</th>
                    <th>{trialName(right)}</th>
                    <th>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const before = leftCases.get(row.caseId);
                    const changed = before && before.passed !== row.passed;
                    return (
                      <tr
                        key={row.caseId}
                        className={
                          caseId === row.caseId ? "cw-selected-row" : ""
                        }
                      >
                        <td className="cw-table-name">
                          <button onClick={() => setCaseId(row.caseId)}>
                            {row.title}
                          </button>
                          <small>{row.caseId}</small>
                        </td>
                        <td>{row.slice}</td>
                        <td>
                          <Outcome passed={before?.passed} />
                        </td>
                        <td>
                          <Outcome passed={row.passed} />
                        </td>
                        <td>
                          <span
                            className={
                              changed
                                ? row.passed
                                  ? "cw-case-outcome cw-positive"
                                  : "cw-case-outcome cw-negative"
                                : ""
                            }
                          >
                            {changed ? (
                              row.passed ? (
                                <>
                                  <ArrowUp size={11} />
                                  Improved
                                </>
                              ) : (
                                <>
                                  <ArrowDown size={11} />
                                  Regressed
                                </>
                              )
                            ) : (
                              "—"
                            )}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!rows.length && (
                <div className="cw-list-empty">
                  No changed outcomes between these candidates.
                </div>
              )}
            </div>
            {selectedCase && (
              <CaseDetail
                row={selectedCase}
                baseline={left}
                candidate={right}
                onClose={() => setCaseId(undefined)}
              />
            )}
          </>
        )}
        <div className="cw-compare-actions">
          <p>
            <ShieldCheck
              size={13}
              style={{ verticalAlign: "middle", marginRight: 5 }}
            />
            These sample development results support a research decision.
            <br />
            Independent Verify confirmation precedes any Flightdeck handoff.
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onNavigate(campaign.id)}
          >
            Open campaign
            <ArrowRight size={13} />
          </Button>
        </div>
      </section>
      <div className="cw-footer-note">
        <Info size={11} />
        Prototype comparison · illustrative data · no live deployment
        eligibility
      </div>
    </div>
  );
}
