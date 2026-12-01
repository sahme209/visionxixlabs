"use client";

import { useEffect, useRef } from "react";
import { useSession } from "next-auth/react";

/** At most one report per minute; an idle limit is measured in minutes, so this is precise enough. */
const REPORT_EVERY_MS = 60_000;
const ACTIVITY = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

/**
 * Tells the server the signed-in person is active, so a workspace idle limit (sign in again after
 * N minutes without activity) measures real use: clicks, typing and scrolling. Background polling
 * and an open but untouched tab don't count.
 */
export function ActivityHeartbeat() {
  const { status, update } = useSession();
  const last = useRef(0);
  useEffect(() => {
    if (status !== "authenticated") return;
    const onActivity = () => {
      const now = Date.now();
      if (now - last.current < REPORT_EVERY_MS) return;
      last.current = now;
      void update().catch(() => undefined);
    };
    for (const e of ACTIVITY) window.addEventListener(e, onActivity, { passive: true });
    return () => { for (const e of ACTIVITY) window.removeEventListener(e, onActivity); };
  }, [status, update]);
  return null;
}
