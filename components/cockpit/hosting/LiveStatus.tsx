"use client";
/**
 * Nothing on Hosting looks live when it isn't. `useLiveRefresh` reloads on a timer, pauses while the tab is hidden and
 * reloads the moment it is shown again; `Freshness` says how old the numbers are and says so plainly when a refresh
 * failed, instead of quietly showing old data as current.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export interface LiveState { at: number | null; failing: boolean }

/** `load` returns true when it got fresh data. `delay` may depend on the last result (e.g. faster while deploying). */
export function useLiveRefresh(load: () => Promise<boolean>, delay: number | (() => number)): LiveState & { refresh: () => Promise<void> } {
  const [state, setState] = useState<LiveState>({ at: null, failing: false });
  const loadRef = useRef(load);
  const delayRef = useRef(delay);
  useEffect(() => { loadRef.current = load; delayRef.current = delay; });
  const refresh = useCallback(async () => {
    const ok = await loadRef.current().catch(() => false);
    setState((s) => (ok ? { at: Date.now(), failing: false } : { at: s.at, failing: true }));
  }, []);
  useEffect(() => {
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => { const d = delayRef.current; return typeof d === "function" ? d() : d; };
    const loop = async () => {
      if (stop) return;
      if (typeof document === "undefined" || document.visibilityState !== "hidden") await refresh();
      if (!stop) timer = setTimeout(loop, next());
    };
    const onShow = () => { if (document.visibilityState === "visible") { if (timer) clearTimeout(timer); void loop(); } };
    timer = setTimeout(loop, 0);
    document.addEventListener("visibilitychange", onShow);
    return () => { stop = true; if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", onShow); };
  }, [refresh]);
  return { ...state, refresh };
}

function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}

/** "Live · updated 4s ago", or "Couldn't refresh · showing what V19 saw 2 min ago · Try again". */
export function Freshness({ at, failing, onRetry, staleAfterMs = 45_000 }: LiveState & { onRetry: () => void; staleAfterMs?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  if (at === null) return failing ? <span className="hosting-fresh" data-state="failing" role="status">Couldn&apos;t load <button type="button" onClick={onRetry}>Try again</button></span> : null;
  const age = now - at;
  const state = failing ? "failing" : age > staleAfterMs ? "stale" : "live";
  return (
    // Only a failed refresh is announced; the ticking age would be noise for a screen reader.
    <span className="hosting-fresh" data-state={state} role={state === "failing" ? "status" : undefined} title={`Last updated ${new Date(at).toLocaleTimeString()}`}>
      <i aria-hidden />
      {state === "live" ? <>Live · updated {ageText(age)}</> : state === "stale" ? <>Updated {ageText(age)}</> : <>Couldn&apos;t refresh · showing what V19 saw {ageText(age)}</>}
      {state !== "live" && <button type="button" onClick={onRetry}>Refresh now</button>}
    </span>
  );
}
