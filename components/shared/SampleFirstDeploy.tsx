/**
 * Guided first deploy with sample data, shared by the web cockpit (/control/first-deploy), the
 * desktop app (Home) and the public demo (/demo/first-deploy). Three scenarios (approved release,
 * bad release caught, change freeze) run on the public sandbox engine; the guide's step comes from
 * lib/onboarding/firstDeployTour. State lives in this tab or window only. Nothing here deploys,
 * approves or changes anything in a real workspace; the host may record that the person finished
 * a scenario (onComplete).
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { ACTORS, REFUSAL_TEXT, STEP_LABEL, hasActiveRuns, restoreState, sandboxReducer, type ActorId, type AuditEntry, type SandboxRun, type SandboxState, type StepName } from "../../lib/demo/sandbox/sandboxEngine";
import {
  EVIDENCE_NOTE, SCENARIOS, TOUR_SERVICE, TOUR_VERSION, buildSampleReceipt, checkSampleReceipt, elapsedSeconds, formatElapsed, isScenarioId, sampleEvidence,
  scenarioById, tamperedReceipt, tourActions, tourStep, webCryptoSha256, type ReceiptCheck, type SampleReceipt, type ScenarioId,
} from "../../lib/onboarding/firstDeployTour";

const TICK_MS = 800;
const STEPS: StepName[] = ["checks", "deploy", "health"];
/** Step state as a shape, not just a colour, so passed and failed read the same on every host and theme. */
function StepGlyph({ state }: { state: string }) {
  if (state === "passed") return <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 text-emerald-300"><circle cx="6" cy="6" r="5.5" fill="currentColor" opacity=".18" /><path d="M3.6 6.2l1.6 1.6 3.2-3.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  if (state === "failed") return <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 text-rose-300"><circle cx="6" cy="6" r="5.5" fill="currentColor" opacity=".18" /><path d="M4.2 4.2l3.6 3.6M7.8 4.2L4.2 7.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
  if (state === "running") return <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 text-zinc-200 motion-safe:animate-spin"><circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="1.4" /><path d="M6 1.4a4.6 4.6 0 0 1 4.6 4.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
  return <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 text-zinc-600"><circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 2" /></svg>;
}
const btn = "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3.5 text-[13px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-200 disabled:cursor-not-allowed disabled:opacity-40";
const primary = `${btn} bg-zinc-100 text-zinc-950 hover:bg-white`;
const secondary = `${btn} border border-white/12 text-zinc-200 hover:bg-white/5`;
const card = "rounded-2xl border border-white/8 bg-white/[0.035] p-5";
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const initials = (id: ActorId) => ACTORS[id].name.split(" ").map((p) => p[0]).join("");

