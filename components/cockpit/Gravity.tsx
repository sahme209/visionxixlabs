"use client";
/**
 * Cockpit wrapper for the Gravity picture on Overview: the workspace's review queues drawn as distance
 * from a reviewer. The layout (lib/needsYou/gravity.ts) and drawing (gravityRender.ts) are shared with
 * the desktop app; this owns the clock. Hidden when nothing is waiting.
 */
import { createElement, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import "@/lib/needsYou/gravity.css";
import "@/lib/closeUp/closeUp.css";
import { buildGravity, gvCloseUp, type GvItem } from "@/lib/needsYou/gravity";
import { renderGravity, type GvH } from "@/lib/needsYou/gravityRender";
import { REVIEW_WAIT_SECTORS, reviewWaitHref } from "@/lib/cockpit/reviewWaitSectors";

export function Gravity({ items, unread, readAt }: { items: readonly GvItem[]; unread: readonly string[]; readAt: string }) {
  // Starts from the server's read time so the first paint matches, then follows the clock.
  const [now, setNow] = useState(() => new Date(readAt));
  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const [picked, setPicked] = useState<string | null>(null);
  const router = useRouter();
  if (items.length === 0) return null;
  const scene = buildGravity({ sectors: REVIEW_WAIT_SECTORS, items, unread, now });
  const closeUp = picked ? gvCloseUp(scene, picked, new Date()) : null;
  return renderGravity(createElement as unknown as GvH, scene, { centreLabel: "to review", hrefFor: reviewWaitHref, onNavigate: (href) => router.push(href), selectedId: closeUp ? picked : null, onSelect: setPicked, closeUp });
}
