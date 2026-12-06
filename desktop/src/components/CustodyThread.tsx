/**
 * Desktop wrapper for the Custody thread picture (a run's "See the record"). The layout
 * (lib/releaseops/custodyThread.ts) and drawing (custodyThreadRender.ts) are shared with the
 * cockpit; this owns width and selection.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "../../../lib/releaseops/custodyThread.css";
import "../../../lib/closeUp/closeUp.css";
import { buildCustodyThread, ctCloseUp, type CustodyRecord } from "../../../lib/releaseops/custodyThread";
import { renderCustodyThread, type CtH } from "../../../lib/releaseops/custodyThreadRender";

export function CustodyThread({ record }: { record: CustodyRecord }) {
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
  const scene = useMemo(() => buildCustodyThread({ pack: record, width }), [record, width]);
  const selectedId = picked && scene.steps.some((s) => s.id === picked) ? picked : null;
  const closeUp = useMemo(() => (selectedId ? ctCloseUp(scene, selectedId, new Date()) : null), [scene, selectedId]);
  return <div ref={box}>{renderCustodyThread(createElement as unknown as CtH, scene, { selectedId, onSelect: (id) => setPicked((p) => (p === id ? null : id)), closeUp })}</div>;
}
