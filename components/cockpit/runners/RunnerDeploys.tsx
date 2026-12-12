"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDuration } from "@/lib/ci/ciKernel";
import { deployHeadline, deployNextAction, deploySummary, failedStepLine, logRefreshMs, orderDeploys, rolloutBatchViews, stepProgress, stepTone, type DeployRowInput } from "@/lib/runnerDeploy/deployPresentation";

export type RunnerDeploy = DeployRowInput & { executionId: string; skippedVariables: string[] };

const CHIP: Record<string, string> = {
  done: "border-emerald-400/25 text-emerald-200",
  now: "border-sky-400/50 bg-sky-400/10 text-sky-100",
  failed: "border-red-400/50 bg-red-400/10 text-red-100",
  skipped: "border-white/8 text-zinc-500 line-through",
  waiting: "border-white/10 text-zinc-400",
  untouched: "border-white/8 text-zinc-500",
  paused: "border-white/40 bg-white/10 text-zinc-100",
};

const DOT: Record<string, string | undefined> = { succeeded: "green", failed: "red", timed_out: "red", running: "blue", queued: undefined, cancelled: undefined, needs_decision: "amber" };

/** Governed deploys the runners carried out: live and recently broken first, one next action on each row, the log one press away. */
export function RunnerDeploys({ deploys, canCancel, onChanged }: { deploys: RunnerDeploy[] | null; canCancel: boolean; onChanged: () => Promise<void> | void }) {
  const [open, setOpen] = useState<string>();
  // Which server's log and steps are shown for a rollout to several servers; by default the one to look at.
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<{ id: string; text: string; tone: "ok" | "bad" }>();
  const now = Date.now();
  const rows = deploys ? orderDeploys(deploys, now) : [];

  // A failed deploy that is newest and first in the list opens its log by itself: that is where a person looks next.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (autoOpened.current || !rows[0]) return;
    const first = rows[0];
    if (first.status === "running" || first.status === "needs_decision" || ((first.status === "failed" || first.status === "timed_out") && now - Date.parse(first.finishedAt ?? first.createdAt) < 60 * 60_000)) {
      autoOpened.current = true;
      setOpen(first.id);
    }
  }, [rows, now]);

  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(undefined), 6_000); return () => clearTimeout(t); }, [note]);

  async function stop(id: string) {
    setBusy(id); setNote(undefined);
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel_deploy", jobId: id }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    const ok = Boolean(res?.ok && body?.ok);
    setNote({ id, tone: ok ? "ok" : "bad", text: ok ? "Stop requested. Servers not started yet won't be touched; a running one stops at its next step. Steps already run are not undone." : body?.error === "job_finished" ? "That deploy has already finished." : body?.error === "forbidden_role" ? "Your role can't stop deploys." : "The deploy couldn't be stopped. Try again." });
    await onChanged();
    setBusy(undefined);
  }

  async function decide(rowId: string, jobId: string, decision: "retry" | "skip" | "stop") {
    setBusy(rowId); setNote(undefined);
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "decide_deploy", jobId, decision }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; message?: string; data?: { sentence?: string } } | null : null;
    const ok = Boolean(res?.ok && body?.ok);
    setNote({ id: rowId, tone: ok ? "ok" : "bad", text: ok ? body?.data?.sentence ?? "Done." : body?.message ?? (body?.error === "forbidden_role" ? "Your role can't decide on deploys." : "That couldn't be saved. Try again.") });
    await onChanged();
    setBusy(undefined);
  }

  if (deploys !== null && deploys.length === 0) return null;
  return (
    <section aria-label="Deploys" className="cockpit-card cockpit-card-flush">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-white/8 px-4 py-3">
        <h2 className="text-sm text-zinc-200">Deploys</h2>
        <p className="text-xs text-zinc-400">{deploys === null ? "Couldn't be read right now" : deploySummary(rows, now)} · run from <span className="font-mono">.v19/deploy.json</span> after every gate passed</p>
      </div>
      {deploys === null && <p className="cockpit-empty-line px-4 py-3">Deploys couldn&apos;t be read right now. This page tries again every few seconds.</p>}
      <ul>
        {rows.map((deploy) => {
          const action = deployNextAction(deploy);
          const live = deploy.status === "queued" || deploy.status === "running";
          const progress = live && !(deploy.servers && deploy.servers.length > 1) ? stepProgress(deploy.steps) : null;
          const isOpen = open === deploy.id;
          const primary = action.kind === "why_failed" || action.kind === "add_runner";
          const batches = deploy.servers && deploy.servers.length > 1 ? rolloutBatchViews(deploy.servers) : null;
          const pickedServer = deploy.servers?.find((server) => server.jobId === picked[deploy.id]);
          const shown = pickedServer ?? { jobId: deploy.id, status: deploy.status, failedStep: deploy.failedStep, steps: deploy.steps, serverName: deploy.servers?.find((server) => server.jobId === deploy.id)?.serverName ?? null };
          const shownName = shown.serverName ?? "this server";
          return (
            <li key={deploy.id} className="cockpit-job-row flex-col items-stretch">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-zinc-100"><span className="cockpit-state-dot" data-tone={DOT[deploy.status]} aria-hidden="true" />{deployHeadline(deploy)}</p>
                  <p className="text-xs text-zinc-400">
                    {progress ? `${progress} · ` : ""}
                    {deploy.durationMs ? `took ${formatDuration(deploy.durationMs)} · ` : ""}
                    started {new Date(deploy.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </p>
                  {batches && (
                    <ol className="mt-2 flex flex-col gap-1" aria-label="Servers, by batch">
                      {batches.map((batch) => (
                        <li key={batch.batch} className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                          <span className="w-14 shrink-0">Batch {batch.batch + 1}</span>
                          {batch.servers.map((server) => (
                            <button key={server.jobId} type="button" onClick={() => { setPicked((p) => ({ ...p, [deploy.id]: server.jobId })); setOpen(deploy.id); }} aria-pressed={shown.jobId === server.jobId && isOpen} title={`Open the log for ${server.name}`} className={`rounded-full border px-2 py-0.5 text-xs ${CHIP[server.tone]}${shown.jobId === server.jobId && isOpen ? " ring-1 ring-white/30" : ""}`}>
                              {server.name}<span className="text-zinc-400"> · {server.word}</span>
                            </button>
                          ))}
                        </li>
                      ))}
                    </ol>
                  )}
                  {shown.steps.length > 0 && (
                    <ol className="mt-2 flex flex-wrap items-center gap-1.5" aria-label={batches ? `Steps on ${shownName}` : "Steps"}>
                      {batches && <li className="text-xs text-zinc-500">On {shownName}:</li>}
                      {shown.steps.map((step, i) => {
                        const tone = stepTone(step.status);
                        return <li key={`${i}-${step.name}`} className={`rounded-full border px-2 py-0.5 text-xs ${CHIP[tone]}`} aria-current={tone === "now" ? "step" : undefined}>{step.name}<span className="sr-only"> ({tone === "now" ? "running now" : step.status})</span></li>;
                      })}
                    </ol>
                  )}
                  {deploy.skippedVariables.length > 0 && <p className="mt-1 text-xs text-zinc-500">Left out, not valid variable names: {deploy.skippedVariables.join(", ")}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {action.kind === "decide" && canCancel && (
                    <div role="group" aria-label={action.label} className="flex items-center gap-2">
                      {action.canRetry && <button type="button" onClick={() => void decide(deploy.id, action.jobId, "retry")} disabled={busy === deploy.id} className="cockpit-btn cockpit-btn-sm cockpit-btn-primary">Retry</button>}
                      {deploy.servers && deploy.servers.length > 1 && <button type="button" onClick={() => void decide(deploy.id, action.jobId, "skip")} disabled={busy === deploy.id} className="cockpit-btn cockpit-btn-sm">Go on without it</button>}
                      <button type="button" onClick={() => void decide(deploy.id, action.jobId, "stop")} disabled={busy === deploy.id} className="cockpit-btn cockpit-btn-sm">Stop</button>
                    </div>
                  )}
                  {action.kind === "decide" && <button type="button" onClick={() => setOpen(isOpen ? undefined : deploy.id)} aria-expanded={isOpen} className="cockpit-btn cockpit-btn-sm">{isOpen ? "Hide log" : "Log"}</button>}
                  {action.kind === "decide" ? null : action.kind === "add_runner"
                    ? <Link href={action.href} className="cockpit-btn cockpit-btn-sm cockpit-btn-primary">{action.label}</Link>
                    : <button type="button" onClick={() => setOpen(isOpen ? undefined : deploy.id)} aria-expanded={isOpen} className={`cockpit-btn cockpit-btn-sm${primary && !isOpen ? " cockpit-btn-primary" : ""}`}>{isOpen ? "Hide log" : action.label}</button>}
                  {canCancel && live && <button type="button" onClick={() => void stop(deploy.id)} disabled={busy === deploy.id} aria-busy={busy === deploy.id} className="cockpit-btn cockpit-btn-sm">{busy === deploy.id ? "Stopping…" : "Stop"}</button>}
                </div>
              </div>
              {note?.id === deploy.id && <p role="status" className={`mt-2 text-xs ${note.tone === "ok" ? "text-zinc-300" : "text-red-300"}`}>{note.text}</p>}
              {isOpen && <DeployLog key={shown.jobId} id={shown.jobId} status={shown.status === "held" ? "queued" : shown.status === "needs_decision" ? "failed" : shown.status} failedStep={shown.failedStep} label={batches ? `Log from ${shownName}` : undefined} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The deploy's log, masked by the server; refreshes every few seconds while the deploy is live and opens at the failed step. */
function DeployLog({ id, status, failedStep, label }: { id: string; status: string; failedStep: string | null; label?: string }) {
  const [log, setLog] = useState<string | null>();
  const [failed, setFailed] = useState(false);
  const [readAt, setReadAt] = useState<number>();
  const box = useRef<HTMLPreElement>(null);
  const placed = useRef(false);
  const read = useCallback(async () => {
    const res = await fetch("/api/control/runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "deploy_log", jobId: id }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: { log: string } } | null : null;
    if (res?.ok && body?.ok && body.data) { setLog(body.data.log); setFailed(false); setReadAt(Date.now()); } else setFailed(true);
  }, [id]);
  useEffect(() => {
    void read();
    const every = logRefreshMs(status);
    if (!every) return;
    const t = setInterval(() => { if (!document.hidden) void read(); }, every);
    return () => clearInterval(t);
  }, [read, status]);
  useEffect(() => {
    const el = box.current;
    if (!el || log == null) return;
    const line = failedStepLine(log, failedStep);
    if (line >= 0 && !placed.current) {
      placed.current = true;
      el.scrollTop = Math.max(0, line * 16 - 32);
    } else if (status === "running" || status === "queued") {
      el.scrollTop = el.scrollHeight;
    }
  }, [log, failedStep, status]);
  return (
    <div className="mt-3">
      {label && <p className="mb-1 text-xs text-zinc-400">{label}</p>}
      {failed && <p role="status" className="text-xs text-zinc-400">{log == null ? "The log couldn't be read right now." : `Couldn't refresh. Showing the log from ${readAt ? new Date(readAt).toLocaleTimeString() : "earlier"}.`} <button type="button" onClick={() => void read()} className="underline">Try again</button></p>}
      {log === undefined && !failed && <p role="status" className="text-xs text-zinc-400">Reading the log…</p>}
      {log != null && (
        <pre ref={box} tabIndex={0} aria-label="Deploy log" className="max-h-80 overflow-auto rounded-lg border border-white/8 bg-black/40 p-3 font-mono text-xs leading-4 text-zinc-300">{log || (status === "queued" ? "Waiting for the runner to pick this up." : "Nothing written yet.")}</pre>
      )}
      {log != null && logRefreshMs(status) && <p className="mt-1 text-xs text-zinc-500">Updates every few seconds while the deploy runs. Secret values are masked.</p>}
    </div>
  );
}
