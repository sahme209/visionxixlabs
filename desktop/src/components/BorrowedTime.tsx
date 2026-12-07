/**
 * Desktop wrapper for the Borrowed time picture on Privileged access: every loan of a higher role on one
 * true-time rail. The layout (lib/iam/borrowedTime.ts) and drawing (borrowedTimeRender.ts) are shared
 * with the cockpit; this owns the width and the clock. Hidden when the workspace has never lent a role.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "../../../lib/iam/borrowedTime.css";
import "../../../lib/closeUp/closeUp.css";
import { btCloseUp, buildBorrowedTime, type BtGrant } from "../../../lib/iam/borrowedTime";
import { renderBorrowedTime, type BtH } from "../../../lib/iam/borrowedTimeRender";

export function BorrowedTime({ grants, standing }: { grants: readonly BtGrant[]; standing?: number | null }) {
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
  const scene = useMemo(() => buildBorrowedTime({ grants, now, width: width - 34, standing }), [grants, now, width, standing]);
  const closeUp = useMemo(() => (selectedId ? btCloseUp(grants, selectedId, now) : null), [grants, selectedId, now]);
  if (grants.length === 0 && (standing === undefined || standing === null)) return null;
  return <div ref={box}>{renderBorrowedTime(createElement as unknown as BtH, scene, { selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp })}</div>;
}
