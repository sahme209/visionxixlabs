"use client";

/**
 * Keeps an open /status tab current: it re-reads the page every minute while the tab is visible
 * (and at once when a hidden tab comes back after a minute or more), and says how old the last
 * check is, so a tab left open never shows stale state as if it were live.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export const STATUS_REFRESH_MS = 60_000;

/** "just now", "1 min ago", "12 min ago", "3 h ago" — how old the last check is. */
export function checkAgeText(checkedAt: Date, now: Date): string {
  const mins = Math.floor((now.getTime() - checkedAt.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return `${Math.floor(mins / 60)} h ago`;
}

export function StatusLiveRefresh({ generatedAt, label }: { generatedAt: string; label: string }) {
  const router = useRouter();
  // Held in a ref so the timer is set up once per check, never again on each render
  // (a router object that changes identity would otherwise restart it on every tick).
  const routerRef = useRef(router);
  routerRef.current = router;
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const checked = new Date(generatedAt).getTime();
    const tick = () => {
      setNow(new Date());
      if (document.visibilityState === "visible" && Date.now() - checked >= STATUS_REFRESH_MS) routerRef.current.refresh();
    };
    setNow(new Date());
    const id = window.setInterval(tick, 15_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [generatedAt]);
  return (
    <>
      Last checked <time dateTime={generatedAt}>{label}</time>
      {now ? ` (${checkAgeText(new Date(generatedAt), now)})` : ""} · this page updates itself every minute
    </>
  );
}
