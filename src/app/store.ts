import { useSyncExternalStore } from 'react';

/**
 * Local-only state: finished chapters, bookmarks for later review, solved incidents and free-text notes.
 * Nothing leaves the browser. "Done" marks learning progress, not a qualification.
 */
export interface Saved {
  done: string[];
  later: string[];
  solved: string[];
  notes: Record<string, string>;
}
const KEY = 'aiinfra.progress.v1';
const EMPTY: Saved = { done: [], later: [], solved: [], notes: {} };
const listeners = new Set<() => void>();
let cache: Saved | null = null;

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 40).slice(0, 60) : []);

function read(): Saved {
  if (cache) return cache;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    const notes: Record<string, string> = {};
    if (v.notes && typeof v.notes === 'object') {
      for (const [k, s] of Object.entries(v.notes as Record<string, unknown>).slice(0, 40)) if (typeof s === 'string') notes[k] = s.slice(0, 4000);
    }
    cache = { done: strs(v.done), later: strs(v.later), solved: strs(v.solved), notes };
  } catch {
    cache = EMPTY;
  }
  return cache;
}
function write(next: Saved) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  listeners.forEach((f) => f());
}
const toggleIn = (list: string[], id: string, on?: boolean) => {
  const has = list.includes(id);
  const want = on ?? !has;
  return want === has ? list : want ? [...list, id] : list.filter((x) => x !== id);
};

export const markDone = (id: string, on = true) => write({ ...read(), done: toggleIn(read().done, id, on) });
export const toggleLater = (id: string) => write({ ...read(), later: toggleIn(read().later, id) });
export const markSolved = (id: string) => write({ ...read(), solved: toggleIn(read().solved, id, true) });
export const saveNote = (id: string, text: string) => write({ ...read(), notes: { ...read().notes, [id]: text.slice(0, 4000) } });

/** Remove everything this site stored, including language and lab configurations. */
export function clearAll() {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('aiinfra.'))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
  cache = EMPTY;
  listeners.forEach((f) => f());
}

export function useSaved(): Saved {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    read,
    read,
  );
}
