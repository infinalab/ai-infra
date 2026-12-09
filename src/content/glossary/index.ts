import type { Term } from '../types';

const mods = import.meta.glob<{ terms: Term[] }>('./*.ts', { eager: true });
const all = Object.entries(mods)
  .filter(([k]) => !k.endsWith('index.ts'))
  .flatMap(([, m]) => m.terms ?? []);
const seen = new Set<string>();
/** All glossary terms, de-duplicated by English term (first definition wins), sorted alphabetically. */
export const TERMS: Term[] = all
  .filter((t) => {
    const k = t.term.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  })
  .sort((a, b) => a.term.localeCompare(b.term));
