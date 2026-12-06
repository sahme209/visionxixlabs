/**
 * "What this touches" on an approval (Deployments → Approvals): opens the Reach picture for one deploy,
 * merge or bypass approval, or one Agent gateway request. The layout (lib/reach/reach.ts) and drawing
 * (reachRender.ts) are shared with the cockpit; this loads the data when the person asks for it, owns the
 * width and which node is open, and tells the panel which picture was shown so the decision can record it.
 * Closed by default so a list of approvals stays a list.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "../../../../lib/reach/reach.css";
import "../../../../lib/closeUp/closeUp.css";
import { buildReach, reachEvidenceLine, rhCloseUp, type ReachData } from "../../../../lib/reach/reach";
import { renderReach, type RhH } from "../../../../lib/reach/reachRender";
import { desktopClient } from "../../lib/desktopClient";

type Records = Array<{ userId: string; decision: string; digest: string; seen: "same" | "changed" | "not_opened"; recordedAt: string }>;

export function ReachBeforeApproval({ subject, onSeen }: { subject: { approval: string } | { gateway: string }; onSeen?: (digest: string) => void }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ reach: ReachData; records: Records } | "loading" | "failed" | null>(null);
  const [width, setWidth] = useState(760);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const key = "approval" in subject ? `a:${subject.approval}` : `g:${subject.gateway}`;
  useEffect(() => {
    if (!open) return;
    let live = true;
    setState("loading");
    void Promise.resolve().then(() => desktopClient.reach(subject)).then((r) => {
      if (!live) return;
      if (r.ok) { setState(r.data); onSeen?.(r.data.reach.digest); } else setState("failed");
    }, () => { if (live) setState("failed"); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key]);
  const drawn = typeof state === "object" && state !== null;
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, [drawn]);
  // The card has 16px of padding and a 1px border on each side.
  const scene = useMemo(() => (drawn ? buildReach({ data: state.reach, width: width - 34 }) : null), [drawn, state, width]);
  const closeUp = useMemo(() => (scene && drawn && selectedId ? rhCloseUp(scene, selectedId, new Date(state.reach.readAt)) : null), [scene, drawn, state, selectedId]);
  const recorded = drawn ? state.records[0] : undefined;
  return (
    <div className="mt-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="text-[12px] text-zinc-300 underline decoration-white/20 underline-offset-2 hover:text-zinc-100">
        {open ? "Hide what this touches" : "What this touches"}
      </button>
      {open && state === "loading" && <p className="mt-1 text-[12px] text-zinc-500">Reading V19's records…</p>}
      {open && state === "failed" && <p className="mt-1 text-[12px] text-zinc-500">What this change touches could not be read just now. The approval itself is unaffected.</p>}
      {open && scene && drawn && <div ref={box}>{renderReach(createElement as unknown as RhH, scene, {
        selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp,
        footer: recorded ? reachEvidenceLine(recorded) : "Your decision records this picture with the approval, and whether you opened it.",
      })}</div>}
    </div>);
}
