/**
 * Desktop wrapper for the Ground truth picture on the Changes tab. The layout (lib/changes/groundTruth.ts)
 * and drawing (groundTruthRender.ts) are shared with the cockpit; this owns width and selection.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "../../../lib/changes/groundTruth.css";
import "../../../lib/closeUp/closeUp.css";
import { buildGroundTruth, gtCloseUp, type GtGoverned, type GtObserved, type GtWatch } from "../../../lib/changes/groundTruth";
import { renderGroundTruth, type GtH } from "../../../lib/changes/groundTruthRender";

export function GroundTruth({ observed, changes, watches, observed30d, onReview }: { observed: readonly GtObserved[]; changes: readonly GtGoverned[]; watches?: readonly GtWatch[]; observed30d?: number; onReview?: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1200);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // A new reading redraws against the current time; between readings the picture stays still.
  const scene = useMemo(() => buildGroundTruth({ observed, changes, watches, now: new Date(), width }), [observed, changes, watches, width]);
  const selectedId = picked && (scene.dots.some((d) => d.id === picked) || scene.rail.some((n) => n.id === picked)) ? picked : scene.firstLooseId;
  // Only a mark the person clicked opens to the second; the change shown by default keeps its one-line summary.
  const closeUp = useMemo(() => (picked && picked === selectedId ? gtCloseUp(scene, picked, new Date()) : null), [scene, picked, selectedId]);
  return <div ref={box}>{renderGroundTruth(createElement as unknown as GtH, scene, { selectedId, onSelect: (id) => setPicked((was) => (was === id ? null : id)), onReview, truncatedOf: observed30d, closeUp, onClose: () => setPicked(null) })}</div>;
}
