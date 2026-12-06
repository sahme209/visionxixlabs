"use client";

import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "@/lib/releaseops/custodyThread.css";
import { buildCustodyThread, type CustodyRecord } from "@/lib/releaseops/custodyThread";
import { renderCustodyThread, type CtH } from "@/lib/releaseops/custodyThreadRender";

const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

/** The Custody thread picture for one sample release, in the neutral public palette. Nothing is fetched. */
export function CustodyThreadSample({ record }: { record: CustodyRecord }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? Math.max(640, entry.contentRect.width) : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const scene = useMemo(() => buildCustodyThread({ pack: record, width, formatWhen: when }), [record, width]);
  return (
    <div className="craft-custody-thread" data-palette="neutral">
      <div ref={box} className="craft-custody-thread-inner">
        {renderCustodyThread(createElement as unknown as CtH, scene, { selectedId, onSelect: (id) => setSelectedId((p) => (p === id ? null : id)) })}
      </div>
    </div>
  );
}
