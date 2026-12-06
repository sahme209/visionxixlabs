"use client";
/**
 * Cockpit wrapper for the Reservoir picture: this month's AI allowance as a level that drains. The layout
 * (lib/billing/reservoir.ts) and drawing (reservoirRender.ts) are shared with the desktop app; this owns
 * the width. It redraws only when a new reading arrives, against that reading's own time.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "@/lib/billing/reservoir.css";
import "@/lib/closeUp/closeUp.css";
import { buildReservoir, rvCloseUp, type RvAllowance, type RvDay } from "@/lib/billing/reservoir";
import { renderReservoir, type RvH } from "@/lib/billing/reservoirRender";

export function Reservoir({ allowance, days, readAt, truncated }: { allowance: RvAllowance; days: readonly RvDay[]; readAt: string; truncated?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // The card has 16px of padding and a 1px border on each side.
  const scene = useMemo(() => buildReservoir({ allowance, days, now: new Date(readAt), width: width - 34 }), [allowance, days, readAt, width]);
  const closeUp = useMemo(() => (selectedId ? rvCloseUp(scene, selectedId, new Date(readAt)) : null), [scene, selectedId, readAt]);
  return (
    <div ref={box}>
      {renderReservoir(createElement as unknown as RvH, scene, { selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp })}
      {truncated ? <p role="status" className="mt-2 text-xs text-zinc-400">This month has more usage records than one picture reads, so the earliest days may show less than was spent.</p> : null}
    </div>
  );
}
