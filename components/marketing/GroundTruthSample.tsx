"use client";

import { createElement, useMemo, useState } from "react";
import "@/lib/changes/groundTruth.css";
import { buildGroundTruth } from "@/lib/changes/groundTruth";
import { renderGroundTruth, type GtH } from "@/lib/changes/groundTruthRender";
import { GT_SAMPLE_CHANGES, GT_SAMPLE_NOW, GT_SAMPLE_OBSERVED, GT_SAMPLE_WATCHES } from "@/lib/marketing/groundTruthSample";

const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

/** The Ground truth picture with sample data, in the neutral public palette. Nothing is fetched. */
export function GroundTruthSample() {
  const [selectedId, setSelectedId] = useState<string | null>("o16");
  const scene = useMemo(() => buildGroundTruth({ observed: GT_SAMPLE_OBSERVED, changes: GT_SAMPLE_CHANGES, watches: GT_SAMPLE_WATCHES, now: GT_SAMPLE_NOW, width: 1016, formatDay: day, formatWhen: when }), []);
  return (
    <div className="craft-ground-truth" data-palette="neutral">
      {renderGroundTruth(createElement as unknown as GtH, scene, { selectedId, onSelect: setSelectedId })}
    </div>
  );
}
