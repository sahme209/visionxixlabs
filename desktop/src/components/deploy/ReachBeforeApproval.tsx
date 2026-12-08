/**
 * Reach on an approval (Deployments → Approvals): what one deploy, merge or bypass approval, or one Agent
 * gateway request, touches. The row shows one line straight away (reachGlance: where it lands, how the last
 * times there went, a dot that turns red when the last release here went wrong), so the risky ones stand
 * out before anyone clicks. "See what it touches" opens the full picture (lib/reach/reach.ts, drawn by
 * reachRender.ts, shared with the cockpit). While the picture is open V19 reads it again every minute; when
 * it changes, a notice on top says what changed, and only "Show the new picture" moves what the decision
 * records as seen. A decision made on an older picture is recorded as "changed", never as "same".
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "../../../../lib/reach/reach.css";
import "../../../../lib/closeUp/closeUp.css";
import { buildReach, reachChanges, reachEvidenceLine, reachRecordSentence, rhCloseUp, type ReachData, type ReachGlance } from "../../../../lib/reach/reach";
import { renderReach, type RhH } from "../../../../lib/reach/reachRender";
import { desktopClient, type ReachRecordView } from "../../lib/desktopClient";

const RECHECK_MS = 60_000;

export function ReachBeforeApproval({ subject, onSeen, glanced }: {
  subject: { approval: string } | { gateway: string };
  onSeen?: (digest: string) => void;
  /** The glance the queue already read for every row at once (undefined: read it here; null: still reading). */
  glanced?: { glance: ReachGlance; records: ReachRecordView[] } | "failed" | null;
}) {
  const [open, setOpen] = useState(false);
  const [own, setGlance] = useState<{ glance: ReachGlance; records: ReachRecordView[] } | "failed" | null>(null);
  const glance = glanced === undefined ? own : glanced;
  const [state, setState] = useState<{ reach: ReachData; records: ReachRecordView[] } | "loading" | "failed" | null>(null);
  // A newer reading than the picture on screen, held until the person asks to see it.
  const [newer, setNewer] = useState<ReachData | null>(null);
  const [width, setWidth] = useState(760);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const key = "approval" in subject ? `a:${subject.approval}` : `g:${subject.gateway}`;

  useEffect(() => {
    if (glanced !== undefined) return;
    let live = true;
    void Promise.resolve().then(() => desktopClient.reachGlance(subject)).then((r) => { if (live) setGlance(r.ok ? r.data : "failed"); }, () => { if (live) setGlance("failed"); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, glanced === undefined]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void Promise.resolve().then(() => desktopClient.reach(subject)).then((r) => {
      if (!live) return;
      if (r.ok) { setState(r.data); onSeen?.(r.data.reach.digest); } else setState("failed");
    }, () => { if (live) setState("failed"); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key]);

  const drawn = typeof state === "object" && state !== null;
  const shownDigest = drawn ? state.reach.digest : null;
  // Read again every minute while the picture is open; keep a changed reading aside instead of swapping it in.
  useEffect(() => {
    if (!open || !shownDigest) return;
    let live = true;
    const timer = window.setInterval(() => {
      void Promise.resolve().then(() => desktopClient.reach(subject)).then((r) => {
        if (live && r.ok) setNewer(r.data.reach.digest === shownDigest ? null : r.data.reach);
      }, () => undefined);
    }, RECHECK_MS);
    return () => { live = false; window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, shownDigest, key]);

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
  const changes = useMemo(() => (drawn && newer ? reachChanges(state.reach, newer) : []), [drawn, state, newer]);
  const recorded = drawn ? state.records[0] : glance && glance !== "failed" ? glance.records[0] : undefined;
  const g = glance && glance !== "failed" ? glance.glance : null;
  const toggle = <button type="button" aria-expanded={open} onClick={() => { if (!open) { setState("loading"); setNewer(null); } setOpen(!open); }} className="rh-glance-open">{open ? "Hide" : g ? "See what it touches" : "What this touches"}</button>;

  function showNewer() {
    if (!drawn || !newer) return;
    setState({ ...state, reach: newer }); setNewer(null); setSelectedId(null);
    onSeen?.(newer.digest);
  }

  return (
    <div className="mt-1">
      {g
        ? <p className="rh-glance" data-tone={g.tone}>
            <span className="rh-glance-dot" aria-hidden="true" />
            <span className="rh-glance-what">{g.headline}.</span>
            {g.why ? <span className="rh-glance-why">{g.why}</span> : <span>{g.history}</span>}
            {toggle}
          </p>
        : <p className="rh-glance">{glance === null ? <span>Reading what this touches…</span> : null}{glance !== null && toggle}</p>}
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
