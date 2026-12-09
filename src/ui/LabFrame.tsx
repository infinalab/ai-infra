import { useState, type ReactNode } from 'react';
import { useT, type L } from '@/app/i18n';
import type { Playback } from '@/app/playback';
import { Btn, Rich } from './basic';
import { ui } from '@/content/common';

/** What LabFrame needs from a lab's configuration hook. */
export interface FrameConfig {
  reset: () => void;
  share: () => string;
  degraded: boolean;
}

/**
 * Shared shell of every lab panel: title, controls, view, inspector, a written result,
 * the model-assumption panel, and Reset / Share. Time-based panels pass a `playback`
 * to get Play / Pause / Step / speed controls.
 */
export function LabFrame(props: {
  id: string;
  title: L;
  intro?: L;
  /** Stated limits of the model behind this panel. Always visible on demand. */
  assumptions: L[];
  config?: FrameConfig;
  /** Extra reset work beyond the configuration (e.g. clearing a selection). */
  onReset?: () => void;
  playback?: Playback;
  /** Label for the playback position, e.g. "t = 120 ms" or "event 4 / 30". */
  playbackLabel?: string;
  controls?: ReactNode;
  inspector?: ReactNode;
  /** The conclusion in words and numbers; charts never carry it alone. */
  result?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const pb = props.playback;
  const share = async () => {
    if (!props.config) return;
    const url = props.config.share();
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt(t(ui.copyLink), url);
    }
  };
  return (
    <section className="lab" data-testid={`lab-${props.id}`} aria-label={t(props.title)}>
      <header className="lab-head">
        <div>
          <h3>{t(props.title)}</h3>
          {props.intro && (
            <p className="lab-intro">
              <Rich s={props.intro} />
            </p>
          )}
        </div>
        <div className="lab-actions">
          {props.config && (
            <Btn onClick={share} testId={`share-${props.id}`}>
              {copied ? t(ui.copied) : t(ui.share)}
            </Btn>
          )}
          <Btn
            onClick={() => {
              props.config?.reset();
              props.onReset?.();
              pb?.reset();
            }}
            testId={`reset-${props.id}`}
          >
            {t(ui.reset)}
          </Btn>
        </div>
      </header>
      {props.config?.degraded && <p className="lab-note">{t(ui.degraded)}</p>}
      <div className={`lab-body${props.inspector ? ' with-inspector' : ''}`}>
        {props.controls && <div className="lab-controls">{props.controls}</div>}
        <div className="lab-view">
          {pb && (
            <div className="playbar" role="group" aria-label={t(ui.playback)}>
              <Btn onClick={pb.playing ? pb.pause : pb.play} primary testId={`play-${props.id}`}>
                {pb.playing ? t(ui.pause) : t(ui.play)}
              </Btn>
              <Btn onClick={pb.back} disabled={pb.i === 0} testId={`back-${props.id}`}>
                {t(ui.stepBack)}
              </Btn>
              <Btn onClick={pb.step} disabled={pb.atEnd} testId={`step-${props.id}`}>
                {t(ui.step)}
              </Btn>
              <Btn onClick={pb.reset} testId={`rewind-${props.id}`}>
                {t(ui.rewind)}
              </Btn>
              <label className="speed">
                {t(ui.speed)}
                <select value={pb.speed} onChange={(e) => pb.setSpeed(Number(e.target.value))}>
                  {[0.5, 1, 2, 4].map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
              </label>
              {props.playbackLabel && (
                <span className="playbar-pos" aria-live="polite" data-testid={`pos-${props.id}`}>
                  {props.playbackLabel}
                </span>
              )}
            </div>
          )}
          {props.children}
        </div>
        {props.inspector && (
          <aside className="lab-inspector" aria-label={t(ui.inspector)}>
            <h4>{t(ui.inspector)}</h4>
            {props.inspector}
          </aside>
        )}
      </div>
      {props.result && (
        <div className="lab-result" aria-live="polite">
          <h4>{t(ui.whatChanged)}</h4>
          {props.result}
        </div>
      )}
      <details className="lab-assume">
        <summary>{t(ui.assumptions)}</summary>
        <ul>
          {props.assumptions.map((a, i) => (
            <li key={i}>
              <Rich s={a} />
            </li>
          ))}
          <li>{t(ui.assumeFooter)}</li>
        </ul>
      </details>
    </section>
  );
}

/** Key–value list used inside inspectors. */
export function KV({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
