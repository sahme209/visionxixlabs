"use client";
/**
 * Cockpit wrapper for the Recovery picture on Control → Tickets: every deployment incident drawn from the
 * moment it was reported, the hurting part in red. The layout (lib/releaseops/recovery.ts) and drawing
 * (recoveryRender.ts) are pure; this owns the width, the clock and which incident is open. Hidden when
 * nothing is open and nothing was reported in the window.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import "@/lib/releaseops/recovery.css";
import "@/lib/closeUp/closeUp.css";
import { buildRecovery, rcCloseUp, type RecoveryData } from "@/lib/releaseops/recovery";
import { renderRecovery, type RcH } from "@/lib/releaseops/recoveryRender";
import { OPEN_INCIDENT } from "./IncidentActions";

export function Recovery({ data }: { data: RecoveryData }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  // The server's read time first, so the first paint matches; the viewer's clock after mounting.
  const [now, setNow] = useState(() => new Date(data.readAt));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 30_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [data.readAt]);
  // The card has 16px of padding and a 1px border on each side.
  const scene = useMemo(() => buildRecovery({ data, now, width: width - 34 }), [data, now, width]);
  const closeUp = useMemo(() => (selectedId ? rcCloseUp(scene, selectedId, now) : null), [scene, selectedId, now]);
  if (scene.rows.length === 0) return null;
  const releaseOf = (id: string) => data.incidents.find((i) => i.id === id)?.releaseId;
  return <div ref={box}>{renderRecovery(createElement as unknown as RcH, scene, {
    selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp,
    onOpen: (id) => { const release = releaseOf(id); if (release) router.push(`/control/releases/${encodeURIComponent(release)}`); },
    // Only offered while that incident's row, with its actions, is in the list below (a filter can hide it).
    onWork: closeUp && typeof document !== "undefined" && document.querySelector(`[data-incident-actions="${CSS.escape(closeUp.id)}"]`)
      ? (id) => { window.dispatchEvent(new CustomEvent(OPEN_INCIDENT, { detail: { incidentId: id } })); setSelectedId(null); } : undefined,
  })}</div>;
}
