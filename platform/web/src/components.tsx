import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export type IconName =
  | "flask"
  | "campaign"
  | "database"
  | "evidence"
  | "connections"
  | "refresh"
  | "plus"
  | "arrow"
  | "back"
  | "play"
  | "pause"
  | "stop"
  | "check"
  | "warning"
  | "close"
  | "search"
  | "lock"
  | "clock"
  | "download"
  | "branch"
  | "external";

const paths: Record<IconName, ReactNode> = {
  flask: (
    <>
      <path d="M9 3h6m-5 0v6l-5.3 9.2A2 2 0 0 0 6.4 21h11.2a2 2 0 0 0 1.7-2.8L14 9V3" />
      <path d="M7.5 15h9" />
      <path d="m10 18 .01 0m4-1 .01 0" />
    </>
  ),
  campaign: (
    <>
      <path d="M4 5h16M4 12h16M4 19h16" />
      <path d="M8 3v4m8 3v4M10 17v4" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
    </>
  ),
  evidence: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
      <path d="M14 2v6h6m-12 5h8m-8 4h5" />
    </>
  ),
  connections: (
    <>
      <path d="m8 12-3-3a3 3 0 0 1 0-4l1-1a3 3 0 0 1 4 0l3 3m-2 10 3 3a3 3 0 0 0 4 0l1-1a3 3 0 0 0 0-4l-3-3M7 17l10-10" />
      <path d="m6 12 6-6m0 12 6-6" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 1 0-1.9 6.2" />
      <path d="M20 4v7h-7" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  arrow: <path d="m9 5 7 7-7 7" />,
  back: <path d="m11 5-7 7 7 7M4 12h16" />,
  play: <path d="m8 4 12 8-12 8Z" />,
  pause: (
    <>
      <path d="M7 4v16M17 4v16" />
    </>
  ),
  stop: <rect x="5" y="5" width="14" height="14" rx="2" />,
  check: <path d="m5 12 4 4L19 6" />,
  warning: (
    <>
      <path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4m0 4h.01" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 5 5" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  download: (
    <>
      <path d="M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
    </>
  ),
  branch: (
    <>
      <circle cx="6" cy="5" r="2" />
      <circle cx="18" cy="5" r="2" />
      <circle cx="6" cy="19" r="2" />
      <path d="M6 7v10m12-10a8 8 0 0 1-8 8H6" />
    </>
  ),
  external: (
    <>
      <path d="M14 3h7v7m0-7L10 14" />
      <path d="M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5" />
    </>
  ),
};

export function Icon({
  name,
  size = 18,
  className = "",
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

export type Tone = "neutral" | "blue" | "green" | "amber" | "red" | "purple";

export function Badge({
  children,
  tone = "neutral",
  dot = false,
}: {
  children: ReactNode;
  tone?: Tone;
  dot?: boolean;
}) {
  return (
    <span className={`badge badge-${tone}`}>
      {dot && <span className="status-dot" />}
      {children}
    </span>
  );
}

export interface Phase {
  label: string;
  state: "complete" | "active" | "waiting" | "failed" | "blocked";
  detail?: string;
}

export function ProgressStrip({
  phases,
  compact = false,
}: {
  phases: Phase[];
  compact?: boolean;
}) {
  return (
    <ol
      className={`progress-strip ${compact ? "progress-compact" : ""}`}
      aria-label="Campaign stages"
    >
      {phases.map((phase) => (
        <li
          key={phase.label}
          className={`phase phase-${phase.state}`}
          title={`${phase.label}: ${phase.detail ?? phase.state}`}
          aria-label={`${phase.label}: ${phase.detail ?? phase.state}`}
        >
          <span className="phase-track" />
          <span className="phase-label">
            {phase.state === "complete" && !compact && (
              <Icon name="check" size={11} />
            )}
            {phase.label}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function EmptyState({
  icon = "campaign",
  title,
  description,
  children,
  compact = false,
}: {
  icon?: IconName;
  title: string;
  description: string;
  children?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty-state ${compact ? "empty-compact" : ""}`}>
      <div className="empty-icon">
        <Icon name={icon} size={25} />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {children && <div className="empty-actions">{children}</div>}
    </div>
  );
}

export function LoadingState({
  label = "Loading workspace",
}: {
  label?: string;
}) {
  return (
    <div className="loading-state" role="status">
      <span className="spinner" />
      <span>{label}…</span>
    </div>
  );
}

export function Money({
  microusd,
  precise = false,
}: {
  microusd: number;
  precise?: boolean;
}) {
  const value = microusd / 1_000_000;
  return (
    <span className="number">
      {new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 2,
        maximumFractionDigits: precise && value > 0 && value < 0.01 ? 6 : 2,
      }).format(value)}
    </span>
  );
}

export function relativeTime(value: string | undefined): string {
  if (!value || Number.isNaN(Date.parse(value))) return "Time unavailable";
  const seconds = Math.max(
    0,
    Math.floor((Date.now() - Date.parse(value)) / 1000),
  );
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

export function Timestamp({ value }: { value: string | undefined }) {
  return (
    <time
      dateTime={value}
      title={
        value && !Number.isNaN(Date.parse(value))
          ? new Date(value).toLocaleString()
          : undefined
      }
    >
      {relativeTime(value)}
    </time>
  );
}

export function shortDigest(value?: string, length = 12): string {
  if (!value) return "Not recorded";
  const raw = value.replace(/^sha256:/, "");
  return raw.length > length ? `${raw.slice(0, length)}…` : raw;
}

export function Digest({ value, label }: { value?: string; label?: string }) {
  return (
    <code
      className="digest"
      title={value}
      aria-label={label ? `${label}: ${value ?? "not recorded"}` : undefined}
    >
      {shortDigest(value)}
    </code>
  );
}

export interface ScorePoint {
  id: string;
  label: string;
  value: number;
  samples: number;
  selected: boolean;
  baseline: boolean;
}

export function ComparisonChart({ points }: { points: ScorePoint[] }) {
  const titleId = useId();
  const descId = useId();
  const figureRef = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(680);
  useEffect(() => {
    const figure = figureRef.current;
    if (!figure || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(260, Math.round(entry.contentRect.width)));
    });
    observer.observe(figure);
    return () => observer.disconnect();
  }, []);
  const height = 192;
  const left = 38;
  const right = 20;
  const top = 14;
  const bottom = 38;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const baseline = points.find((point) => point.baseline);
  const x = (index: number) =>
    left + ((index + 0.5) / points.length) * plotWidth;
  const y = (value: number) =>
    top + (1 - Math.min(1, Math.max(0, value))) * plotHeight;
  const barWidth = Math.min(
    52,
    (plotWidth / Math.max(points.length, 1)) * 0.44,
  );
  return (
    <figure className="comparison-figure" ref={figureRef}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-labelledby={`${titleId} ${descId}`}
      >
        <title id={titleId}>Candidate success rates</title>
        <desc id={descId}>
          {points
            .map(
              (point) =>
                `${point.label}: ${(point.value * 100).toFixed(1)} percent from ${point.samples} cases${point.baseline ? ", baseline" : ""}${point.selected ? ", search incumbent" : ""}`,
            )
            .join(". ")}
          . This chart uses a zero to one hundred percent axis.
        </desc>
        {[0, 0.5, 1].map((tick) => (
          <g key={tick}>
            <line
              x1={left}
              x2={width - right}
              y1={y(tick)}
              y2={y(tick)}
              className="chart-grid"
            />
            <text
              x={left - 9}
              y={y(tick) + 3}
              textAnchor="end"
              className="chart-axis"
            >
              {tick * 100}%
            </text>
          </g>
        ))}
        {baseline && (
          <line
            x1={left}
            x2={width - right}
            y1={y(baseline.value)}
            y2={y(baseline.value)}
            className="chart-baseline"
          />
        )}
        {points.map((point, index) => (
          <g key={point.id}>
            <rect
              x={x(index) - barWidth / 2}
              y={y(point.value)}
              width={barWidth}
              height={Math.max(0, top + plotHeight - y(point.value))}
              rx="3"
              className={
                point.selected
                  ? "chart-bar-selected"
                  : point.baseline
                    ? "chart-bar-baseline"
                    : "chart-bar"
              }
            >
              <title>
                {point.label}: {(point.value * 100).toFixed(1)}% (
                {point.samples} cases)
              </title>
            </rect>
            <text
              x={x(index)}
              y={Math.max(10, y(point.value) - 6)}
              textAnchor="middle"
              className="chart-value"
            >
              {(point.value * 100).toFixed(0)}%
            </text>
            <text
              x={x(index)}
              y={height - 17}
              textAnchor="middle"
              className="chart-axis"
            >
              {point.baseline ? "Baseline" : `C${index}`}
            </text>
          </g>
        ))}
      </svg>
      <figcaption>
        <span>
          <i className="legend-swatch baseline" />
          Baseline
        </span>
        <span>
          <i className="legend-swatch candidate" />
          Candidate
        </span>
        <span>
          <i className="legend-swatch selected" />
          Search incumbent
        </span>
      </figcaption>
    </figure>
  );
}
