import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import './chart.css';
import {metricValue,formatMetric} from './research-engine.js';

function chartDomain(values) {
  const lo=Math.min(...values),hi=Math.max(...values),pad=Math.max(Math.abs(hi)*.025,(hi-lo)*.15,.001);
  const min=lo-pad,max=hi+pad;
  return {min,max,ticks:Array.from({length:4},(_,i)=>min+(max-min)*i/3)};
}

/** Browser-local visualization of demo evaluation scores; no confidence claims. */
export default function ImprovementChart({ trials = [], baseline = 78.4, selectedId, onSelect, compact = false, metric = 'Task quality', objective = {metric:'task_quality',direction:'maximize',unit:'points'} }) {
  const scoreText=value=>formatMetric(value,objective);
  const container = useRef(null);
  const rawId = useId();
  const chartId = `experiment-chart-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [width, setWidth] = useState(720);
  const [hoveredId, setHoveredId] = useState(null);
  const [focusedId, setFocusedId] = useState(null);
  const height = compact ? 146 : 220;

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(200, node.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const scored = useMemo(() => trials
    .filter(trial => Number.isFinite(metricValue(trial,objective.metric)))
    .map((trial, index) => ({ ...trial, seq: Number.isFinite(trial.seq) ? trial.seq : index + 1, plotScore: metricValue(trial,objective.metric), score:metricValue(trial,objective.metric) }))
    .sort((a, b) => a.seq - b.seq), [trials,objective.metric]);
  const safeBaseline = Number.isFinite(baseline) ? baseline : 0;
  const { min, max, ticks } = chartDomain([safeBaseline, ...scored.map(trial => trial.plotScore)]);
  const left = 57;
  const right = 16;
  const top = 22;
  const bottom = height - 29;
  const plotWidth = Math.max(1, width - left - right);
  const firstSeq = scored[0]?.seq ?? 1;
  const lastSeq = scored.at(-1)?.seq ?? 1;
  const x = seq => left + ((seq - firstSeq) / Math.max(1, lastSeq - firstSeq)) * plotWidth;
  const y = value => bottom - ((value - min) / (max - min)) * (bottom - top);
  let bestScore = safeBaseline;
  const series = scored.map(trial => {
    if (!['failed','rejected','cancelled'].includes(trial.decision) && trial.eligible === true) bestScore = objective.direction==='minimize'?Math.min(bestScore,trial.plotScore):Math.max(bestScore,trial.plotScore);
    return { ...trial, best: bestScore, px: x(trial.seq), py: y(trial.plotScore) };
  });
  const points = series.map(trial => `${trial.px},${trial.py}`).join(' ');
  const bestPath = series.length
    ? `M ${series[0].px} ${y(safeBaseline)} ${series.map(trial => `H ${trial.px} V ${y(trial.best)}`).join(' ')}`
    : '';
  const fillPath = series.length
    ? `${bestPath} L ${series.at(-1).px} ${bottom} L ${series[0].px} ${bottom} Z`
    : '';
  const activeId = hoveredId ?? focusedId ?? selectedId;
  const active = series.find(trial => trial.id === activeId);
  const xCount = Math.min(width < 410 ? 3 : 5, series.length);
  const xTicks = [...new Set(Array.from({ length: xCount }, (_, index) => (
    series[Math.round(index / Math.max(1, xCount - 1) * Math.max(0, series.length - 1))]?.seq
  )).filter(value => value != null))];
  const activate = trial => onSelect?.(trial.id);
  const blocked = trial => trial.eligible === false || trial.decision === 'failed';

  if (!scored.length) {
    return <div className="chart-empty" role="status"><strong>No scored trials yet</strong><span>The first completed evaluation will start the improvement curve.</span></div>;
  }

  return <div className={`chart-component${compact ? ' chart-component-compact' : ''}`} ref={container}>
    <div className="chart-plot" style={{ height }}>
      <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-labelledby={`${chartId}-title ${chartId}-description`}>
        <title id={`${chartId}-title`}>{`${metric} over ${series.length} scored trials`}</title>
        <desc id={`${chartId}-description`}>{metric}, {objective.direction==='minimize'?'lower':'higher'} is better. Gray points show all scored candidates. Orange steps show the best eligible score, excluding failed or blocked candidates. The baseline is {scoreText(safeBaseline)}. Select a candidate to inspect its evidence.</desc>
        <defs><linearGradient id={`${chartId}-fill`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#ef7625" stopOpacity=".13"/><stop offset="100%" stopColor="#ef7625" stopOpacity=".015"/></linearGradient></defs>
        {ticks.map(tick => <g key={tick}><line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} className="chart-grid"/><text x={left - 10} y={y(tick) + 4} textAnchor="end" className="chart-axis">{scoreText(tick)}</text></g>)}
        <path d={fillPath} fill={`url(#${chartId}-fill)`}/>
        <line x1={left} x2={width - right} y1={y(safeBaseline)} y2={y(safeBaseline)} className="chart-baseline"/>
        {!compact && <text x={left + 6} y={Math.max(top + 10, y(safeBaseline) - 8)} className="chart-baseline-label">Baseline {scoreText(safeBaseline)}</text>}
        <polyline points={points} className="chart-trial-line"/>
        <path d={bestPath} className="chart-best-line"/>
        {active && <line x1={active.px} x2={active.px} y1={top} y2={bottom} className="chart-selection-line"/>}
        {series.map(trial => <g key={trial.id} className={`chart-point${blocked(trial) ? ' chart-point-blocked' : ''}${active?.id === trial.id ? ' chart-point-active' : ''}`} role="button" tabIndex={0} aria-label={`Trial ${trial.seq}, ${trial.label || trial.id}, ${metric} ${scoreText(trial.score)}${blocked(trial) ? ', blocked from selection' : ''}. Inspect candidate.`} aria-pressed={selectedId === trial.id} onClick={() => activate(trial)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(trial); } }} onMouseEnter={() => setHoveredId(trial.id)} onMouseLeave={() => setHoveredId(null)} onFocus={() => setFocusedId(trial.id)} onBlur={() => setFocusedId(null)}>
          <circle cx={trial.px} cy={trial.py} r={11} className="chart-hit-target"/>
          <circle cx={trial.px} cy={trial.py} r={active?.id === trial.id ? 5.5 : 3.5} className={`chart-visible-point${trial.plotScore === trial.best && !blocked(trial) ? ' chart-best-point' : ''}`}/>
          {blocked(trial) && <path d={`M ${trial.px - 2} ${trial.py - 2} l 4 4 M ${trial.px + 2} ${trial.py - 2} l -4 4`} className="chart-blocked-cross"/>}
          <title>{`#${String(trial.seq).padStart(3, '0')} · ${trial.label || trial.id} · ${metric}: ${scoreText(trial.score)}${blocked(trial) ? ' · Blocked' : ''}`}</title>
        </g>)}
        {xTicks.map(seq => <text key={seq} x={x(seq)} y={height - 8} textAnchor="middle" className="chart-axis">{String(seq).padStart(2, '0')}</text>)}
      </svg>
      {active && <div className="chart-tooltip" role="tooltip" aria-label={`${metric}: ${scoreText(active.score)}`} style={{ left: `${Math.max(12, Math.min(width - Math.min(248, width - 24) - 12, active.px - 60))}px`, top: `${active.py < 75 ? Math.min(height - 78, active.py + 17) : Math.max(0, active.py - 74)}px` }}>
        <div className="chart-tooltip-heading"><span>Trial {String(active.seq).padStart(3, '0')}</span><strong title={metric}>{scoreText(active.score)}<small> {objective.unit}</small></strong></div>
        <span className="chart-tooltip-name">{active.label || active.id}</span>
        {blocked(active) && <span className="chart-tooltip-blocked">Blocked · excluded from best eligible</span>}
      </div>}
    </div>
    <div className="chart-legend"><span><i className="chart-legend-best"/>Best eligible</span><span><i className="chart-legend-trial"/>All trials</span><span className="chart-legend-baseline"><i/>Baseline</span><span className="chart-axis-label">Trial</span></div>
  </div>;
}
