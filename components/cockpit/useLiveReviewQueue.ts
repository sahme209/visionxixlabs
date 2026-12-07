"use client";

import { useEffect, useState } from "react";
import type { CockpitReviewQueue } from "@/lib/cockpit/reviewQueueItems";

export const REVIEW_QUEUE_REFRESH_MS = 60_000;

export interface LiveReviewQueue {
  queue?: CockpitReviewQueue;
  /** When the counts shown were read; undefined until the page's own read is replaced. */
  checkedAt?: number;
  /** True when the latest refresh failed, so the counts shown are from `checkedAt`. */
  stale: boolean;
}

/**
 * Keeps the review bell and tab counts current while a cockpit page stays open: the layout's read is
 * shown first, then the counts are read again every minute and whenever the browser tab comes back
 * into view. A refresh that fails keeps the last counts and says so; a reply for another workspace
 * (switched in a different tab) is ignored.
 */
export function useLiveReviewQueue(initial: CockpitReviewQueue | undefined, workspaceId: string): LiveReviewQueue {
  const [state, setState] = useState<LiveReviewQueue>({ queue: initial, stale: false });
  useEffect(() => { setState({ queue: initial, checkedAt: Date.now(), stale: false }); }, [initial]);
  useEffect(() => {
    if (!initial || !workspaceId) return;
    let live = true, busy = false;
    const refresh = async () => {
      if (busy || document.visibilityState === "hidden") return;
      busy = true;
      try {
        const res = await fetch("/api/control/review-queue", { cache: "no-store" });
        const body = await res.json().catch(() => null) as { ok?: boolean; data?: { workspaceId?: string; queue?: CockpitReviewQueue } } | null;
        if (!live) return;
        if (body?.ok && body.data?.queue && body.data.workspaceId === workspaceId) setState({ queue: body.data.queue, checkedAt: Date.now(), stale: false });
        else setState(current => ({ ...current, stale: true }));
      } catch { if (live) setState(current => ({ ...current, stale: true })); }
      finally { busy = false; }
    };
    const timer = window.setInterval(() => void refresh(), REVIEW_QUEUE_REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => { live = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", onVisible); };
  }, [initial, workspaceId]);
  return state;
}
