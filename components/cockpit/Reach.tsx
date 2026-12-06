"use client";
/**
 * Cockpit "What this touches" on an approval (Governance → Approvals, Agent gateway): the Reach picture for
 * one deploy, merge or bypass approval, or one Agent gateway request. Layout (lib/reach/reach.ts) and drawing
 * (reachRender.ts) are shared with the desktop app; this loads the data when asked, owns the width and which
 * node is open, and notes which picture was shown so the decision buttons send it (lib/reach/reachSeen.ts).
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "@/lib/reach/reach.css";
import "@/lib/closeUp/closeUp.css";
import { buildReach, reachEvidenceLine, rhCloseUp, type ReachData } from "@/lib/reach/reach";
import { renderReach, type RhH } from "@/lib/reach/reachRender";
import { noteReachSeen } from "@/lib/reach/reachSeen";

type Records = Array<{ decision: string; digest: string; seen: "same" | "changed" | "not_opened"; recordedAt: string }>;

export function Reach({ subject }: { subject: { approval: string } | { gateway: string } }) {
  const id = "approval" in subject ? subject.approval : subject.gateway;
  const query = "approval" in subject ? `approval=${encodeURIComponent(subject.approval)}` : `gateway=${encodeURIComponent(subject.gateway)}`;
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ reach: ReachData; records: Records } | "loading" | "failed" | null>(null);
  const [width, setWidth] = useState(760);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setState("loading");
    fetch(`/api/control/reach?${query}`, { cache: "no-store" }).then((r) => r.json()).then((body: { ok?: boolean; data?: { reach: ReachData; records: Records } }) => {
      if (!live) return;
      if (body.ok && body.data) { setState(body.data); noteReachSeen(id, body.data.reach.digest); } else setState("failed");
    }, () => { if (live) setState("failed"); });
    return () => { live = false; };
  }, [open, query, id]);
  const drawn = typeof state === "object" && state !== null;
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, [drawn]);
  const scene = useMemo(() => (drawn ? buildReach({ data: state.reach, width: width - 34 }) : null), [drawn, state, width]);
  const closeUp = useMemo(() => (scene && drawn && selectedId ? rhCloseUp(scene, selectedId, new Date(state.reach.readAt)) : null), [scene, drawn, state, selectedId]);
  const recorded = drawn ? state.records[0] : undefined;
  return (
    <div className="mt-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="text-xs text-zinc-300 underline decoration-white/20 underline-offset-2 hover:text-zinc-100">
        {open ? "Hide what this touches" : "What this touches"}
      </button>
      {open && state === "loading" && <p className="mt-1 text-xs text-zinc-500">Reading V19&apos;s records…</p>}
      {open && state === "failed" && <p className="mt-1 text-xs text-zinc-500">What this change touches could not be read just now. The approval itself is unaffected.</p>}
      {open && scene && drawn && <div ref={box}>{renderReach(createElement as unknown as RhH, scene, {
        selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp,
        footer: recorded ? reachEvidenceLine(recorded) : "Your decision records this picture with the approval, and whether you opened it.",
      })}</div>}
    </div>);
}
