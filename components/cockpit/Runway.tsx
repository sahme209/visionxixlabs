"use client";
/**
 * Cockpit wrapper for the Runway picture on Control → Runners: every test run at true time, waiting on
 * top and running on its runner's lane. The layout (lib/ci/runway.ts) and drawing (runwayRender.ts) are
 * pure; this owns the width, the clock, the window and which run is open. Hidden when the workspace has
 * no runner switched on and no test run in the last day. People who may apply changes can queue a failed
 * run again from its close-up; the server decides, and its refusal is shown in words.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import "@/lib/ci/runway.css";
import "@/lib/closeUp/closeUp.css";
import { buildRunway, rwCloseUp, type RwData } from "@/lib/ci/runway";
import { renderRunway, type RwH } from "@/lib/ci/runwayRender";

const RERUN_REFUSED: Record<string, string> = {
  forbidden_role: "Your role can't run test jobs again.",
  job_not_finished: "That run hasn't finished yet.",
  job_passed: "Those tests already passed on this commit.",
  job_superseded: "A newer commit replaced this one. Its tests are the ones that count.",
  pipeline_invalid: "The commit's .v19/ci.json is invalid. Fix it in a new commit; running again won't help.",
  no_runner: "No server takes this run: none has test jobs switched on, or they only test the newest commit on main.",
  job_not_found: "That run is no longer there.",
};

export function Runway({ data, canRerun = false }: { data: RwData; canRerun?: boolean }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  const [now, setNow] = useState(() => new Date());
  const [hours, setHours] = useState(6);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null);
  const busy = useRef(false);
  async function rerun(jobId: string) {
    if (busy.current) return;
    busy.current = true;
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rerun", jobId }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    busy.current = false;
    if (res?.ok && body?.ok) {
      setNote({ text: "Queued again. It waits on top until a runner takes it.", failed: false });
      setSelectedId(null);
      setNow(new Date());
      router.refresh();
    } else setNote({ text: RERUN_REFUSED[body?.error ?? ""] ?? "The run couldn't be queued again. Try again.", failed: true });
  }
  const open = data.jobs.some((job) => job.status === "queued" || job.status === "running");
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    // While something waits or runs, read the runs again so the picture follows it; otherwise only the clock moves.
    const timer = setInterval(() => { setNow(new Date()); if (open) router.refresh(); }, open ? 15_000 : 30_000);
    return () => clearInterval(timer);
  }, [open, router]);
  // The card has 16px of padding and a 1px border on each side.
  const scene = useMemo(() => buildRunway({ data, now, width: width - 34, hours }), [data, now, width, hours]);
  const closeUp = useMemo(() => (selectedId ? rwCloseUp(scene, selectedId, now) : null), [scene, selectedId, now]);
  if (data.jobs.length === 0 && !data.runners.some((runner) => runner.enabled)) return null;
  return (
    <div ref={box}>
      {renderRunway(createElement as unknown as RwH, scene, { selectedId: closeUp ? selectedId : null, onSelect: (id) => { setSelectedId(id); setNote(null); }, closeUp, onHours: setHours, onOpen: (id) => router.push(`/control/runners/${id}`), onRerun: canRerun ? (id) => void rerun(id) : undefined })}
      {note ? <p role={note.failed ? "alert" : "status"} className="cu-hint">{note.text}</p> : null}
    </div>
  );
}
