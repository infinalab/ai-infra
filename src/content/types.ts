import type { ComponentType } from 'react';
import type { L } from '@/app/i18n';

export type PathId = 'data' | 'pretrain' | 'platform' | 'distributed';
export type LabId = 'a' | 'b' | 'c' | 'd' | 'e' | 'f';

/** Building blocks of the "deeper mechanism" part of a chapter. */
export type Block =
  | { t: 'p'; s: L }
  | { t: 'h'; s: L }
  | { t: 'list'; items: L[] }
  /** Display formula (KaTeX source) with the meaning and unit of every symbol next to it. */
  | { t: 'tex'; tex: string; where?: L[] }
  /** `pseudocode` is never claimed to run; `illustrative` is real-API-shaped code that was not executed here. */
  | { t: 'code'; lang: string; kind: 'pseudocode' | 'illustrative'; code: string; caption?: L }
  | { t: 'table'; head: L[]; rows: L[][] }
  | { t: 'note'; s: L };

export interface InterviewItem {
  /** Question, in English only. */
  q: string;
  /** What the question is really probing, in Chinese. */
  explainZh: string;
  /** Reference answer in English. States conditions and trade-offs; not a script to memorise. */
  answerEn: string;
  followUps: string[];
  mistakes: L[];
}

/** Every chapter follows the same nine-part structure. */
export interface Chapter {
  id: string; // 'c01' … 'c10'
  n: number;
  path: PathId;
  title: L;
  question: L;
  /** 1. A concrete problem or failure symptom. */
  scenario: L[];
  /** 2. Predict before running the experiment. Exactly one option is correct. */
  predict: { prompt: L; options: { label: L; correct: boolean; feedback: L }[] };
  /** 3. Panels (ids from the lab registry) embedded in the chapter, in order, each with a task to try. */
  panels: { id: string; task: L }[];
  /** 4. Plain-words explanation: what problem does this component solve. */
  plain: L[];
  /** 5. Deeper mechanism: data structures, state, formulas, communication steps. */
  deep: { title: L; blocks: Block[] }[];
  /** 6. Options, when to use each, what it costs. */
  tradeoffs: { option: L; when: L; cost: L }[];
  /** 7. Link to classic data engineering and where the analogy stops. */
  bridge: { concept: L; link: L; boundary: L }[];
  /** 8. One transfer question and interview questions. */
  transfer: { q: L; a: L };
  interview: InterviewItem[];
  /** 9. Source ids (content/sources.ts), model assumptions and scope of the simulation. */
  sources: string[];
  assumptions: L[];
  /** Optional cards on related topics outside the main line (MoE, multimodal, SFT, RL, inference). */
  extensions?: { title: L; body: L }[];
}

/** One operable panel of a lab. Panels are embedded in chapters and listed on the lab page. */
export interface PanelDef {
  /** Globally unique, e.g. 'b.packing'. */
  id: string;
  lab: LabId;
  /** URL segment under the lab, e.g. 'packing' → #/labs/b/packing */
  slug: string;
  title: L;
  blurb: L;
  load: () => Promise<{ default: ComponentType }>;
}

export interface Term {
  term: string; // English term, also the sort and search key
  zh: string; // Chinese name
  def: L;
  /** Chapter id where the term is explained. */
  chapter: string;
  /** Terms that are easy to confuse with this one. */
  notSameAs?: string[];
}
