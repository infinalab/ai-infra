import { useEffect, useState } from 'react';

export interface Route {
  /** Path segments after the hash, e.g. ['play', 'dilemma']. */
  parts: string[];
  query: URLSearchParams;
}

const MAX_HASH = 900;

export function parseHash(hash: string): Route {
  const raw = hash.slice(0, MAX_HASH).replace(/^#\/?/, '');
  const [path, qs = ''] = raw.split('?');
  return { parts: path.split('/').filter(Boolean).map((s) => s.toLowerCase()), query: new URLSearchParams(qs) };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

/** Read a number from a query string, rejecting anything that is not finite or is out of range. */
export function qNum(q: URLSearchParams, key: string, min: number, max: number): number | undefined {
  const v = q.get(key);
  if (v === null || v.trim() === '' || v.length > 12) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

export function qOneOf<T extends string>(q: URLSearchParams, key: string, allowed: readonly T[]): T | undefined {
  const v = q.get(key);
  return v !== null && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}

/** Absolute URL of a hash route, for sharing. */
export function shareUrl(route: string): string {
  return `${window.location.origin}${window.location.pathname}#${route}`;
}

/** Update the query part of the current hash without adding a history entry or re-rendering the route. */
export function replaceQuery(path: string, params: Record<string, string | number>): void {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  history.replaceState(null, '', `#${path}${qs ? `?${qs}` : ''}`);
}
