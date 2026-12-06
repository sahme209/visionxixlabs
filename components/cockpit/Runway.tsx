"use client";
/**
 * Cockpit wrapper for the Runway picture on Control → Runners: every test run at true time, waiting on
 * top and running on its runner's lane. The layout (lib/ci/runway.ts) and drawing (runwayRender.ts) are
 * pure; this owns the width, the clock, the window and which run is open. Hidden when the workspace has
 * no runner switched on and no test run in the last day.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import "@/lib/ci/runway.css";
import "@/lib/closeUp/closeUp.css";
import { buildRunway, rwCloseUp, type RwData } from "@/lib/ci/runway";
import { renderRunway, type RwH } from "@/lib/ci/runwayRender";

export function Runway({ data }: { data: RwData }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  const [now, setNow] = useState(() => new Date());
  const [hours, setHours] = useState(6);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const open = data.jobs.some((job) => job.status === "queued" || job.status === "running");
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    // While something waits or runs, read the runs again so the picture follows it; otherwise only the clock moves.
    const timer = setInterval(() => { setNow(new Date()); if (open) router.refresh(); }, open ? 15_000 : 30_000);
    return () => clearInterval(timer);
  }, [open, router]);
  // The card has 16px of padding and a 1px border on each side.
  const scene = useMemo(() => buildRunway({ data, now, width: width - 34, hours }), [data, now, width, hours]);
  const closeUp = useMemo(() => (selectedId ? rwCloseUp(scene, selectedId, now) : null), [scene, selectedId, now]);
  if (data.jobs.length === 0 && !data.runners.some((runner) => runner.enabled)) return null;
  return <div ref={box}>{renderRunway(createElement as unknown as RwH, scene, { selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp, onHours: setHours, onOpen: (id) => router.push(`/control/runners/${id}`) })}</div>;
}
