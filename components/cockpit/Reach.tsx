"use client";
/**
 * Cockpit Reach on an approval (Governance → Approvals, Agent gateway): what one deploy, merge or bypass
 * approval, or one Agent gateway request, touches. Same flow as the desktop app: one line on the row straight
 * away (reachGlance, with a dot that turns red when the last release here went wrong), "See what it touches"
 * opens the full picture (lib/reach/reach.ts, drawn by reachRender.ts), and while it is open V19 reads it again
 * every minute. A changed reading is shown as a notice that says what changed; only "Show the new picture"
 * moves what the decision buttons send as seen (lib/reach/reachSeen.ts), so a decision on an older picture is
 * recorded as "changed".
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "@/lib/reach/reach.css";
import "@/lib/closeUp/closeUp.css";
import { buildReach, reachChanges, reachEvidenceLine, reachRecordSentence, rhCloseUp, type ReachData, type ReachGlance } from "@/lib/reach/reach";
import { renderReach, type RhH } from "@/lib/reach/reachRender";
import { noteReachSeen } from "@/lib/reach/reachSeen";

type Records = Array<{ decision: string; digest: string; seen: "same" | "changed" | "not_opened"; recordedAt: string; by?: string | null; reached?: string | null }>;
const RECHECK_MS = 60_000;

async function read<T>(query: string): Promise<T | null> {
  try {
    const body = await (await fetch(`/api/control/reach?${query}`, { cache: "no-store" })).json() as { ok?: boolean; data?: T };
    return body.ok && body.data ? body.data : null;
  } catch {
    return null;
  }
}

export function Reach({ subject, glanced }: {
  subject: { approval: string } | { gateway: string } | { run: string };
  /** The glance the page already read on the server (undefined: read it here). */
  glanced?: { glance: ReachGlance; records: Records } | "failed";
}) {
  const id = "approval" in subject ? subject.approval : "gateway" in subject ? subject.gateway : subject.run;
  const query = "approval" in subject ? `approval=${encodeURIComponent(subject.approval)}` : "gateway" in subject ? `gateway=${encodeURIComponent(subject.gateway)}` : `run=${encodeURIComponent(subject.run)}`;
  const [open, setOpen] = useState(false);
  const [own, setGlance] = useState<{ glance: ReachGlance; records: Records } | "failed" | null>(null);
  const glance = glanced ?? own;
  const [state, setState] = useState<{ reach: ReachData; records: Records } | "loading" | "failed" | null>(null);
  const [newer, setNewer] = useState<ReachData | null>(null);
  const [width, setWidth] = useState(760);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (glanced) return;
    let live = true;
    void read<{ glance: ReachGlance; records: Records }>(`glance=1&${query}`).then((data) => { if (live) setGlance(data ?? "failed"); });
    return () => { live = false; };
  }, [query, glanced]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void read<{ reach: ReachData; records: Records }>(query).then((data) => {
      if (!live) return;
      if (data) { setState(data); noteReachSeen(id, data.reach.digest); } else setState("failed");
    });
    return () => { live = false; };
  }, [open, query, id]);

  const drawn = typeof state === "object" && state !== null;
  const shownDigest = drawn ? state.reach.digest : null;
  useEffect(() => {
    if (!open || !shownDigest) return;
    let live = true;
    const timer = window.setInterval(() => {
      void read<{ reach: ReachData }>(query).then((data) => { if (live && data) setNewer(data.reach.digest === shownDigest ? null : data.reach); });
    }, RECHECK_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [open, shownDigest, query]);

  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, [drawn]);
  const scene = useMemo(() => (drawn ? buildReach({ data: state.reach, width: width - 34 }) : null), [drawn, state, width]);
  const closeUp = useMemo(() => (scene && drawn && selectedId ? rhCloseUp(scene, selectedId, new Date(state.reach.readAt)) : null), [scene, drawn, state, selectedId]);
  const changes = useMemo(() => (drawn && newer ? reachChanges(state.reach, newer) : []), [drawn, state, newer]);
  const recorded = drawn ? state.records[0] : glance && glance !== "failed" ? glance.records[0] : undefined;
  const g = glance && glance !== "failed" ? glance.glance : null;
  const toggle = <button type="button" aria-expanded={open} onClick={() => { if (!open) { setState("loading"); setNewer(null); } setOpen(!open); }} className="rh-glance-open">{open ? "Hide" : g ? "See what it touches" : "What this touches"}</button>;

  function showNewer() {
    if (!drawn || !newer) return;
    setState({ ...state, reach: newer }); setNewer(null); setSelectedId(null);
    noteReachSeen(id, newer.digest);
  }

  return (
    <div className="mt-2">
      {g
        ? <p className="rh-glance" data-tone={g.tone}>
            <span className="rh-glance-dot" aria-hidden="true" />
            <span className="rh-glance-what">{g.headline}.</span>
            {g.why ? <span className="rh-glance-why">{g.why}</span> : <span>{g.history}</span>}
            {toggle}
          </p>
        : <p className="rh-glance">{glance === null ? <span>Reading what this touches…</span> : toggle}</p>}
      {recorded && !open && <p className="rh-record">{reachRecordSentence(recorded)}</p>}
      {open && state === "loading" && <p className="rh-record">Reading V19&apos;s records…</p>}
      {open && state === "failed" && <p className="rh-record">What this change touches could not be read just now. The approval itself is unaffected.</p>}
      {open && newer && <div className="rh-changed" role="status">
        Changed since you opened it:
        <ul>{changes.map((line) => <li key={line}>{line}</li>)}</ul>
        <button type="button" onClick={showNewer}>Show the new picture</button>
      </div>}
      {open && scene && drawn && <div ref={box}>{renderReach(createElement as unknown as RhH, scene, {
        selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp,
        footer: newer ? "If you decide now, V19 records that the picture changed after you looked." : recorded ? reachEvidenceLine(recorded) : "Your decision records this picture with the approval, and whether you opened it.",
      })}</div>}
    </div>);
}
