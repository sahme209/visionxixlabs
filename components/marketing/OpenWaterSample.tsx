"use client";

import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "@/lib/releaseops/openWater.css";
import { buildOpenWater, type OwDeploy, type OwEnvironment, type OwRefusal } from "@/lib/releaseops/openWater";
import { renderOpenWater, type OwH } from "@/lib/releaseops/openWaterRender";

/** A fixed sample week (Sun 6 to Sat 12 Dec 2026, UTC), so every visitor sees the same picture. Nothing is fetched. */
const NOW = new Date("2026-12-09T14:40:00Z");
const FROM = new Date("2026-12-06T00:00:00Z");
const at = (day: number, h: number, m = 0) => new Date(Date.UTC(2026, 11, day, h, m)).toISOString();

const ENVIRONMENTS: readonly OwEnvironment[] = [
  { id: "dev", name: "Development", changeWindowRuleJson: null },
  { id: "staging", name: "Staging", changeWindowRuleJson: { weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri"], utcWindows: [{ start: "08:00", end: "20:00" }], freezes: [] } },
  { id: "prod", name: "Production", changeWindowRuleJson: { weekdays: ["Mon", "Tue", "Wed", "Thu"], utcWindows: [{ start: "10:00", end: "16:00" }], freezes: [{ startUtc: at(10, 0), endUtc: at(11, 0), reason: "Quarter-end close" }] } },
];
const DEPLOYS: readonly OwDeploy[] = [
  { environmentId: "dev", at: at(6, 15, 10) }, { environmentId: "dev", at: at(7, 9, 30) }, { environmentId: "dev", at: at(7, 21, 5) }, { environmentId: "dev", at: at(8, 13, 45) }, { environmentId: "dev", at: at(9, 8, 20) },
  { environmentId: "staging", at: at(7, 11, 15) }, { environmentId: "staging", at: at(8, 15, 0) }, { environmentId: "staging", at: at(9, 9, 40) },
  { environmentId: "prod", at: at(7, 13, 30) }, { environmentId: "prod", at: at(8, 11, 20) }, { environmentId: "prod", at: at(9, 12, 5) },
];
const REFUSALS: readonly OwRefusal[] = [
  { environmentId: "prod", at: at(7, 19, 40), reason: "outside_change_window" },
  { environmentId: "prod", at: at(8, 17, 10), reason: "outside_change_window" },
  { environmentId: "staging", at: at(6, 12, 0), reason: "outside_change_window" },
];

/** The Open water picture with a sample week, in the neutral public palette. Not clickable. */
export function OpenWaterSample() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => { const next = Math.max(720, Math.round(entry.contentRect.width) - 34); return Math.abs(next - w) > 1 ? next : w; }));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const scene = useMemo(() => buildOpenWater({ environments: ENVIRONMENTS, deploys: DEPLOYS, refusals: REFUSALS, now: NOW, from: FROM, width, timeZone: "UTC" }), [width]);
  return (
    <div ref={box} className="craft-open-water" data-palette="neutral">
      {renderOpenWater(createElement as unknown as OwH, scene)}
    </div>
  );
}