function read(key: string): string | null {
  try { return window.sessionStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string) {
  try { window.sessionStorage.setItem(key, value); } catch { /* best-effort */ }
}
function readDone(key: string): ScenarioId[] {
  try { const v = JSON.parse(read(key) ?? "[]"); return Array.isArray(v) ? v.filter(isScenarioId) : []; } catch { return []; }
}

export interface SampleFirstDeployProps {
  /** Called once per scenario run that finished, with the receipt's head hash and the scenario. */
  onComplete?: (headHash: string, scenario: ScenarioId) => void | Promise<void>;
  /** Offer a file download of the receipt (the web cockpit); the desktop app copies it instead. */
  allowDownload?: boolean;
  /** Shown under the receipt: how to do the same for real. */
  next?: ReactNode;
  /** Tab storage for this host's copy, so the public demo and a signed-in workspace never share progress. */
  storageKey?: string;
}

export function SampleFirstDeploy({ onComplete, allowDownload = false, next, storageKey = "v19-first-deploy-v2" }: SampleFirstDeployProps) {
  const [scenario, setScenario] = useState<ScenarioId | null>(null);
  const [initial, setInitial] = useState<SandboxState | null>(null);
  const [done, setDone] = useState<ScenarioId[]>([]);

  useEffect(() => {
    const saved = read(`${storageKey}:scenario`);
    const pick = isScenarioId(saved) ? saved : "two_person";
    setDone(readDone(`${storageKey}:done`));
    setInitial(restoreState(read(`${storageKey}:${pick}`)));
    setScenario(pick);
  }, [storageKey]);

  const choose = (id: ScenarioId) => {
    write(`${storageKey}:scenario`, id);
    setInitial(restoreState(read(`${storageKey}:${id}`)));
    setScenario(id);
  };
  const finished = useCallback((headHash: string, id: ScenarioId) => {
    setDone((prev) => {
      if (prev.includes(id)) return prev;
      const nextDone = [...prev, id];
      write(`${storageKey}:done`, JSON.stringify(nextDone));
      return nextDone;
    });
    void Promise.resolve(onComplete?.(headHash, id)).catch(() => undefined);
  }, [onComplete, storageKey]);

  const nextUp = SCENARIOS.find((x) => x.id !== scenario && !done.includes(x.id));
  if (!scenario || !initial) return <div className="min-h-[520px]" aria-busy="true" />;
  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="text-xs text-zinc-400">Pick a scenario <span className="tabular-nums">({done.length} of {SCENARIOS.length} done)</span></legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {SCENARIOS.map((x, i) => {
            const on = x.id === scenario;
            return (
              <button key={x.id} type="button" aria-pressed={on} onClick={() => choose(x.id)}
                className={`relative overflow-hidden rounded-xl border p-3.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-200 ${on ? "border-zinc-200/60 bg-white/[0.07]" : "border-white/8 bg-white/[0.025] hover:bg-white/[0.05]"}`}>
                {on && <span aria-hidden="true" className="absolute inset-x-0 top-0 h-0.5 bg-zinc-100" />}
                <span className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-zinc-100"><span aria-hidden="true" className={`mr-1.5 tabular-nums ${on ? "text-zinc-100" : "text-zinc-500"}`}>{i + 1}</span>{x.title}</span>
                  {done.includes(x.id) ? <span className="rounded-full bg-white/8 px-2 py-0.5 text-[11px] text-zinc-300">✓ Done</span> : on && <span className="rounded-full bg-white/8 px-2 py-0.5 text-[11px] text-zinc-300">Playing</span>}
                </span>
                <span className="mt-1 block text-xs leading-5 text-zinc-400">{x.tagline}</span>
                <span className="mt-1.5 block text-[11px] tabular-nums text-zinc-500">{x.total} steps · about {x.total > 6 ? 3 : 2} min</span>
              </button>
            );
          })}
        </div>
      </fieldset>
      <Body key={scenario} scenario={scenario} initial={initial} onFinished={finished} allowDownload={allowDownload} next={next} storageKey={`${storageKey}:${scenario}`}
        onNextScenario={nextUp ? () => choose(nextUp.id) : undefined} nextScenarioTitle={nextUp?.title} />
    </div>
  );
}

interface BodyProps {
  scenario: ScenarioId;
  initial: SandboxState;
  onFinished: (headHash: string, scenario: ScenarioId) => void;
  allowDownload: boolean;
  next?: ReactNode;
  storageKey: string;
  onNextScenario?: () => void;
  nextScenarioTitle?: string;
}

