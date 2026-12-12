/**
 * Desktop wrapper for the Recovery picture (Tickets → Recovery): every deployment incident drawn from the
 * moment it was reported, the hurting part in red. The layout (lib/releaseops/recovery.ts) and drawing
 * (recoveryRender.ts) are shared with the cockpit; this owns the width, the clock and which incident is open.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "../../../lib/releaseops/recovery.css";
import "../../../lib/closeUp/closeUp.css";
import { buildRecovery, rcCloseUp, type RecoveryData } from "../../../lib/releaseops/recovery";
import { renderRecovery, type RcH } from "../../../lib/releaseops/recoveryRender";

export function Recovery({ data, onOpenIncident, onShowAll }: {
  data: RecoveryData;
  /** Opens the incident in the ticket list, from its close-up. */
  onOpenIncident?: (id: string) => void;
  /** Opens the ticket list, from the "older incidents" line. */
  onShowAll?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  const [now, setNow] = useState(() => new Date());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  // The card has 16px of padding and a 1px border on each side.
  const scene = useMemo(() => buildRecovery({ data, now, width: width - 34 }), [data, now, width]);
  const closeUp = useMemo(() => (selectedId ? rcCloseUp(scene, selectedId, now) : null), [scene, selectedId, now]);
  return <div ref={box}>{renderRecovery(createElement as unknown as RcH, scene, {
    selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp, onShowAll,
    ...(onOpenIncident ? { onOpen: onOpenIncident, openLabel: "Open this incident" } : {}),
  })}</div>;
}
