import { useEffect, useState } from "react";
import { MessageSquare, Play, Square, Target } from "lucide-react";
import { desktopClient, type AgentGoalSummary } from "../lib/desktopClient";
import { plainError } from "../lib/errorMessages";
import { isCreditStop } from "../../../lib/billing/agentCreditStop";
import { AgentCreditStop } from "./AgentCreditStop";

const STATUS_TEXT: Record<string, string> = {
  active: "Working",
  waiting_person: "Needs you",
  done: "Says it is done",
  stopped: "Stopped",
  out_of_time: "Ran out of time",
  failed: "Failed",
};

const ERROR_TEXT: Record<string, string> = {
  goals_switched_off: "Background goals are switched off for this workspace. An owner or admin turns them on in the cockpit under AI agents.",
  goal_not_yours: "Only the person who started this goal can set it going again.",
  goal_already_running: "You already have a goal running. Stop it first, or wait for it to finish.",
  goal_workspace_limit_reached: "This workspace already has three goals running. Stop one first.",
  goal_already_finished: "This goal has already finished.",
};

const DONE_STEP = new Set(["completed", "done"]);

function timeLeft(iso: string, now: number): string {
  const minutes = Math.round((new Date(iso).getTime() - now) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  return minutes >= 90 ? `about ${Math.round(minutes / 60)} h left` : `${minutes} min left`;
}

const compact = (value: number): string => value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}M` : value >= 10_000 ? `${Math.round(value / 1000)}k` : value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value);

/** "14 model calls · 182k tokens · on <model>", or nothing before the first call (and on older servers). */
export function goalUsageText(usage: AgentGoalSummary["usage"]): string {
  if (!usage || !usage.modelCalls) return "";
  const tokens = usage.inputTokens + usage.outputTokens;
  return [`${usage.modelCalls} model ${usage.modelCalls === 1 ? "call" : "calls"}`, tokens ? `${compact(tokens)} tokens` : "", usage.model ? `on ${usage.model.split("/").pop()}` : ""].filter(Boolean).join(" · ");
}

/**
 * Goals in the Agent's Details panel: work the Agent keeps doing in the
 * background, with its to-do list, the last thing it said, Stop, and an
 * answer box when it is waiting for the person. Goals are started by asking
 * the Agent in Build mode. "Done" is the Agent's own claim; V19 does not check it.
 */
export function AgentGoalsSection({ revision, onOpenConversation }: { revision: number; onOpenConversation: (conversationId: string) => void }) {
  const [goals, setGoals] = useState<AgentGoalSummary[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let current = true;
    // A client without goals (or a failed request) shows the "not on your server yet" note.
    void Promise.resolve().then(() => desktopClient.listAgentGoals()).catch(() => ({ ok: false as const, error: "goals_unavailable" })).then(result => {
      if (!current) return;
      if (result.ok) { setNow(Date.now()); setGoals(result.data.goals); setEnabled(result.data.enabled); setError(null); setUnavailable(false); }
      else if (result.error === "HTTP 404" || result.error === "goals_unavailable") { setGoals([]); setError(null); setUnavailable(true); }
      else { setGoals(null); setError(plainError(result.error, "Goals couldn't be loaded. Nothing was lost.")); }
    });
    return () => { current = false; };
  }, [revision, attempt]);

  // A goal works in the background, so look again every minute while one is open.
  const anyOpen = Boolean(goals?.some(goal => goal.status === "active" || goal.status === "waiting_person"));
  useEffect(() => {
    if (!anyOpen) return;
    const timer = window.setInterval(() => setAttempt(value => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [anyOpen]);

  async function act(goal: AgentGoalSummary, action: "stop" | "resume") {
    setBusy(goal.id);
    const note = action === "resume" ? (answers[goal.id] ?? "").trim() : "";
    const result = await desktopClient.manageAgentGoal(goal.id, action, note || undefined);
    setBusy(null);
    if (result.ok) { setAnswers(value => ({ ...value, [goal.id]: "" })); setError(null); setAttempt(value => value + 1); }
    else setError(ERROR_TEXT[result.error] ?? plainError(result.error, "That didn't work. Try again shortly."));
  }

  return (
    <section aria-labelledby="agent-goals-heading" className="rounded-lg border border-white/10 p-3">
      <h3 id="agent-goals-heading" className="flex items-center gap-1.5 text-xs font-medium text-zinc-200"><Target size={12} aria-hidden="true" />Goals</h3>
      <p className="mt-1 text-xs leading-5 text-zinc-500">In Build mode, ask the Agent to keep going after you leave, for example “keep working until the tests pass, open a pull request and email me”.</p>
      {error && <p role="alert" className="mt-2 text-xs text-zinc-200">{error} <button data-help-id="agent.goals.retry" type="button" onClick={() => { setError(null); setAttempt(value => value + 1); }} className="underline underline-offset-2 hover:text-white">Try again</button></p>}
      {unavailable ? <p role="status" className="mt-2 text-xs leading-5 text-zinc-400">Goals are not on your V19 server yet. They arrive with the next server update; nothing to set up.</p>
        : goals === null ? (error ? null : <p className="mt-2 text-xs text-zinc-500">Loading goals…</p>)
        : <>
          {!enabled && <p role="status" className="mt-2 text-xs leading-5 text-zinc-400">Background goals are switched off for this workspace. An owner or admin turns them on in the cockpit under AI agents.</p>}
          {goals.length === 0 ? (enabled ? <p className="mt-2 text-xs text-zinc-500">No goals yet.</p> : null)
            : <ul className="mt-2 space-y-2">
              {goals.map(goal => {
                const open = goal.status === "active" || goal.status === "waiting_person";
                const doneSteps = goal.plan.filter(step => DONE_STEP.has(step.status)).length;
                const left = goal.status === "active" ? timeLeft(goal.deadlineAt, now) : "";
                const canResume = goal.mine && enabled && goal.status !== "active" && goal.status !== "done";
                // A goal waiting for money gets the same offer as a stopped chat step: add credit here, then Keep going.
                const creditStop = canResume && goal.status === "waiting_person" && goal.waitingFor && isCreditStop(goal.waitingFor) ? goal.waitingFor : null;
                return <li key={goal.id} className="rounded-md bg-white/[0.03] px-2.5 py-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs text-zinc-100" title={goal.goal}>{goal.title}</p>
                      <p className={`text-xs ${goal.status === "waiting_person" || goal.status === "failed" ? "text-zinc-100" : "text-zinc-500"}`}>
                        {STATUS_TEXT[goal.status] ?? goal.status}{goal.legs ? ` · ${goal.legs} ${goal.legs === 1 ? "leg" : "legs"}` : ""}{left ? ` · ${left}` : ""}{goal.repositoryFullName ? ` · ${goal.repositoryFullName}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <button data-help-id="agent.goals.open" type="button" aria-label={`Open the chat of ${goal.title}`} onClick={() => onOpenConversation(goal.conversationId)} className="rounded-md p-1 text-zinc-300 hover:bg-white/6 hover:text-white"><MessageSquare size={13} aria-hidden /></button>
                      {open && <button data-help-id="agent.goals.stop" type="button" aria-label={`Stop ${goal.title}`} disabled={busy === goal.id} onClick={() => void act(goal, "stop")} className="rounded-md p-1 text-zinc-300 hover:bg-white/6 hover:text-white disabled:opacity-50"><Square size={13} aria-hidden /></button>}
                    </div>
                  </div>
                  {goal.plan.length > 0 && <>
                    <div className="mt-1.5 flex gap-0.5" role="img" aria-label={`${doneSteps} of ${goal.plan.length} steps done`}>
                      {goal.plan.map((step, index) => <i key={index} className={`h-1 flex-1 rounded-full ${DONE_STEP.has(step.status) ? "bg-zinc-200" : step.status === "in_progress" ? "bg-zinc-500" : "bg-white/10"}`} />)}
                    </div>
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-300">{doneSteps} of {goal.plan.length} steps done</summary>
                      <ol className="mt-1 space-y-0.5">
                        {goal.plan.map((step, index) => <li key={index} className={`text-xs leading-5 ${DONE_STEP.has(step.status) ? "text-zinc-500 line-through" : step.status === "in_progress" ? "text-zinc-100" : "text-zinc-400"}`}>{step.text}</li>)}
                      </ol>
                    </details>
                  </>}
                  {goal.lastSummary && !creditStop && <p className="mt-1 text-xs leading-5 text-zinc-400">{goal.lastSummary}</p>}
                  {creditStop && <div className="mt-1.5"><AgentCreditStop code={creditStop} subject="goal" busy={busy === goal.id} onContinue={() => void act(goal, "resume")} /></div>}
                  {goalUsageText(goal.usage) && <p className="mt-1 text-xs text-zinc-500" title="Model calls this goal has made and the tokens the model provider reported for them. Credits are settled per call in the cockpit under Usage and billing.">{goalUsageText(goal.usage)}</p>}
                  {canResume && !creditStop && <form className="mt-1.5 flex gap-1" onSubmit={event => { event.preventDefault(); void act(goal, "resume"); }}>
                    <input data-help-id="agent.goals.answer" aria-label={`Your answer for ${goal.title}`} value={answers[goal.id] ?? ""} maxLength={1000} onChange={event => setAnswers(value => ({ ...value, [goal.id]: event.target.value }))} placeholder={goal.status === "waiting_person" ? "Your answer" : "A note for the Agent (optional)"} className="h-7 min-w-0 flex-1 rounded-md border border-white/10 bg-transparent px-2 text-xs text-zinc-100 placeholder:text-zinc-600" />
                    <button data-help-id="agent.goals.resume" type="submit" disabled={busy === goal.id} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-white/10 px-2 text-xs text-zinc-200 hover:bg-white/6 hover:text-white disabled:opacity-50"><Play size={12} aria-hidden />Keep going</button>
                  </form>}
                </li>;
              })}
            </ul>}
        </>}
      <p className="mt-2 text-xs leading-5 text-zinc-500">A goal works as you, only on its own branches. It never merges or deploys: those wait for you. “Done” is its own word; check the pull request. Each leg uses AI credits.</p>
    </section>
  );
}