function Body({ scenario, initial, onFinished, allowDownload, next, storageKey, onNextScenario, nextScenarioTitle }: BodyProps) {
  const [s, dispatch] = useReducer(sandboxReducer, initial);
  const meta = scenarioById(scenario);
  const step = useMemo(() => tourStep(s, scenario), [s, scenario]);
  const isDone = step.id === "done";
  const [receipt, setReceipt] = useState<SampleReceipt | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const reported = useRef<string | null>(null);

  useEffect(() => { write(storageKey, JSON.stringify(s)); }, [s, storageKey]);

  const active = hasActiveRuns(s);
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => dispatch({ type: "tick", at: Date.now() }), TICK_MS);
    return () => window.clearInterval(t);
  }, [active]);

  const started = s.audit.length > 0;
  useEffect(() => {
    if (!started || isDone) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [started, isDone]);

  useEffect(() => {
    let live = true;
    if (!isDone) { setReceipt(null); return; }
    buildSampleReceipt(s, webCryptoSha256, scenario).then((r) => {
      if (!live || !r) return;
      setReceipt(r);
      if (reported.current !== r.headHash) { reported.current = r.headHash; onFinished(r.headHash, scenario); }
    }).catch(() => undefined);
    return () => { live = false; };
  }, [s, isDone, scenario, onFinished]);

  const press = useCallback(() => { for (const a of tourActions(s, Date.now(), scenario)) dispatch(a); }, [s, scenario]);
  const restart = () => { dispatch({ type: "reset" }); reported.current = null; };
  // The payoff sits below the pipeline; take the person there instead of leaving them on a card that only says Start again.
  const showReceipt = () => {
    const el = document.getElementById("sample-receipt");
    if (!el) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "start" });
    el.focus({ preventScroll: true });
  };

  // N moves the guide on, unless the person is typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "n" || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!step.action) return;
      e.preventDefault();
      press();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, step.action]);

  const svc = s.services.find((x) => x.id === TOUR_SERVICE)!;
  const elapsed = formatElapsed(elapsedSeconds(s, now, isDone));
  const progressed = isDone ? step.total : step.number - 1;

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
      <div className="min-w-0 space-y-5">
        <section aria-labelledby="sample-step-title" className={card}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs tabular-nums text-zinc-400">{meta.title} · Step {step.number} of {step.total}</p>
            <span className="flex items-center gap-2">
              {started && <span className="font-mono text-[11px] tabular-nums text-zinc-400" aria-label={`Elapsed ${elapsed}`}>{elapsed}</span>}
              <span className="rounded-full border border-white/12 px-2 py-0.5 text-[11px] text-zinc-300">Sample data</span>
            </span>
          </div>
          <div aria-hidden="true" className="mt-3 flex gap-1">
            {Array.from({ length: step.total }, (_, i) => <span key={i} className={`h-1 flex-1 rounded-full transition-colors ${i < progressed ? "bg-zinc-200" : i === progressed && !isDone ? "bg-zinc-200/40" : "bg-white/8"}`} />)}
          </div>
          <h2 id="sample-step-title" className="mt-4 text-lg font-medium tracking-tight text-zinc-100">{step.title}</h2>
          <p className="mt-1 max-w-xl text-[13px] leading-5 text-zinc-400">{step.detail}</p>
          {s.lastRefusal && <p role="status" className="mt-3 flex gap-2.5 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-[13px] leading-5 text-zinc-200"><span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" /><span><span className="font-medium text-zinc-100">Refused.</span> {REFUSAL_TEXT[s.lastRefusal]}</span></p>}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {step.action && (
              <button type="button" className={primary} onClick={press}>
                {step.action}
                <kbd aria-hidden="true" className="rounded border border-zinc-950/15 px-1 font-sans text-[10px] text-zinc-600">N</kbd>
              </button>
            )}
            {step.running && <p role="status" className="inline-flex min-h-9 items-center gap-2 text-[13px] text-zinc-300"><StepGlyph state="running" />Running…</p>}
            {isDone && receipt && <button type="button" className={primary} onClick={showReceipt}>See the receipt</button>}
            {(started || step.id === "off_path") && <button type="button" className={secondary} onClick={restart}>Start again</button>}
            {step.actor && step.actor !== s.actingAs && <span className="text-xs text-zinc-500">Switches you to {ACTORS[step.actor].name}</span>}
          </div>
        </section>

        <Pipeline s={s} serviceName={svc.name} />

        {receipt && <Receipt receipt={receipt} allowDownload={allowDownload} next={next} onNextScenario={onNextScenario} nextScenarioTitle={nextScenarioTitle} />}
      </div>

      <AuditTrail audit={s.audit} />
    </div>
  );
}

const RUN_STATUS: Record<SandboxRun["status"], string> = { waiting_approval: "Waiting for approval", running: "Running", succeeded: "Succeeded", rolled_back: "Rolled back", rejected: "Rejected" };
const RUN_TONE: Record<SandboxRun["status"], string> = { waiting_approval: "text-zinc-100 bg-white/10 ring-1 ring-inset ring-white/15", running: "text-zinc-200 bg-white/8", succeeded: "text-zinc-100 bg-white/8", rolled_back: "text-zinc-100 bg-white/8", rejected: "text-zinc-400 bg-white/5" };
const RUN_GLYPH: Record<SandboxRun["status"], string | null> = { waiting_approval: null, running: "running", succeeded: "passed", rolled_back: "failed", rejected: null };

