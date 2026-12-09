import type { L } from '@/app/i18n';

/** A number or state read from the simulation, shown as evidence or as a before/after comparison. */
export interface Metric {
  label: L;
  value: string;
  /** Marks the values that show the problem (bad) or its absence (good). */
  tone?: 'good' | 'bad' | 'warn';
}

export interface Outcome {
  metrics: Metric[];
  /** Decided by a transparent rule over the simulated metrics, stated in `rule`. */
  resolved: boolean;
  /** What actually changed in the simulated system, in one or two sentences. */
  note: L;
}

/**
 * A deterministic incident. Everything shown is computed by the engines when the page renders:
 * `baseline()` runs the faulty configuration, each fix runs a modified configuration.
 * Checking is rule-based and transparent; there is no AI scoring.
 */
export interface IncidentDef {
  id: string; // 'i1' … 'i6'
  n: number;
  title: L;
  /** Chapter ids this incident draws on. */
  chapters: string[];
  /** Panel id where the learner can explore the same model freely. */
  panel: string;
  /** What the on-call engineer sees first. */
  symptom: L[];
  /** Faulty configuration, run through the engine. */
  baseline: () => Outcome;
  /**
   * Observations the learner may open. `supports` says what the observation tells you; `key` marks
   * the ones needed to separate the real cause from the look-alikes. Values come from the engine.
   */
  evidence: () => { id: string; label: L; value: string; key: boolean; supports: L }[];
  hypotheses: { id: string; label: L; correct: boolean; feedback: L }[];
  /** One-change fixes. Some help, some do nothing, some make things worse; the engine decides. */
  fixes: { id: string; label: L; run: () => Outcome }[];
  /** The rule that decides `resolved`, in words. */
  rule: L;
  explanation: L[];
  /** A metric that would rule out a competing explanation. */
  nextMetric: L;
  /** Reference answer for the free-text reflection. */
  reference: L;
}
