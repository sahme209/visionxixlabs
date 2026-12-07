import { useEffect, useState } from "react";
import { Eye, MessageSquare, Pause, Play, Repeat, Trash2 } from "lucide-react";
import { desktopClient, type AgentRoutineSummary } from "../lib/desktopClient";
import { plainError } from "../lib/errorMessages";

const RESULT_TEXT: Record<string, string> = { ok: "Last run: OK", alert: "Last run: alert", proposal: "Last run: waiting for your approval", failed: "Last run: failed" };

function whenText(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
}

/**
 * Routines in the Agent's Details panel: the person's scheduled tasks and
 * watches, with Pause/Resume, Remove and a link to each routine's runs.
 * Routines are set up by asking the Agent.
 */
export function AgentRoutinesSection({ revision, onOpenConversation }: { revision: number; onOpenConversation: (conversationId: string) => void }) {
  const [routines, setRoutines] = useState<AgentRoutineSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    // A client without routines (or a failed request) shows the "not on your server yet" note.
    void Promise.resolve().then(() => desktopClient.listAgentRoutines()).catch(() => ({ ok: false as const, error: "routines_unavailable" })).then(result => {
      if (!current) return;
      if (result.ok) { setRoutines(result.data.routines); setError(null); setUnavailable(false); }
      else if (result.error === "HTTP 404" || result.error === "routines_unavailable") { setRoutines([]); setError(null); setUnavailable(true); }
      else { setRoutines(null); setError(plainError(result.error, "Routines couldn't be loaded. Nothing was lost.")); }
    });
    return () => { current = false; };
  }, [revision, attempt]);

  async function act(routine: AgentRoutineSummary, action: "pause" | "resume" | "delete") {
    setBusy(routine.id);
    const result = await desktopClient.manageAgentRoutine(routine.id, action);
    setBusy(null);
    if (result.ok) setAttempt(value => value + 1);
    else setError(plainError(result.error, action === "resume" && result.error === "routine_limit_reached" ? "This workspace already has 20 active routines. Pause or remove one first." : "That didn't work. Try again shortly."));
  }

  return (
    <section aria-labelledby="agent-routines-heading" className="rounded-lg border border-white/10 p-3">
      <h3 id="agent-routines-heading" className="flex items-center gap-1.5 text-xs font-medium text-zinc-200"><Repeat size={12} aria-hidden="true" />Routines</h3>
      <p className="mt-1 text-xs leading-5 text-zinc-500">Ask the Agent to do something on a schedule or to watch something for you, for example “every weekday at 9, summarise failed deploys” or “watch production and tell me if the error rate goes above 2%”.</p>
      {error && <p role="alert" className="mt-2 text-xs text-zinc-200">{error} <button data-help-id="agent.routines.retry" type="button" onClick={() => { setError(null); setAttempt(value => value + 1); }} className="underline underline-offset-2 hover:text-white">Try again</button></p>}
      {unavailable ? <p role="status" className="mt-2 text-xs leading-5 text-zinc-400">Routines aren't on your V19 server yet. They turn on by themselves with the next server update; nothing to set up.</p>
        : routines === null ? (error ? null : <p className="mt-2 text-xs text-zinc-500">Loading routines…</p>)
        : routines.length === 0 ? <p className="mt-2 text-xs text-zinc-500">No routines yet.</p>
        : <ul className="mt-2 space-y-2">
          {routines.map(routine => <li key={routine.id} className="rounded-md bg-white/[0.03] px-2.5 py-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-xs text-zinc-100">{routine.kind === "watch" ? <Eye size={12} aria-label="Watch" /> : <Repeat size={12} aria-label="Scheduled task" />}<span className="truncate">{routine.name}</span></p>
                <p className="text-xs text-zinc-500">{routine.when}{routine.status === "paused" ? " · Paused" : routine.nextRunAt ? ` · Next ${whenText(routine.nextRunAt)}` : ""}</p>
                {routine.lastResult && <p className={`text-xs ${routine.lastResult === "alert" || routine.lastResult === "failed" ? "text-zinc-100" : "text-zinc-500"}`} title={routine.lastSummary ?? undefined}>{RESULT_TEXT[routine.lastResult] ?? ""}{routine.lastSummary ? ` · ${routine.lastSummary}` : ""}</p>}
              </div>
              <div className="flex shrink-0 gap-1">
                <button data-help-id="agent.routines.open" type="button" aria-label={`Open runs of ${routine.name}`} onClick={() => onOpenConversation(routine.conversationId)} className="rounded-md p-1 text-zinc-300 hover:bg-white/6 hover:text-white"><MessageSquare size={13} aria-hidden /></button>
                {routine.status === "active"
                  ? <button data-help-id="agent.routines.pause" type="button" aria-label={`Pause ${routine.name}`} disabled={busy === routine.id} onClick={() => void act(routine, "pause")} className="rounded-md p-1 text-zinc-300 hover:bg-white/6 hover:text-white disabled:opacity-50"><Pause size={13} aria-hidden /></button>
                  : <button data-help-id="agent.routines.resume" type="button" aria-label={`Resume ${routine.name}`} disabled={busy === routine.id} onClick={() => void act(routine, "resume")} className="rounded-md p-1 text-zinc-300 hover:bg-white/6 hover:text-white disabled:opacity-50"><Play size={13} aria-hidden /></button>}
                <button data-help-id="agent.routines.remove" type="button" aria-label={`Remove ${routine.name}`} disabled={busy === routine.id} onClick={() => void act(routine, "delete")} className="rounded-md p-1 text-zinc-400 hover:bg-white/6 hover:text-white disabled:opacity-50"><Trash2 size={13} aria-hidden /></button>
              </div>
            </div>
          </li>)}
        </ul>}
      <p className="mt-2 text-xs leading-5 text-zinc-500">Routines run as you and never change anything on their own: a change they want waits for your approval. Each run uses AI credits.</p>
    </section>
  );
}
