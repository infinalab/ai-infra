import { useCallback, useMemo, useState } from 'react';
import { parseHash, shareUrl } from './router';

/**
 * Lab configuration: a small schema of bounded teaching parameters.
 * Anything read from a URL or from storage goes through `parseCfg`, so a shared link can never
 * push a simulation outside its supported range or inject arbitrary values.
 */
export type Field =
  | { kind: 'num'; min: number; max: number; def: number; int?: boolean }
  | { kind: 'enum'; options: readonly string[]; def: string }
  | { kind: 'bool'; def: boolean };
export type Schema = Record<string, Field>;
export type Cfg<S extends Schema> = {
  [K in keyof S]: S[K] extends { kind: 'num' } ? number : S[K] extends { kind: 'bool' } ? boolean : S[K] extends { kind: 'enum'; options: readonly (infer O)[] } ? O : never;
};

export const numF = (min: number, max: number, def: number, int = false): { kind: 'num'; min: number; max: number; def: number; int?: boolean } => ({ kind: 'num', min, max, def, int });
export const enumF = <const O extends readonly string[]>(options: O, def: O[number]) => ({ kind: 'enum', options, def }) as { kind: 'enum'; options: O; def: O[number] };
export const boolF = (def: boolean): { kind: 'bool'; def: boolean } => ({ kind: 'bool', def });

export function defaults<S extends Schema>(schema: S): Cfg<S> {
  return Object.fromEntries(Object.entries(schema).map(([k, f]) => [k, f.def])) as Cfg<S>;
}

/** Validate raw values against the schema. Missing, malformed or out-of-range values fall back to the default. */
export function parseCfg<S extends Schema>(schema: S, raw: (key: string) => unknown): Cfg<S> {
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(schema)) {
    const v = raw(k);
    out[k] = f.def;
    if (v === null || v === undefined) continue;
    if (f.kind === 'num') {
      const s = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && v.length <= 16 ? Number(v) : NaN;
      if (Number.isFinite(s) && s >= f.min && s <= f.max && (!f.int || Number.isInteger(s))) out[k] = s;
    } else if (f.kind === 'bool') {
      if (v === true || v === '1' || v === 'true') out[k] = true;
      else if (v === false || v === '0' || v === 'false') out[k] = false;
    } else if (typeof v === 'string' && f.options.includes(v)) out[k] = v;
  }
  return out as Cfg<S>;
}

export function encodeCfg(id: string, version: number, cfg: Record<string, string | number | boolean>): string {
  const p = new URLSearchParams({ lab: id, v: String(version) });
  for (const [k, v] of Object.entries(cfg)) p.set(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
  return p.toString();
}

export interface LabConfig<S extends Schema> {
  cfg: Cfg<S>;
  set: (patch: Partial<Cfg<S>>) => void;
  reset: () => void;
  /** Absolute link that reopens this panel with the current configuration. */
  share: () => string;
  /** True when the page was opened from a link written by a different schema version; unknown fields were dropped. */
  degraded: boolean;
}

/**
 * State for one lab panel. Order of precedence on first render: a shared link addressed to this panel,
 * then the configuration last used in this browser, then the defaults.
 * @param id stable panel id, also the storage key
 * @param path hash route of the panel, e.g. '/labs/b/packing'
 */
export function useLabConfig<S extends Schema>(id: string, path: string, schema: S, version = 1): LabConfig<S> {
  const key = `aiinfra.lab.${id}.v${version}`;
  const [init] = useState(() => {
    const q = parseHash(window.location.hash).query;
    if (q.get('lab') === id) return { cfg: parseCfg(schema, (k) => q.get(k)), degraded: q.get('v') !== String(version) };
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Record<string, unknown> | null;
      if (saved && typeof saved === 'object') return { cfg: parseCfg(schema, (k) => saved[k]), degraded: false };
    } catch {
      /* ignore */
    }
    return { cfg: defaults(schema), degraded: false };
  });
  const [cfg, setCfg] = useState<Cfg<S>>(init.cfg);
  const store = useCallback(
    (next: Cfg<S>) => {
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* ignore */
      }
    },
    [key],
  );
  const set = useCallback(
    (patch: Partial<Cfg<S>>) =>
      setCfg((prev) => {
        const merged = { ...prev, ...patch } as Record<string, unknown>;
        const next = parseCfg(schema, (k) => merged[k]);
        store(next);
        return next;
      }),
    [schema, store],
  );
  const reset = useCallback(() => {
    const d = defaults(schema);
    setCfg(d);
    store(d);
  }, [schema, store]);
  const share = useCallback(() => `${shareUrl(path)}?${encodeCfg(id, version, cfg as Record<string, string | number | boolean>)}`, [cfg, id, path, version]);
  return useMemo(() => ({ cfg, set, reset, share, degraded: init.degraded }), [cfg, set, reset, share, init.degraded]);
}
