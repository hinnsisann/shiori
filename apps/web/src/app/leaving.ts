import { useEffect } from 'react';

const pending = new Set<() => Promise<unknown>>();

/** Saves what is still being written before the page goes away: hidden, left, or ended by the PC app. */
export function useSaveOnLeave(save: () => Promise<unknown>): void {
  useEffect(() => {
    const flush = () => document.visibilityState === 'hidden' && void save().catch(() => {});
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    pending.add(save);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', flush);
      pending.delete(save);
    };
  }, [save]);
}

export const saveAll = () => Promise.allSettled([...pending].map((save) => save()));
