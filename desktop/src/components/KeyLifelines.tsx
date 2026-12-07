/**
 * Desktop wrapper for Key lifelines in Settings → API keys: every key as a line from the day it was made to the day
 * it stops, with the keys that need someone listed first. Layout (lib/security/keyLifelines.ts) and
 * drawing (keyLifelinesRender.ts) are shared with the cockpit; this owns the clock, the width and
 * the open key. Rotate and Revoke are the page's own actions.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "../../../lib/security/keyLifelines.css";
import "../../../lib/closeUp/closeUp.css";
import { buildKeyLifelines, klCloseUp, type KlKey, type KlNeed } from "../../../lib/security/keyLifelines";
import { renderKeyLifelines, type KlH } from "../../../lib/security/keyLifelinesRender";

export function KeyLifelines({ keys, onNeed }: { keys: readonly KlKey[]; onNeed?: (need: KlNeed) => void }) {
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
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  // The card has 16px of padding and a 1px border on each side.
  const scene = useMemo(() => buildKeyLifelines({ keys, now, width: width - 34 }), [keys, now, width]);
  const closeUp = useMemo(() => (selectedId ? klCloseUp(keys, selectedId, now) : null), [keys, selectedId, now]);
  return <div ref={box}>{renderKeyLifelines(createElement as unknown as KlH, scene, { selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp, onNeed })}</div>;
}
