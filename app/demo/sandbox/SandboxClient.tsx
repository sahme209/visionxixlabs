"use client";

/**
 * Interactive sandbox UI. State lives in this tab only (sessionStorage), and the
 * reducer in lib/demo/sandbox/sandboxEngine.ts is the single source of the rules.
 */

import { useEffect, useMemo, useReducer, useState } from "react";
import Link from "next/link";
import {
  ACTORS, REFUSAL_TEXT, STEP_LABEL, TRY_THIS,
  hasActiveRuns, progress, restoreState, sandboxReducer, stagingProven,
  type ActorId, type SandboxEnv, type SandboxRun, type SandboxState, type StepName,
} from "@/lib/demo/sandbox/sandboxEngine";

const STORAGE_KEY = "v19-sandbox-v1";
const TICK_MS = 900;
const STEPS: StepName[] = ["checks", "deploy", "health"];

const STATUS_TEXT: Record<SandboxRun["status"], { label: string; cls: string }> = {
  waiting_approval: { label: "Waiting for approval", cls: "border-amber-300/30 bg-amber-300/10 text-amber-200" },
  running: { label: "Running", cls: "border-sky-300/30 bg-sky-300/10 text-sky-200" },
  succeeded: { label: "Succeeded", cls: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200" },
  rolled_back: { label: "Rolled back", cls: "border-rose-400/30 bg-rose-400/10 text-rose-200" },
  rejected: { label: "Rejected", cls: "border-white/15 bg-white/5 text-zinc-300" },
};
const STEP_DOT: Record<string, string> = { pending: "bg-white/15", running: "bg-sky-300 animate-pulse", passed: "bg-emerald-400", failed: "bg-rose-400" };

const btn = "inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40";
const primary = `${btn} bg-zinc-100 text-zinc-950 hover:bg-white`;
const secondary = `${btn} border border-white/12 text-zinc-200 hover:bg-white/5`;
const panel = "rounded-2xl border border-white/8 bg-[#0f0f0f] p-5";
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function SandboxClient() {
  // Restore after mount so the server render and the first client render match.
  const [initial, setInitial] = useState<SandboxState | null>(null);
  useEffect(() => {
    let saved: string | null = null;
    try { saved = window.sessionStorage.getItem(STORAGE_KEY); } catch { /* storage blocked: start fresh */ }
    setInitial(restoreState(saved));
  }, []);
  return initial ? <SandboxBody initial={initial} /> : <div className="mt-10 min-h-[480px]" aria-busy="true" />;
}

function SandboxBody({ initial }: { initial: SandboxState }) {
  const [s, dispatch] = useReducer(sandboxReducer, initial);
  const now = () => Date.now();

  useEffect(() => {
    try { window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* best-effort */ }
  }, [s]);

  const active = hasActiveRuns(s);
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => dispatch({ type: "tick", at: Date.now() }), TICK_MS);
    return () => window.clearInterval(t);
  }, [active]);

  const done = useMemo(() => progress(s), [s]);
  const waiting = s.runs.filter((r) => r.status === "waiting_approval");
  const me = ACTORS[s.actingAs];

  return (
    <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-6">
        <section aria-label="Sandbox controls" className={`${panel} flex flex-wrap items-center gap-4`}>
          <div className="flex items-center gap-2" role="group" aria-label="Acting as">
            <span className="text-xs text-zinc-400">Acting as</span>
            {(Object.keys(ACTORS) as ActorId[]).map((id) => (
              <button key={id} type="button" aria-pressed={s.actingAs === id} onClick={() => dispatch({ type: "switch_actor", actor: id, at: now() })}
                className={`${btn} ${s.actingAs === id ? "bg-white/12 text-white" : "text-zinc-400 hover:text-white"}`}>
                {ACTORS[id].name} <span className="ml-1 text-[11px] text-zinc-400">· {ACTORS[id].role}</span>
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-[13px] text-zinc-300">
            <input type="checkbox" checked={s.productionFrozen} onChange={(e) => dispatch({ type: "set_freeze", on: e.target.checked, at: now() })} className="h-4 w-4 accent-zinc-100" />
            Freeze production
          </label>
          <label className="flex items-center gap-2 text-[13px] text-zinc-300">
            <input type="checkbox" checked={s.breakNextHealthCheck} onChange={(e) => dispatch({ type: "set_break_health", on: e.target.checked, at: now() })} className="h-4 w-4 accent-zinc-100" />
            Make the next health check fail
          </label>
          <button type="button" onClick={() => { try { window.sessionStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ } dispatch({ type: "reset" }); }} className={`${secondary} ml-auto`}>Reset sandbox</button>
        </section>

        <div aria-live="polite">
          {s.lastRefusal ? (
            <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm text-rose-100">Refused · {REFUSAL_TEXT[s.lastRefusal]}</p>
          ) : null}
        </div>

        <section aria-labelledby="sb-services" className={panel}>
          <h2 id="sb-services" className="text-lg font-medium">Services</h2>
          <div className="mt-4 divide-y divide-white/8">
            {s.services.map((svc) => <ServiceRow key={svc.id} s={s} serviceId={svc.id} dispatch={dispatch} />)}
          </div>
        </section>

        <section aria-labelledby="sb-approvals" className={panel}>
          <h2 id="sb-approvals" className="text-lg font-medium">Waiting for approval · {waiting.length}</h2>
          {waiting.length === 0 ? <p className="mt-2 text-sm text-zinc-400">Production deploys appear here until someone other than the requester approves them.</p> : (
            <ul className="mt-4 space-y-3">
              {waiting.map((r) => {
                const svc = s.services.find((x) => x.id === r.serviceId)!;
                const mine = r.requestedBy === s.actingAs;
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/8 p-4">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-white">{svc.name} {r.version} → production</p>
                      <p className="text-xs text-zinc-400">Requested by {ACTORS[r.requestedBy].name}{mine ? " (you)" : ""}</p>
                    </div>
                    <button type="button" className={primary} onClick={() => dispatch({ type: "approve", runId: r.id, at: now() })}>Approve as {me.name.split(" ")[0]}</button>
                    <button type="button" className={secondary} onClick={() => dispatch({ type: "reject", runId: r.id, at: now() })}>Reject</button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="sb-runs" className={panel}>
          <h2 id="sb-runs" className="text-lg font-medium">Runs</h2>
          {s.runs.length === 0 ? <p className="mt-2 text-sm text-zinc-400">No runs yet. Deploy a version above.</p> : (
            <ol className="mt-4 space-y-3">
              {s.runs.slice(0, 12).map((r) => {
                const svc = s.services.find((x) => x.id === r.serviceId)!;
                const st = STATUS_TEXT[r.status];
                return (
                  <li key={r.id} className="rounded-xl border border-white/8 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm text-white">{r.kind === "rollback" ? "Rollback · " : ""}{svc.name} {r.version} → {r.env}</p>
                      <span className={`rounded-md border px-2 py-0.5 text-[11px] ${st.cls}`}>{st.label}</span>
                      <span className="ml-auto text-xs tabular-nums text-zinc-500">{time(r.at)}</span>
                    </div>
                    <ol className="mt-3 flex flex-wrap gap-4">
                      {STEPS.map((n) => (
                        <li key={n} className="flex items-center gap-2 text-xs text-zinc-300">
                          <span className={`h-2 w-2 rounded-full ${STEP_DOT[r.steps[n]]}`} aria-hidden />
                          {STEP_LABEL[n]} <span className="sr-only">: {r.steps[n]}</span>
                        </li>
                      ))}
                    </ol>
                    {r.note ? <p className="mt-2 text-xs text-zinc-400">{r.note}</p> : null}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>

      <aside className="space-y-6">
        <section aria-labelledby="sb-try" className={panel}>
          <h2 id="sb-try" className="text-lg font-medium">Try this</h2>
          <ol className="mt-3 space-y-2">
            {TRY_THIS.map((t) => (
              <li key={t.id} className="flex gap-2 text-sm">
                <span aria-hidden className={done[t.id] ? "text-emerald-300" : "text-zinc-600"}>{done[t.id] ? "✓" : "○"}</span>
                <span className={done[t.id] ? "text-zinc-400 line-through decoration-zinc-600" : "text-zinc-200"}>{t.text}</span>
                <span className="sr-only">{done[t.id] ? "(done)" : "(not done yet)"}</span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="sb-audit" className={panel}>
          <h2 id="sb-audit" className="text-lg font-medium">Audit log</h2>
          {s.audit.length === 0 ? <p className="mt-2 text-sm text-zinc-400">Every request, approval, refusal and rollback is recorded here.</p> : (
            <ol className="mt-3 max-h-[420px] space-y-3 overflow-y-auto pr-1">
              {s.audit.map((a) => (
                <li key={a.seq} className="text-xs leading-5">
                  <span className="tabular-nums text-zinc-500">{time(a.at)}</span> <span className="text-zinc-400">{ACTORS[a.actor].name}</span>
                  <p className={a.kind === "refused" || a.kind === "auto_rollback" ? "text-rose-200" : "text-zinc-300"}>{a.text}</p>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className={panel}>
          <h2 className="text-base font-medium">Want it for real?</h2>
          <p className="mt-2 text-sm leading-6 text-zinc-400">The desktop app runs these rules against your own pipelines, with checks, tickets, rollout rings and audit evidence.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/download" className={primary}>Download V19</Link>
            <Link href="/docs/approval-workflow" className={secondary}>Approval guide</Link>
          </div>
        </section>
      </aside>
    </div>
  );
}

function ServiceRow({ s, serviceId, dispatch }: { s: SandboxState; serviceId: string; dispatch: (a: Parameters<typeof sandboxReducer>[1]) => void }) {
  const svc = s.services.find((x) => x.id === serviceId)!;
  const [version, setVersion] = useState(svc.versions[svc.versions.length - 1]!);
  const proven = stagingProven(s, svc.id);
  const at = () => Date.now();
  const cell = (env: SandboxEnv) => (
    <div>
      <p className="text-[11px] uppercase tracking-[0.15em] text-zinc-500">{env}</p>
      <p className="mt-1 font-mono text-sm text-white">{svc.deployed[env].version}</p>
      <p className="text-[11px] text-zinc-500">{svc.deployed[env].previous ? `last good ${svc.deployed[env].previous}` : "no earlier version"}</p>
    </div>
  );
  return (
    <div className="grid gap-4 py-4 md:grid-cols-[150px_1fr_1fr_auto] md:items-center">
      <p className="font-mono text-sm text-zinc-200">{svc.name}</p>
      {cell("staging")}
      {cell("production")}
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor={`v-${svc.id}`}>Version for {svc.name}</label>
        <select id={`v-${svc.id}`} value={version} onChange={(e) => setVersion(e.target.value)} className="min-h-9 rounded-lg border border-white/12 bg-[#151515] px-2 text-[13px] text-zinc-100">
          {svc.versions.map((v) => <option key={v} value={v}>{v}{proven.has(v) ? " · passed staging" : ""}</option>)}
        </select>
        <button type="button" className={secondary} onClick={() => dispatch({ type: "deploy", serviceId: svc.id, version, env: "staging", at: at() })}>Deploy to staging</button>
        <button type="button" className={primary} onClick={() => dispatch({ type: "deploy", serviceId: svc.id, version, env: "production", at: at() })}>Deploy to production</button>
        <button type="button" className={secondary} onClick={() => dispatch({ type: "rollback", serviceId: svc.id, env: "production", at: at() })}>Roll back production</button>
      </div>
    </div>
  );
}
