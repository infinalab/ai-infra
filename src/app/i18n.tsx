import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'en' | 'zh';
/** Every piece of copy is a pair; components never hold display text of their own. */
export interface L {
  en: string;
  zh: string;
}
export type Vars = Record<string, string | number>;

const KEY = 'aiinfra.lang';
const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: 'zh', setLang: () => {} });

function initial(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'en' || v === 'zh') return v;
  } catch {
    /* storage unavailable */
  }
  return 'zh';
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, set] = useState<Lang>(initial);
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = lang === 'zh' ? '从数据到梯度｜AI 基础设施交互实验室' : 'From Data to Gradients — An Interactive AI Infrastructure Lab';
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    set(l);
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* ignore */
    }
  }, []);
  const value = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useLang = () => useContext(Ctx);

export function fill(s: string, vars?: Vars): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Translate a copy pair, with optional {name} placeholders. */
export function useT() {
  const { lang } = useLang();
  return useCallback((s: L, vars?: Vars) => fill(s[lang], vars), [lang]);
}

/** Shorthand for building a copy pair. */
export const l = (zh: string, en: string): L => ({ zh, en });

/** Number formatting shared by every view: fixed maximum decimals, a real minus sign, thousands separators. */
export function num(x: number, digits = 2): string {
  if (!Number.isFinite(x)) return '–';
  const r = Math.round(x * 10 ** digits) / 10 ** digits;
  const s = (Object.is(r, -0) ? 0 : r).toLocaleString('en-US', { maximumFractionDigits: digits });
  return s.replace('-', '−');
}

/** Bytes in decimal and binary units, e.g. "112 GB (104.3 GiB)". */
export function bytes(b: number): string {
  return `${num(b / 1e9, 1)} GB (${num(b / 2 ** 30, 1)} GiB)`;
}

export function pct(x: number, digits = 1): string {
  return `${num(x * 100, digits)}%`;
}
