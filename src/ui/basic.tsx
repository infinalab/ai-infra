import katex from 'katex';
import { Fragment, useId, useMemo, type ReactNode } from 'react';
import { fill, useT, type L, type Vars } from '@/app/i18n';

export function Tex({ children, block }: { children: string; block?: boolean }) {
  const html = useMemo(() => katex.renderToString(children, { displayMode: !!block, throwOnError: false, output: 'htmlAndMathml' }), [children, block]);
  return block ? <div className="tex-block" dangerouslySetInnerHTML={{ __html: html }} /> : <span className="tex" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Render a plain string with **bold**, `code` and $math$. */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\$[^$]+\$)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p.startsWith('`') && p.length > 1 ? <code key={i}>{p.slice(1, -1)}</code> : p.startsWith('$') && p.length > 1 ? <Tex key={i}>{p.slice(1, -1)}</Tex> : <Fragment key={i}>{p}</Fragment>,
      )}
    </>
  );
}

/** Inline bilingual copy with **bold**, `code` and $math$. */
export function Rich({ s, vars }: { s: L; vars?: Vars }) {
  const t = useT();
  return <RichText text={vars ? fill(t(s), vars) : t(s)} />;
}

export function P({ s, vars, className }: { s: L; vars?: Vars; className?: string }) {
  return (
    <p className={className}>
      <Rich s={s} vars={vars} />
    </p>
  );
}

/** A slider and a number input bound to the same value, so the value can be dragged or typed. */
export function NumField(props: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; unit?: string; hint?: string; testId?: string }) {
  const id = useId();
  const step = props.step ?? 1;
  const commit = (raw: number) => {
    if (!Number.isFinite(raw)) return;
    const snapped = Math.round(raw / step) * step;
    props.onChange(Math.min(props.max, Math.max(props.min, Number(snapped.toFixed(6)))));
  };
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <div className="field-row">
        <input id={id} type="range" min={props.min} max={props.max} step={step} value={props.value} onChange={(e) => commit(Number(e.target.value))} data-testid={props.testId} />
        <input type="number" className="num" aria-label={props.label} min={props.min} max={props.max} step={step} value={props.value} onChange={(e) => e.target.value !== '' && commit(Number(e.target.value))} data-testid={props.testId ? `${props.testId}-num` : undefined} />
        {props.unit && <span className="unit">{props.unit}</span>}
      </div>
      {props.hint && <p className="hint">{props.hint}</p>}
    </div>
  );
}

export function Select<T extends string>(props: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; hint?: string; testId?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <select id={id} value={props.value} onChange={(e) => props.onChange(e.target.value as T)} data-testid={props.testId}>
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {props.hint && <p className="hint">{props.hint}</p>}
    </div>
  );
}

/** A small set of mutually exclusive buttons. */
export function Segmented<T extends string | number>(props: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; hint?: string; testId?: string }) {
  return (
    <div className="field">
      <span className="field-label">{props.label}</span>
      <div className="seg" role="group" aria-label={props.label}>
        {props.options.map((o) => (
          <button key={String(o.value)} type="button" aria-pressed={props.value === o.value} onClick={() => props.onChange(o.value)} data-testid={props.testId ? `${props.testId}-${o.value}` : undefined}>
            {o.label}
          </button>
        ))}
      </div>
      {props.hint && <p className="hint">{props.hint}</p>}
    </div>
  );
}

export function Toggle(props: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; testId?: string }) {
  const id = useId();
  return (
    <div className="field toggle">
      <input id={id} type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} data-testid={props.testId} />
      <label htmlFor={id}>{props.label}</label>
      {props.hint && <p className="hint">{props.hint}</p>}
    </div>
  );
}

export type Tone = 'good' | 'bad' | 'warn' | 'info';

/** One labelled number with its unit. Charts never stand alone: the key numbers are also shown as text. */
export function Stat(props: { label: string; value: ReactNode; unit?: string; tone?: Tone; note?: string; testId?: string }) {
  return (
    <div className={`stat${props.tone ? ` tone-${props.tone}` : ''}`} data-testid={props.testId}>
      <div className="stat-label">{props.label}</div>
      <div className="stat-value">
        {props.value}
        {props.unit && <span className="unit"> {props.unit}</span>}
      </div>
      {props.note && <div className="stat-note">{props.note}</div>}
    </div>
  );
}
export const Stats = ({ children }: { children: ReactNode }) => <div className="stats">{children}</div>;

export function Callout({ tone = 'info', title, children, testId }: { tone?: Tone; title?: string; children: ReactNode; testId?: string }) {
  return (
    <div className={`callout tone-${tone}`} role={tone === 'bad' ? 'alert' : 'note'} data-testid={testId}>
      {title && <strong className="callout-title">{title}</strong>}
      <div>{children}</div>
    </div>
  );
}

/**
 * The four signal kinds plus fault and wait keep one colour and one shape across the whole site:
 * data ■, compute ●, communication ◆, control ▲, fault ✕, wait ▨.
 */
export type KindId = 'data' | 'compute' | 'comm' | 'control' | 'fault' | 'wait';
export const KIND_LABEL: Record<KindId, L> = {
  data: { zh: '数据', en: 'Data' },
  compute: { zh: '计算', en: 'Compute' },
  comm: { zh: '通信', en: 'Communication' },
  control: { zh: '管理信号', en: 'Control' },
  fault: { zh: '故障', en: 'Fault' },
  wait: { zh: '等待', en: 'Wait' },
};
export const KIND_GLYPH: Record<KindId, string> = { data: '■', compute: '●', comm: '◆', control: '▲', fault: '✕', wait: '▨' };

export function Kind({ k, children }: { k: KindId; children?: ReactNode }) {
  const t = useT();
  return (
    <span className={`kind k-${k}`}>
      <span className="kind-glyph" aria-hidden="true">
        {KIND_GLYPH[k]}
      </span>
      {children ?? t(KIND_LABEL[k])}
    </span>
  );
}
export function Legend({ kinds, extra }: { kinds: KindId[]; extra?: ReactNode }) {
  return (
    <div className="legend">
      {kinds.map((k) => (
        <Kind key={k} k={k} />
      ))}
      {extra}
    </div>
  );
}

export function Btn(props: { children: ReactNode; onClick?: () => void; primary?: boolean; disabled?: boolean; testId?: string; title?: string; pressed?: boolean }) {
  return (
    <button type="button" className={`btn${props.primary ? ' primary' : ''}`} onClick={props.onClick} disabled={props.disabled} data-testid={props.testId} title={props.title} aria-pressed={props.pressed}>
      {props.children}
    </button>
  );
}

/** A simple accessible table; the text alternative for any canvas that gets hard to read on a phone. */
export function DataTable({ head, rows, caption, compact }: { head: ReactNode[]; rows: ReactNode[][]; caption?: string; compact?: boolean }) {
  return (
    <div className="table-wrap">
      <table className={compact ? 'compact' : undefined}>
        {caption && <caption>{caption}</caption>}
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