/** Staging → production lanes for the sample service, with who you are acting as. */
function Pipeline({ s, serviceName }: { s: SandboxState; serviceName: string }) {
  const svc = s.services.find((x) => x.id === TOUR_SERVICE)!;
  const latest = (env: "staging" | "production") => s.runs.find((r) => r.serviceId === TOUR_SERVICE && r.env === env);
  return (
    <section aria-labelledby="sample-pipeline-title" className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="sample-pipeline-title" className="text-sm font-medium text-zinc-100">{serviceName}</h3>
        <div className="flex items-center gap-2" aria-label={`Acting as ${ACTORS[s.actingAs].name}, ${ACTORS[s.actingAs].role}`}>
          {(Object.keys(ACTORS) as ActorId[]).map((id) => (
            <span key={id} title={`${ACTORS[id].name} · ${ACTORS[id].role}`} aria-hidden="true"
              className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-medium transition ${id === s.actingAs ? "bg-zinc-100 text-zinc-950 ring-2 ring-zinc-100/30 ring-offset-2 ring-offset-zinc-950" : "bg-white/8 text-zinc-500"}`}>{initials(id)}</span>
          ))}
          <span className="text-xs text-zinc-400">Acting as <span className="text-zinc-200">{ACTORS[s.actingAs].name}</span></span>
        </div>
      </div>
      <ol aria-label="Environments" className="mt-4 grid items-stretch gap-3 sm:grid-cols-[1fr_auto_1fr]">
        {(["staging", "production"] as const).map((env, i) => {
          const run = latest(env);
          const frozen = env === "production" && s.productionFrozen;
          return [
            i === 1 && <li key="arrow" aria-hidden="true" className="hidden items-center text-zinc-600 sm:flex">→</li>,
            <li key={env} className={`min-w-0 rounded-xl border p-4 ${frozen ? "border-white/20 bg-white/[0.05]" : "border-white/6 bg-white/[0.03]"}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs capitalize text-zinc-400">{env}</span>
                {frozen && <span className="rounded-full border border-white/15 px-2 py-0.5 text-[11px] text-zinc-200">Frozen</span>}
              </div>
              <p className="mt-1 font-mono text-base tabular-nums text-zinc-100">{svc.deployed[env].version}<span className="sr-only"> running</span></p>
              {run ? (
                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-zinc-300">{run.kind === "rollback" ? `Rollback to ${run.version}` : `Release ${run.version}`}</span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${RUN_TONE[run.status]}`}>{RUN_GLYPH[run.status] && <StepGlyph state={RUN_GLYPH[run.status]!} />}{RUN_STATUS[run.status]}</span>
                  </div>
                  <ul aria-label={`${env} steps`} className="flex flex-wrap gap-x-3 gap-y-1">
                    {STEPS.map((n) => <li key={n} className="flex items-center gap-1.5 text-[11px] text-zinc-400"><StepGlyph state={run.steps[n]} />{STEP_LABEL[n]}<span className="sr-only">: {run.steps[n]}</span></li>)}
                  </ul>
                  {run.note && <p className="text-[11px] leading-4 text-zinc-500">{run.note}</p>}
                </div>
              ) : <p className="mt-3 text-xs text-zinc-500">No release in progress.</p>}
            </li>,
          ];
        })}
      </ol>
    </section>
  );
}

const TRAIL_TONE: Partial<Record<AuditEntry["kind"], string>> = { refused: "text-zinc-100", auto_rollback: "text-zinc-100", deploy_succeeded: "text-zinc-100", approved: "text-zinc-100" };

