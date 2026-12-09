import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clientId, deviceName } from './api';

export type LiveStatus = 'connecting' | 'online' | 'offline';
type Handler = (data: unknown) => void;

interface LiveValue {
  status: LiveStatus;
  /** Increments every time the stream (re)connects: pages refetch so nothing is missed while offline. */
  epoch: number;
  subscribe(event: string, handler: Handler): () => void;
}

const LiveContext = createContext<LiveValue | null>(null);
const EVENTS = ['files', 'transfer', 'activity', 'devices', 'settings'];

export function LiveProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [epoch, setEpoch] = useState(0);
  const handlers = useRef(new Map<string, Set<Handler>>());

  useEffect(() => {
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let stopped = false;

    const connect = () => {
      if (stopped) return;
      setStatus((s) => (s === 'online' ? s : 'connecting'));
      es = new EventSource(`/api/events?clientId=${encodeURIComponent(clientId())}&name=${encodeURIComponent(deviceName())}`);
      es.addEventListener('hello', () => {
        attempt = 0;
        setStatus('online');
        setEpoch((e) => e + 1);
      });
      for (const name of EVENTS) {
        es.addEventListener(name, (ev) => {
          let data: unknown = null;
          try {
            data = JSON.parse((ev as MessageEvent).data);
          } catch {
            return;
          }
          handlers.current.get(name)?.forEach((h) => h(data));
        });
      }
      es.onerror = () => {
        // Close and reconnect ourselves with backoff so a stopped/restarted server is picked up reliably.
        es?.close();
        es = null;
        setStatus('offline');
        const delay = Math.min(10000, 1000 * 2 ** Math.min(attempt++, 4));
        timer = setTimeout(connect, delay);
      };
    };
    connect();

    const onVisible = () => {
      if (document.visibilityState === 'visible' && !es && !stopped) {
        clearTimeout(timer);
        connect();
      }
    };
    const onOnline = () => onVisible();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      stopped = true;
      clearTimeout(timer);
      es?.close();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  const subscribe = useCallback((event: string, handler: Handler) => {
    let set = handlers.current.get(event);
    if (!set) handlers.current.set(event, (set = new Set()));
    set.add(handler);
    return () => {
      set.delete(handler);
    };
  }, []);

  const value = useMemo(() => ({ status, epoch, subscribe }), [status, epoch, subscribe]);
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive(): LiveValue {
  const v = useContext(LiveContext);
  if (!v) throw new Error('useLive must be used inside LiveProvider');
  return v;
}

/** Run a handler for live events (always uses the latest closure). */
export function useLiveEvent<T = unknown>(events: string | string[], handler: (data: T, event: string) => void) {
  const { subscribe } = useLive();
  const ref = useRef(handler);
  ref.current = handler;
  const key = Array.isArray(events) ? events.join('|') : events;
  useEffect(() => {
    const offs = key.split('|').map((e) => subscribe(e, (d) => ref.current(d as T, e)));
    return () => offs.forEach((off) => off());
  }, [key, subscribe]);
}
