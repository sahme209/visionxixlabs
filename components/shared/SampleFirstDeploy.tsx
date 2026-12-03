/**
 * Two-minute first deploy with sample data, shared by the web cockpit (/control/first-deploy)
 * and the desktop app (Home). The rules come from the public sandbox engine; the guide's step
 * comes from lib/onboarding/firstDeployTour. State lives in this tab or window only.
 * Nothing here deploys, approves or changes anything in a real workspace; the host may record
 * that the person finished it (onComplete).
 */

import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { ACTORS, REFUSAL_TEXT, STEP_LABEL, hasActiveRuns, restoreState, sandboxReducer, seedState, type SandboxRun, type SandboxState, type StepName } from "../../lib/demo/sandbox/sandboxEngine";
import { TOUR_SERVICE, TOUR_TOTAL, TOUR_VERSION, buildSampleReceipt, tourActions, tourStep, verifySampleReceipt, webCryptoSha256, type SampleReceipt } from "../../lib/onboarding/firstDeployTour";

const TICK_MS = 800;
const STEPS: StepName[] = ["checks", "deploy", "health"];
const DOT: Record<string, string> = { pending: "bg-white/15", running: "bg-sky-300 motion-safe:animate-pulse", passed: "bg-emerald-400", failed: "bg-rose-400" };
const btn = "inline-flex min-h-9 items-center justify-center rounded-lg px-3.5 text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40";
const primary = `${btn} bg-zinc-100 text-zinc-950 hover:bg-white`;
const secondary = `${btn} border border-white/12 text-zinc-200 hover:bg-white/5`;
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function load(key: string): SandboxState {
  try { return restoreState(window.sessionStorage.getItem(key)); } catch { return seedState(); }
}

export interface SampleFirstDeployProps {
  /** Called once when the sample production deploy finished, with the receipt's head hash. */
  onComplete?: (headHash: string) => void | Promise<void>;
  /** Offer a file download of the receipt (the web cockpit); the desktop app copies it instead. */
  allowDownload?: boolean;
  /** Shown under the receipt: how to do the same for real. */
  next?: ReactNode;
  /** Tab storage for this host's copy, so the public demo and a signed-in workspace never share progress. */
  storageKey?: string;
}

export function SampleFirstDeploy({ onComplete, allowDownload = false, next, storageKey = "v19-first-deploy-v1" }: SampleFirstDeployProps) {
  const [initial, setInitial] = useState<SandboxState | null>(null);
  useEffect(() => { setInitial(load(storageKey)); }, [storageKey]);
  return initial ? <Body initial={initial} onComplete={onComplete} allowDownload={allowDownload} next={next} storageKey={storageKey} /> : <div className="min-h-[420px]" aria-busy="true" />;
}

