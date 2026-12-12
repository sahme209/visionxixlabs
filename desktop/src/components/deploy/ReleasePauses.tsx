/**
 * Deployments → Approvals, first group: deploy releases paused at a manual step that you may answer. A release
 * built from a deploy process stops at each manual intervention until a person says what they checked and
 * continues or stops it. Continue starts the next part through the governed deploy (every gate runs again); Stop
 * cancels the run and undoes nothing. The list comes from GET /api/desktop/decisions (only pauses this person may
 * answer); the rules live in lib/deployProcess/releaseKernel.ts (`mayAnswerPause`). Nothing shows when none wait.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { desktopClient } from "../../lib/desktopClient";
import { humanError } from "../../lib/errorMessages";
import { openCockpitPage } from "../../lib/cockpitLinks";
import { pauseRunId, type DecisionItem } from "../../../../lib/needsYou/otherDecisions";
import { Notice } from "../Notice";
import { DeployGroup } from "./deployShared";

const OUTCOME: Record<"stopped" | "finished" | "next_part_started", string> = {
  stopped: "Stopped. Steps that already ran are not undone.",
  finished: "Confirmed. That was the last step, so this release is done here.",
  next_part_started: "Continued. The next part is starting, and every deploy check runs again.",
};

const waited = (iso: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`;
};

export function ReleasePauses({ refreshKey }: { refreshKey?: number }) {
  const [items, setItems] = useState<DecisionItem[] | null | "unreadable">(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, { text: string; error: boolean }>>({});
  /** Answers given here stay on screen with what happened, after the pause leaves the list. */
  const [answered, setAnswered] = useState<Array<{ id: string; title: string; text: string }>>([]);
  /** One key per pause and decision, so a second press of the same button can't start a second part. */
  const keys = useRef(new Map<string, string>());

  const load = useCallback(() => {
    void Promise.resolve().then(() => desktopClient.getOtherDecisions()).then((r) => {
      if (!r.ok) { setItems((current) => current === null ? "unreadable" : current); return; }
      // null: the server couldn't read them. undefined: an older server that doesn't list pauses (nothing to show).
      setItems(r.data.releasePauses === null ? "unreadable" : r.data.releasePauses ?? []);
    }, () => setItems((current) => current === null ? "unreadable" : current));
  }, []);
  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => { const onFocus = () => load(); window.addEventListener("focus", onFocus); return () => window.removeEventListener("focus", onFocus); }, [load]);

  async function answer(item: DecisionItem, decision: "continue" | "abort") {
    const runId = pauseRunId(item);
    if (!runId) return;
    const note = (notes[item.id] ?? "").trim();
    if (note.length < 3) { setMessages((m) => ({ ...m, [item.id]: { text: "Say in a few words what you checked, then choose again.", error: true } })); return; }
    const slot = `${runId}:${decision}`;
    if (!keys.current.has(slot)) keys.current.set(slot, crypto.randomUUID());
    setBusy(slot);
    try {
      const r = await desktopClient.answerReleasePause(runId, decision, note, keys.current.get(slot)!).catch(() => ({ ok: false as const, error: "deploy_releases_unavailable" }));
      if (r.ok) {
        setAnswered((list) => [{ id: item.id, title: item.title, text: OUTCOME[r.data.outcome] }, ...list].slice(0, 5));
        setItems((current) => Array.isArray(current) ? current.filter((x) => x.id !== item.id) : current);
        setMessages((m) => Object.fromEntries(Object.entries(m).filter(([id]) => id !== item.id)));
      } else {
        // A refused next part keeps the run paused, so the same press may be tried again with a fresh key.
        keys.current.delete(slot);
        setMessages((m) => ({ ...m, [item.id]: { text: humanError(r.error, "The answer couldn't be saved. The release is still paused. Try again."), error: true } }));
      }
      load();
    } finally { setBusy(null); }
  }

  if (items === null) return null;
  if (items === "unreadable") return answered.length === 0 ? (
    <DeployGroup label="Releases paused for you">
      <Notice tone="danger" onRetry={load}>Couldn&apos;t check for paused releases. Any that wait are still paused.</Notice>
    </DeployGroup>
  ) : null;
  if (items.length === 0 && answered.length === 0) return null;
  return (
    <DeployGroup label="Releases paused for you" id="release-pauses">
      <ul aria-label="Releases paused for you" className="divide-y divide-white/5">
        {items.map((item) => {
          const runId = pauseRunId(item) ?? item.id;
          const message = messages[item.id];
          const noteId = `pause-note-${runId}`;
          return (
            <li key={item.id} className="px-4 py-3">
              <p className="flex items-start gap-2 text-sm text-zinc-100"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" aria-hidden="true" /><span>{item.title}</span></p>
              <p className="mt-1 text-xs text-zinc-400">Waiting {waited(item.since)}{item.by ? ` · started by ${item.by}` : ""}. Continue starts the next part and runs every deploy check again. Stop ends this release here; steps that already ran are not undone.</p>
              <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
                {item.facts.map((fact) => <div key={fact.label} className="flex gap-1.5"><dt className="text-zinc-500">{fact.label}</dt><dd className={fact.mono ? "font-mono text-zinc-200" : "text-zinc-200"}>{fact.value}</dd></div>)}
              </dl>
              <label htmlFor={noteId} className="mt-3 block text-xs text-zinc-300">What you checked</label>
              <input id={noteId} value={notes[item.id] ?? ""} maxLength={500} onChange={(e) => setNotes((n) => ({ ...n, [item.id]: e.target.value }))} placeholder="For example: smoke test passed on the canary" autoComplete="off"
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-zinc-100 outline-none focus:border-white/30" />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" className="btn-primary btn-sm" disabled={busy !== null} onClick={() => void answer(item, "continue")}>{busy === `${runId}:continue` ? "Continuing…" : "Continue"}</button>
                <button type="button" className="btn-secondary btn-sm" disabled={busy !== null} onClick={() => void answer(item, "abort")}>{busy === `${runId}:abort` ? "Stopping…" : "Stop the release"}</button>
                <button type="button" className="btn-secondary btn-quiet btn-sm" onClick={() => void openCockpitPage("/control/processes?tab=releases")}>See the plan in the cockpit ↗</button>
              </div>
              {message && <p role={message.error ? "alert" : "status"} className={`mt-2 text-xs ${message.error ? "text-rose-200" : "text-zinc-200"}`}>{message.text}</p>}
            </li>
          );
        })}
        {answered.map((done) => (
          <li key={`done-${done.id}`} className="px-4 py-3">
            <p className="text-sm text-zinc-300">{done.title}</p>
            <p role="status" className="mt-1 text-xs text-zinc-200">{done.text}</p>
          </li>
        ))}
      </ul>
    </DeployGroup>
  );
}
