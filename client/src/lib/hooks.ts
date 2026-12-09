import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import { useLive, useLiveEvent } from './live';

export interface QueryState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/**
 * Loads data and keeps it fresh: refetches when deps change, when a subscribed live event arrives
 * (debounced), and after the live stream reconnects.
 */
export function useQuery<T>(fetcher: () => Promise<T>, deps: unknown[], events: string[] = []): QueryState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const { epoch } = useLive();

  const load = useCallback(() => {
    const my = ++seq.current;
    fetcherRef.current().then(
      (d) => {
        if (my !== seq.current) return;
        setData(d);
        setError(null);
        setLoading(false);
      },
      (e: unknown) => {
        if (my !== seq.current) return;
        setError(e instanceof ApiError ? e.message : 'Something went wrong');
        setLoading(false);
      },
    );
  }, []);

  useEffect(() => {
    setLoading(true);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, epoch, load]);

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLiveEvent(events, () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 200);
  });
  useEffect(() => () => clearTimeout(timer.current), []);

  return { data, error, loading, reload: load };
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Ticks every second so relative times stay current. */
export function useNow(intervalMs = 5000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export interface Route {
  path: string;
  params: URLSearchParams;
  navigate: (path: string, params?: Record<string, string | undefined>, replace?: boolean) => void;
}

function parseHash(): { path: string; params: URLSearchParams } {
  const raw = window.location.hash.replace(/^#/, '') || '/dashboard';
  const [path, query = ''] = raw.split('?');
  return { path: path || '/dashboard', params: new URLSearchParams(query) };
}

export function useRoute(): Route {
  const [state, setState] = useState(parseHash);
  useEffect(() => {
    const on = () => setState(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const navigate = useCallback((path: string, params: Record<string, string | undefined> = {}, replace = false) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    const hash = `#${path}${q.toString() ? `?${q}` : ''}`;
    if (replace) window.history.replaceState(null, '', hash);
    else window.location.hash = hash;
    setState(parseHash());
  }, []);
  return { ...state, navigate };
}
