import type { ReactNode } from 'react';
import { num } from '@/app/i18n';
import { KIND_GLYPH, type KindId } from './basic';

/** Horizontal bars with the value written next to each bar. */
export function Bars(props: { items: { label: string; value: number; kind?: KindId; note?: string }[]; max?: number; unit?: string; format?: (v: number) => string; testId?: string }) {
  const max = props.max ?? Math.max(1e-9, ...props.items.map((i) => i.value));
  const f = props.format ?? ((v: number) => num(v));
  return (
    <div className="bars" data-testid={props.testId}>
      {props.items.map((it, i) => (
        <div className="bar-row" key={i}>
          <span className="bar-label">{it.label}</span>
          <span className="bar-track">
            <span className={`bar-fill k-${it.kind ?? 'data'}`} style={{ width: `${Math.max(0, Math.min(100, (it.value / max) * 100))}%` }} />
          </span>
          <span className="bar-value">
            {f(it.value)}
            {props.unit ? ` ${props.unit}` : ''}
            {it.note ? ` · ${it.note}` : ''}
          </span>
        </div>
      ))}
    </div>
  );
}

/** One stacked bar with a legend that carries label, glyph and value for each part. */
export function StackBar(props: { parts: { label: string; value: number; kind: KindId; hatch?: boolean }[]; format?: (v: number) => string; total?: number; testId?: string }) {
  const total = props.total ?? props.parts.reduce((s, p) => s + p.value, 0);
  const f = props.format ?? ((v: number) => num(v));
  return (
    <div className="stack" data-testid={props.testId}>
      <div className="stack-bar" role="img" aria-label={props.parts.map((p) => `${p.label} ${f(p.value)}`).join(', ')}>
        {props.parts
          .filter((p) => p.value > 0)
          .map((p, i) => (
            <span key={i} className={`stack-part k-${p.kind}${p.hatch ? ' hatch' : ''}`} style={{ width: `${total > 0 ? (p.value / total) * 100 : 0}%` }} title={`${p.label}: ${f(p.value)}`} />
          ))}
      </div>
      <ul className="stack-legend">
        {props.parts.map((p, i) => (
          <li key={i}>
            <span className={`kind k-${p.kind}`}>
              <span className="kind-glyph" aria-hidden="true">
                {KIND_GLYPH[p.kind]}
              </span>
              {p.label}
            </span>
            <b>{f(p.value)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface Series {
  name: string;
  points: [number, number][];
  kind?: KindId;
  dash?: boolean;
  /** Draw as steps (value holds until the next point), for queues and counters. */
  step?: boolean;
}

/** Small SVG line chart with labelled axes. Each series differs by colour and by dash pattern or name label. */
export function LineChart(props: { series: Series[]; xLabel: string; yLabel: string; height?: number; cursorX?: number; yMax?: number; yMin?: number; hLines?: { y: number; label: string }[]; testId?: string; ariaLabel: string }) {
  const W = 640;
  const H = props.height ?? 220;
  const m = { l: 52, r: 14, t: 12, b: 36 };
  const all = props.series.flatMap((s) => s.points);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const x0 = Math.min(...xs, 0);
  const x1 = Math.max(...xs, x0 + 1e-9);
  const y0 = props.yMin ?? Math.min(0, ...ys);
  const y1 = props.yMax ?? Math.max(...ys, ...(props.hLines ?? []).map((h) => h.y), y0 + 1e-9) * 1.05;
  const sx = (x: number) => m.l + ((x - x0) / (x1 - x0)) * (W - m.l - m.r);
  const sy = (y: number) => H - m.b - ((y - y0) / (y1 - y0)) * (H - m.t - m.b);
  const path = (s: Series) => {
    let d = '';
    s.points.forEach(([x, y], i) => {
      if (i === 0) d += `M${sx(x).toFixed(1)},${sy(y).toFixed(1)}`;
      else if (s.step) d += `H${sx(x).toFixed(1)}V${sy(y).toFixed(1)}`;
      else d += `L${sx(x).toFixed(1)},${sy(y).toFixed(1)}`;
    });
    return d;
  };
  const ticks = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
  return (
    <figure className="chart" data-testid={props.testId}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={props.ariaLabel}>
        {ticks(y0, y1, 4).map((y, i) => (
          <g key={i}>
            <line x1={m.l} x2={W - m.r} y1={sy(y)} y2={sy(y)} className="grid" />
            <text x={m.l - 6} y={sy(y) + 4} textAnchor="end" className="tick">
              {num(y, y1 - y0 < 10 ? 1 : 0)}
            </text>
          </g>
        ))}
        {ticks(x0, x1, 5).map((x, i) => (
          <text key={i} x={sx(x)} y={H - m.b + 16} textAnchor="middle" className="tick">
            {num(x, x1 - x0 < 10 ? 1 : 0)}
          </text>
        ))}
        {(props.hLines ?? []).map((h, i) => (
          <g key={i}>
            <line x1={m.l} x2={W - m.r} y1={sy(h.y)} y2={sy(h.y)} className="hline" />
            <text x={W - m.r - 4} y={sy(h.y) - 4} textAnchor="end" className="tick">
              {h.label}
            </text>
          </g>
        ))}
        {props.series.map((s, i) => (
          <path key={i} d={path(s)} className={`line k-${s.kind ?? 'data'}`} strokeDasharray={s.dash ? '6 4' : undefined} fill="none" />
        ))}
        {props.cursorX !== undefined && <line x1={sx(props.cursorX)} x2={sx(props.cursorX)} y1={m.t} y2={H - m.b} className="cursor" />}
        <text x={(m.l + W - m.r) / 2} y={H - 4} textAnchor="middle" className="axis">
          {props.xLabel}
        </text>
        <text x={12} y={(m.t + H - m.b) / 2} textAnchor="middle" className="axis" transform={`rotate(-90 12 ${(m.t + H - m.b) / 2})`}>
          {props.yLabel}
        </text>
      </svg>
      <figcaption className="chart-legend">
        {props.series.map((s, i) => (
          <span key={i} className={`kind k-${s.kind ?? 'data'}`}>
            <svg width="26" height="8" aria-hidden="true">
              <line x1="0" x2="26" y1="4" y2="4" className={`line k-${s.kind ?? 'data'}`} strokeDasharray={s.dash ? '6 4' : undefined} />
            </svg>
            {s.name}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

export interface Seg {
  id: string;
  lane: string;
  t0: number;
  t1: number;
  kind: KindId;
  /** Short text drawn inside the segment when it is wide enough. */
  label?: string;
  /** Full description for the tooltip and for assistive technology. */
  title?: string;
}

/**
 * Gantt-style timeline: one row per lane (a rank, a worker, a stage), segments typed by kind.
 * Segments are buttons: clicking or pressing Enter selects one so that an inspector can explain it.
 * Wait segments are hatched as well as coloured.
 */
export function Timeline(props: { lanes: { id: string; label: string }[]; segs: Seg[]; tMax: number; unit: string; cursor?: number; selected?: string | null; onSelect?: (id: string) => void; testId?: string; ariaLabel: string; extra?: ReactNode }) {
  const W = 720;
  const laneH = 30;
  const m = { l: 92, r: 10, t: 8, b: 30 };
  const H = m.t + m.b + props.lanes.length * laneH;
  const sx = (t: number) => m.l + (t / Math.max(props.tMax, 1e-9)) * (W - m.l - m.r);
  const laneY = new Map(props.lanes.map((l, i) => [l.id, m.t + i * laneH]));
  const ticks = Array.from({ length: 6 }, (_, i) => (props.tMax * i) / 5);
  return (
    <figure className="chart timeline" data-testid={props.testId}>
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={props.ariaLabel}>
        <defs>
          <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(255,255,255,0.55)" strokeWidth="2" />
          </pattern>
        </defs>
        {props.lanes.map((l) => (
          <g key={l.id}>
            <rect x={m.l} y={laneY.get(l.id)! + 3} width={W - m.l - m.r} height={laneH - 6} className="lane" />
            <text x={m.l - 8} y={laneY.get(l.id)! + laneH / 2 + 4} textAnchor="end" className="tick">
              {l.label}
            </text>
          </g>
        ))}
        {props.segs.map((s) => {
          const y = laneY.get(s.lane);
          if (y === undefined) return null;
          const x = sx(s.t0);
          const w = Math.max(1.5, sx(s.t1) - x);
          const sel = props.selected === s.id;
          const label = s.title ?? `${s.label ?? s.kind}: ${num(s.t0)}–${num(s.t1)} ${props.unit}`;
          return (
            <g
              key={s.id}
              className={`seg-g${sel ? ' sel' : ''}${props.onSelect ? ' clickable' : ''}`}
              tabIndex={props.onSelect ? 0 : undefined}
              role={props.onSelect ? 'button' : undefined}
              aria-label={label}
              aria-pressed={props.onSelect ? sel : undefined}
              data-seg={s.id}
              data-kind={s.kind}
              onClick={() => props.onSelect?.(s.id)}
              onKeyDown={(e) => {
                if (props.onSelect && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  props.onSelect(s.id);
                }
              }}
            >
              <title>{label}</title>
              <rect x={x} y={y + 5} width={w} height={laneH - 10} rx={2} className={`seg k-${s.kind}`} />
              {s.kind === 'wait' && <rect x={x} y={y + 5} width={w} height={laneH - 10} rx={2} fill="url(#hatch)" pointerEvents="none" />}
              {s.label && w > s.label.length * 6.2 + 6 && (
                <text x={x + w / 2} y={y + laneH / 2 + 4} textAnchor="middle" className="seg-label">
                  {s.label}
                </text>
              )}
            </g>
          );
        })}
        {ticks.map((t, i) => (
          <text key={i} x={sx(t)} y={H - m.b + 14} textAnchor={i === ticks.length - 1 ? 'end' : 'middle'} className="tick">
            {num(t, props.tMax < 10 ? 1 : 0)}
          </text>
        ))}
        <text x={(m.l + W - m.r) / 2} y={H - 3} textAnchor="middle" className="axis">
          {props.unit}
        </text>
        {props.cursor !== undefined && <line x1={sx(props.cursor)} x2={sx(props.cursor)} y1={m.t} y2={H - m.b} className="cursor" />}
      </svg>
      {props.extra}
    </figure>
  );
}
