import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MousePointer2, Square, X } from "lucide-react";
import type { AppControlPlan, AppControlStep, AppControlView, AppRunReport } from "../../../lib/axiom/agentRuntime/appControl";
import { APP_CONTROL_EXCLUDE_ATTR, describeAppStep, runAppPlan } from "../lib/appControlRunner";
import { runAgentPreviewStep } from "../lib/previewWindow";

export type AppRunRequest = { id: string; mode: "ask" | "auto"; plan: AppControlPlan; message: string };

/**
 * Shows that V19 is operating the app: a confirm card in "ask" mode, then a visible cursor,
 * the current step and a Stop button (Esc also stops). Rendered outside the Agent chat so the
 * person sees it on whichever screen the Agent opens.
 */
export function AppControlOverlay({ run, labels, openView, onFinished }: {
  run: AppRunRequest;
  labels?: ReadonlyMap<string, string>;
  openView: (view: AppControlView) => void;
  onFinished: (report: AppRunReport) => void;
}) {
  const [phase, setPhase] = useState<"confirm" | "running">(run.mode === "ask" ? "confirm" : "running");
  const [current, setCurrent] = useState<{ index: number; step: AppControlStep } | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const stopped = useRef(false);
  const finished = useRef(false);
  const openViewRef = useRef(openView);
  openViewRef.current = openView;
  const finishRef = useRef(onFinished);
  finishRef.current = onFinished;

  const finish = (report: AppRunReport) => {
    if (finished.current) return;
    finished.current = true;
    finishRef.current(report);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (phase === "confirm") finish({ outcome: "declined", done: 0, total: run.plan.steps.length });
      else stopped.current = true;
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [phase, run.plan.steps.length]);

  const runToken = useRef(0);
  useEffect(() => {
    if (phase !== "running") return;
    const token = ++runToken.current;
    let cancelled = false;
    void runAppPlan(run.plan, {
      openView: view => openViewRef.current(view),
      shouldStop: () => stopped.current || cancelled,
      preview: (step, shouldStop) => runAgentPreviewStep(step, run.id, shouldStop),
      onStep: (index, step, rect) => {
        setCurrent({ index, step });
        if (rect) setCursor({ x: rect.left + Math.min(rect.width / 2, 40), y: rect.top + rect.height / 2 });
      },
    }).then(report => { if (!cancelled) finish(report); });
    return () => {
      cancelled = true;
      // Unmounting mid-run (sign-out, workspace switch) counts as a stop. Deferred so React's
      // development double-mount, which starts a fresh run at once, is not mistaken for one.
      setTimeout(() => {
        if (runToken.current === token && !finished.current) finish({ outcome: "stopped", done: 0, total: run.plan.steps.length, detail: "The app closed the run" });
      }, 0);
    };
  }, [phase, run]);

  const total = run.plan.steps.length;
  const body = phase === "confirm" ? (
    <div role="dialog" aria-modal="false" aria-labelledby="app-control-confirm-title" className="app-control-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="app-control-eyebrow">V19 wants to use the app</p>
          <h2 id="app-control-confirm-title" className="text-sm font-medium text-zinc-100">{run.plan.summary}</h2>
        </div>
        <button type="button" aria-label="Close without running" className="app-control-icon" onClick={() => finish({ outcome: "declined", done: 0, total })}><X size={14} aria-hidden /></button>
      </div>
      <ol className="mt-3 space-y-1 text-xs text-zinc-300">
        {run.plan.steps.map((step, index) => <li key={index} className="flex gap-2"><span className="text-zinc-500">{index + 1}.</span><span>{describeAppStep(step, labels)}</span></li>)}
      </ol>
      <p className="mt-3 text-[12px] leading-4 text-zinc-500">You can stop at any time with Stop or Esc. Approvals, sign-in, keys and billing stay with you, and anything it starts for staging or production still goes through your normal approvals.</p>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={() => finish({ outcome: "declined", done: 0, total })}>Not now</button>
        <button type="button" className="btn-primary" autoFocus onClick={() => setPhase("running")}>Let V19 do it</button>
      </div>
    </div>
  ) : (
    <>
      {cursor && <div aria-hidden className="app-control-cursor" style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }}><MousePointer2 size={20} /></div>}
      <div role="status" aria-live="polite" className="app-control-bar">
        <span className="app-control-pulse" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium text-zinc-100">V19 is using the app · {run.plan.summary}</p>
          <p className="truncate text-[12px] text-zinc-400">{current ? `Step ${current.index + 1} of ${total}: ${describeAppStep(current.step, labels)}` : `Starting ${total} step${total === 1 ? "" : "s"}`}</p>
        </div>
        <button type="button" className="app-control-stop" onClick={() => { stopped.current = true; }}><Square size={11} aria-hidden fill="currentColor" /> Stop <kbd>Esc</kbd></button>
      </div>
    </>
  );
  return createPortal(<div className="app-control-layer" {...{ [APP_CONTROL_EXCLUDE_ATTR]: "" }}>{body}</div>, document.body);
}

/** Shown on another screen when V19 finishes operating the app, so its answer is not missed. */
export function AppControlDoneCard({ text, onOpenAgent, onDismiss }: { text: string; onOpenAgent: () => void; onDismiss: () => void }) {
  return createPortal(
    <div className="app-control-layer" {...{ [APP_CONTROL_EXCLUDE_ATTR]: "" }}>
      <div role="status" aria-live="polite" className="app-control-card">
        <div className="flex items-start justify-between gap-3">
          <p className="app-control-eyebrow">V19 finished using the app</p>
          <button type="button" aria-label="Dismiss" className="app-control-icon" onClick={onDismiss}><X size={14} aria-hidden /></button>
        </div>
        <p className="line-clamp-4 text-xs leading-5 text-zinc-200">{text}</p>
        <div className="mt-3 flex justify-end"><button type="button" className="btn-secondary" onClick={onOpenAgent}>Back to Agent</button></div>
      </div>
    </div>,
    document.body,
  );
}