function Body({ initial, onComplete, allowDownload, next, storageKey }: SampleFirstDeployProps & { initial: SandboxState; storageKey: string }) {
  const [s, dispatch] = useReducer(sandboxReducer, initial);
  const step = useMemo(() => tourStep(s), [s]);
  const [receipt, setReceipt] = useState<SampleReceipt | null>(null);
  const [verified, setVerified] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const reported = useRef<string | null>(null);

  useEffect(() => { try { window.sessionStorage.setItem(storageKey, JSON.stringify(s)); } catch { /* best-effort */ } }, [s, storageKey]);

  const active = hasActiveRuns(s);
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => dispatch({ type: "tick", at: Date.now() }), TICK_MS);
    return () => window.clearInterval(t);
  }, [active]);

  useEffect(() => {
    let live = true;
    if (step.id !== "done") { setReceipt(null); setVerified(null); return; }
    buildSampleReceipt(s, webCryptoSha256).then((r) => {
      if (!live || !r) return;
      setReceipt(r);
      if (reported.current !== r.headHash) { reported.current = r.headHash; void Promise.resolve(onComplete?.(r.headHash)).catch(() => undefined); }
    }).catch(() => undefined);
    return () => { live = false; };
  }, [s, step.id, onComplete]);

  const press = () => { for (const a of tourActions(s, Date.now())) dispatch(a); };
  const restart = () => { dispatch({ type: "reset" }); setCopied(false); };
  const svc = s.services.find((x) => x.id === TOUR_SERVICE)!;
  const runs = s.runs.filter((r) => r.serviceId === TOUR_SERVICE).slice(0, 2);
  const receiptText = receipt ? JSON.stringify(receipt, null, 2) : "";

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
      <div className="min-w-0 space-y-5">
        <section aria-labelledby="sample-step-title" className="rounded-2xl border border-white/8 bg-white/[0.035] p-5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs tabular-nums text-zinc-400">Step {step.number} of {TOUR_TOTAL}</p>
            <span className="rounded-full border border-amber-300/25 bg-amber-300/10 px-2 py-0.5 text-[11px] text-amber-200">Sample data</span>
          </div>
          <div aria-hidden="true" className="mt-3 h-1 overflow-hidden rounded-full bg-white/8"><div className="h-full rounded-full bg-zinc-200 transition-all" style={{ width: `${(Math.min(step.number - (step.id === "done" ? 0 : 1), TOUR_TOTAL) / TOUR_TOTAL) * 100}%` }} /></div>
          <h2 id="sample-step-title" className="mt-4 text-lg font-medium tracking-tight text-zinc-100">{step.title}</h2>
          <p className="mt-1 max-w-xl text-[13px] leading-5 text-zinc-400">{step.detail}</p>
          {s.lastRefusal && <p role="status" className="mt-3 rounded-lg border border-amber-300/25 bg-amber-300/5 p-3 text-[13px] leading-5 text-amber-100">Refused: {REFUSAL_TEXT[s.lastRefusal]}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {step.action && <button type="button" className={primary} onClick={press}>{step.action}</button>}
            {step.running && <p role="status" className="inline-flex min-h-9 items-center text-[13px] text-sky-200">Running…</p>}
            {(step.number > 1 || step.id === "off_path") && <button type="button" className={secondary} onClick={restart}>Start again</button>}
          </div>
        </section>

        <section aria-label="Sample service" className="rounded-2xl border border-white/8 bg-white/[0.035] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-zinc-100">{svc.name}</h3>
            <p className="text-xs text-zinc-400">Acting as {ACTORS[s.actingAs].name} · {ACTORS[s.actingAs].role}</p>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-[13px]">
            {(["staging", "production"] as const).map((env) => (
              <div key={env} className="rounded-xl bg-white/[0.03] p-3"><dt className="text-xs capitalize text-zinc-400">{env}</dt><dd className="mt-1 tabular-nums text-zinc-100">{svc.deployed[env].version}</dd></div>
            ))}
          </dl>
          {runs.length > 0 && <ul aria-label="Sample deploys" className="mt-3 space-y-2">{runs.map((r) => <RunRow key={r.id} run={r} />)}</ul>}
        </section>

        {receipt && (
          <section aria-labelledby="sample-receipt-title" className="rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.04] p-5">
            <h3 id="sample-receipt-title" className="text-sm font-medium text-zinc-100">Receipt</h3>
            <p className="mt-1 text-xs leading-5 text-zinc-400">{receipt.notice}</p>
            <dl className="mt-3 grid gap-2 text-[13px] sm:grid-cols-2">
              <div><dt className="text-xs text-zinc-400">Release</dt><dd className="text-zinc-100">{receipt.service} {receipt.release} to production</dd></div>
              <div><dt className="text-xs text-zinc-400">Requested by / approved by</dt><dd className="text-zinc-100">{receipt.requestedBy} / {receipt.approvedBy ?? "nobody"}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-zinc-400">Chain head (SHA-256 over {receipt.events.length} events)</dt><dd className="break-all font-mono text-[11px] text-zinc-300">{receipt.headHash}</dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className={secondary} onClick={() => { verifySampleReceipt(receipt, webCryptoSha256).then(setVerified, () => setVerified(false)); }}>Verify the chain</button>
              <button type="button" className={secondary} onClick={() => { navigator.clipboard?.writeText(receiptText).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? "Copied" : "Copy receipt"}</button>
              {allowDownload && <a className={secondary} download={`v19-sample-receipt-${TOUR_VERSION}.json`} href={`data:application/json;charset=utf-8,${encodeURIComponent(receiptText)}`}>Download receipt</a>}
            </div>
            {verified !== null && <p role="status" className={`mt-3 text-[13px] ${verified ? "text-emerald-300" : "text-rose-300"}`}>{verified ? `Verified: all ${receipt.events.length} events chain to the head hash.` : "The chain does not verify."}</p>}
            {next && <div className="mt-5 border-t border-white/10 pt-4">{next}</div>}
          </section>
        )}
      </div>

      <aside aria-labelledby="sample-activity-title" className="rounded-2xl border border-white/8 bg-white/[0.035] p-5">
        <h3 id="sample-activity-title" className="text-sm font-medium text-zinc-100">Audit trail</h3>
        {s.audit.length === 0 ? <p className="mt-2 text-xs leading-5 text-zinc-400">Every request, refusal, approval and result is recorded here as it happens.</p> : (
          <ol className="mt-3 space-y-3">
            {s.audit.slice(0, 12).map((a) => (
              <li key={a.seq} className="text-xs leading-5">
                <p className="text-zinc-500 tabular-nums">{time(a.at)} · {ACTORS[a.actor].name}</p>
                <p className={a.kind === "refused" ? "text-amber-200" : "text-zinc-300"}>{a.text}</p>
              </li>
            ))}
          </ol>
        )}
      </aside>
    </div>
  );
}

const RUN_STATUS: Record<SandboxRun["status"], string> = { waiting_approval: "Waiting for approval", running: "Running", succeeded: "Succeeded", rolled_back: "Rolled back", rejected: "Rejected" };

function RunRow({ run }: { run: SandboxRun }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/[0.03] p-3 text-[13px]">
      <span className="text-zinc-200">{run.version} to {run.env}</span>
      <span className="flex items-center gap-3">
        {STEPS.map((n) => <span key={n} className="flex items-center gap-1 text-[11px] text-zinc-400"><span aria-hidden="true" className={`h-2 w-2 rounded-full ${DOT[run.steps[n]]}`} />{STEP_LABEL[n]}</span>)}
        <span className="text-xs text-zinc-300">{RUN_STATUS[run.status]}</span>
      </span>
    </li>
  );
}
