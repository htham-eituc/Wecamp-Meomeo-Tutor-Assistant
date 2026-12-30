import { useEffect, useRef } from "react";

/**
 * Calls `callback` every `intervalMs` while `enabled` is true.
 * Ticks are skipped while the tab is hidden, and one runs as soon as it is visible again.
 * Stops when `enabled` turns false or the component unmounts.
 * Swap this hook for a Supabase Realtime subscription later; callers only pass a callback.
 */
export function usePolling(callback: () => void, intervalMs: number, enabled: boolean): void {
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  });

  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (!document.hidden) latest.current();
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [intervalMs, enabled]);
}
