import { useRef, useState } from 'react';
import type { Transfer } from './api';
import { useLiveEvent } from './live';

/**
 * Keeps byte counts of in-flight transfers live between full refetches.
 * `reload` is called whenever a transfer appears or finishes so lists stay consistent.
 */
export function useTransferOverlay(reload: () => void, knownIds: () => Set<string>) {
  const [overlay, setOverlay] = useState<Record<string, Transfer>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLiveEvent<Transfer>('transfer', (t) => {
    setOverlay((o) => ({ ...o, [t.id]: t }));
    if (t.status !== 'active' || !knownIds().has(t.id)) {
      clearTimeout(timer.current);
      timer.current = setTimeout(reload, 150);
    }
  });
  return overlay;
}

export function mergeTransfers(base: Transfer[], overlay: Record<string, Transfer>): Transfer[] {
  const seen = new Set(base.map((t) => t.id));
  const merged = base.map((t) => overlay[t.id] ?? t);
  const fresh = Object.values(overlay).filter((t) => !seen.has(t.id) && t.status === 'active');
  return [...fresh, ...merged];
}