function AuditTrail({ audit }: { audit: readonly AuditEntry[] }) {
  return (
    <aside aria-labelledby="sample-activity-title" className={`${card} lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto`}>
      <div className="flex items-center justify-between gap-2">
        <h3 id="sample-activity-title" className="text-sm font-medium text-zinc-100">Audit trail</h3>
        {audit.length > 0 && <span className="text-[11px] tabular-nums text-zinc-500">{audit.length} events</span>}
      </div>
      {audit.length === 0 ? <p className="mt-2 text-xs leading-5 text-zinc-400">Every request, refusal, approval and result is recorded here as it happens, in order, and chained into the receipt.</p> : (
        <ol className="mt-3 space-y-3" aria-live="polite">
          {audit.slice(0, 20).map((a) => (
            <li key={a.seq} className="grid grid-cols-[2rem_1fr] gap-1 text-xs leading-5">
              <span className="font-mono text-[11px] tabular-nums text-zinc-600">#{a.seq}</span>
              <span>
                <span className="block tabular-nums text-zinc-500">{time(a.at)} · {ACTORS[a.actor].name}</span>
                <span className={`block ${TRAIL_TONE[a.kind] ?? "text-zinc-300"}`}>{a.text}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}

function checkText(c: ReceiptCheck, tampered: boolean): string {
  if (c.ok) return `Verified: all ${c.events} events chain to the head hash.`;
  const where = c.seq !== null ? ` at event #${c.seq}` : "";
  return `${tampered ? "Caught: " : ""}the chain does not verify${where}${c.reason === "edited" ? ": its contents no longer match its hash" : ""}.`;
}

function Receipt({ receipt, allowDownload, next, onNextScenario, nextScenarioTitle }: { receipt: SampleReceipt; allowDownload: boolean; next?: ReactNode; onNextScenario?: () => void; nextScenarioTitle?: string }) {
  const [shown, setShown] = useState<SampleReceipt>(receipt);
  const [tamper, setTamper] = useState<string | null>(null);
  const [check, setCheck] = useState<ReceiptCheck | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setShown(receipt); setTamper(null); setCheck(null); }, [receipt]);
  const evidence = useMemo(() => sampleEvidence(receipt), [receipt]);
  const text = JSON.stringify(shown, null, 2);
  const rolledBack = receipt.outcome === "rolled_back";
  const verify = () => { checkSampleReceipt(shown, webCryptoSha256).then(setCheck, () => setCheck({ ok: false, reason: "head_mismatch", seq: null })); };

  return (
    <section id="sample-receipt" aria-labelledby="sample-receipt-title" tabIndex={-1} className={`${card} scroll-mt-24 focus:outline-none`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="sample-receipt-title" className="text-sm font-medium text-zinc-100">Receipt</h3>
        <span className="inline-flex items-center gap-1.5 text-xs text-zinc-200"><StepGlyph state={rolledBack ? "failed" : "passed"} />{rolledBack ? `Rolled back: production runs ${receipt.runningVersion}` : `Deployed: production runs ${receipt.runningVersion}`}</span>
      </div>
      <p className="mt-1 text-xs leading-5 text-zinc-400">{receipt.notice}</p>
      <dl className="mt-3 grid gap-2 text-[13px] sm:grid-cols-2">
        <div><dt className="text-xs text-zinc-400">Release</dt><dd className="text-zinc-100">{receipt.service} {receipt.release} to production</dd></div>
        <div><dt className="text-xs text-zinc-400">Requested by / approved by</dt><dd className="text-zinc-100">{receipt.requestedBy} / {receipt.approvedBy ?? "nobody"}</dd></div>
        <div className="sm:col-span-2"><dt className="text-xs text-zinc-400">Chain head (SHA-256 over {receipt.events.length} events)</dt><dd className="break-all font-mono text-[11px] text-zinc-300">{receipt.headHash}</dd></div>
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={secondary} onClick={verify}>Verify the chain</button>
        {tamper === null
          ? <button type="button" className={secondary} onClick={() => { const t = tamperedReceipt(receipt); setShown(t.receipt); setTamper(t.change); setCheck(null); }}>Tamper with the record</button>
          : <button type="button" className={secondary} onClick={() => { setShown(receipt); setTamper(null); setCheck(null); }}>Restore the original</button>}
        <button type="button" className={secondary} onClick={() => { navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? "Copied" : "Copy receipt"}</button>
        {allowDownload && <a className={secondary} download={`v19-sample-receipt-${receipt.scenario}-${TOUR_VERSION}.json`} href={`data:application/json;charset=utf-8,${encodeURIComponent(text)}`}>Download receipt</a>}
      </div>
      {tamper && <p className="mt-3 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-[13px] leading-5 text-zinc-200">Tampered copy: {tamper} The stored hashes were left as they were. Press Verify the chain.</p>}
      {check && <p role="status" className={`mt-3 text-[13px] flex items-center gap-1.5 text-zinc-200`}><StepGlyph state={check.ok ? "passed" : "failed"} />{checkText(check, tamper !== null)}</p>}

      <h4 className="mt-6 text-xs font-medium text-zinc-300">What an auditor can check</h4>
      <ul aria-label="Evidence in this receipt" className="mt-2 divide-y divide-white/6 overflow-hidden rounded-xl border border-white/8">
        {evidence.map((row) => (
          <li key={row.id} className="grid gap-1 p-3 sm:grid-cols-[13rem_1fr] sm:gap-3">
            <span className="flex items-center gap-2 text-[13px] text-zinc-100">
              <span aria-hidden="true" className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] ${row.shown ? "bg-white/12 text-zinc-100" : "bg-white/8 text-zinc-500"}`}>{row.shown ? "✓" : "–"}</span>
              {row.control}<span className="sr-only">{row.shown ? " (shown in this receipt)" : " (not in this run)"}</span>
            </span>
            <span className={`text-xs leading-5 ${row.shown ? "text-zinc-300" : "text-zinc-500"}`}>{row.evidence}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] leading-4 text-zinc-500">{EVIDENCE_NOTE}</p>

      {onNextScenario && nextScenarioTitle && <button type="button" className={`${primary} mt-4`} onClick={onNextScenario}>Next scenario: {nextScenarioTitle}</button>}
      {next && <div className="mt-5 border-t border-white/10 pt-4">{next}</div>}
    </section>
  );
}
