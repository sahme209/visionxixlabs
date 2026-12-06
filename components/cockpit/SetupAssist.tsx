"use client";
/**
 * "Let the Agent set this up": one quiet entry point at the top of a setup form. The person says
 * what they want, the Agent proposes values (one metered AI use, price shown before asking), the
 * person checks them, and "Fill the form" puts them in. The form's own save button still saves,
 * so nothing changes until they press it. Secrets are never filled: the Agent says where to get them.
 *
 * Same flow in the desktop app (desktop/src/components/SetupAssist.tsx). Rules: lib/setupAssist/.
 */
import { AgentFigure } from "../../desktop/src/components/AgentFigure";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { setupPriceLabel as priceText, type SetupOptions, type SetupPrice, type SetupProposal, type SetupValues } from "@/lib/setupAssist/setupAssist";
import type { SetupTaskId } from "@/lib/setupAssist/setupAssistTasks";

type Info = { example: string } & ({ available: true; price: SetupPrice } | { available: false; reason: "ai_off" | "no_credits" | "unavailable" });
type Line = { field: string; label: string; shown: string; items?: string[] };
type State =
  | { kind: "closed" }
  | { kind: "asking"; text: string; busy: boolean; error?: string }
  | { kind: "review"; text: string; proposalId: string; proposal: SetupProposal; lines: Line[] }
  | { kind: "filled"; count: number; steps: string[] };

const ENDPOINT = "/api/control/setup-assist";

const ERRORS: Record<string, string> = {
  workspace_ai_disabled: "AI is off for this workspace. Turn it on under AI & agents, or fill the form yourself.",
  workspace_ai_credit_pool_exhausted: "Your AI credits ran out. Add credits, or fill the form yourself.",
  workspace_ai_credit_budget_exceeded: "This month's AI limit is reached. Raise it under Usage & billing, or fill the form yourself.",
  workspace_ai_invoice_overdue: "An AI credit invoice is overdue. Pay it under Usage & billing, or fill the form yourself.",
  rate_limited: "Too many requests in a minute. Wait a moment and ask again.",
  setup_request_too_long: "Keep the request under 1,000 characters.",
};
const errorText = (code?: string) => ERRORS[code ?? ""] ?? "The Agent couldn't fill this right now. Fill the form yourself or try again.";

/**
 * @param options choices the form already loaded, for fields whose values come from the workspace
 * @param onApply receives only validated values; map them onto the form's own state
 */
export function SetupAssist({ task, options, onApply, className = "" }: { task: SetupTaskId; options?: SetupOptions; onApply: (values: SetupValues) => void; className?: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [state, setState] = useState<State>({ kind: "closed" });
  const inputId = useId();

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => fetch(`${ENDPOINT}?task=${task}`, { cache: "no-store", signal: controller.signal }))
      .then((r) => r.json()).then((b: { ok?: boolean; data?: Info }) => { if (b?.ok && b.data) setInfo(b.data); })
      .catch(() => { /* the form works without it */ });
    return () => controller.abort();
  }, [task]);

  if (!info || (!info.available && info.reason === "unavailable")) return null;

  const post = async (payload: Record<string, unknown>) => {
    const r = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task, ...payload }) }).catch(() => null);
    return (r ? await r.json().catch(() => null) : null) as { ok?: boolean; error?: string; data?: { proposalId: string; proposal: SetupProposal; lines: Line[] } } | null;
  };

  async function propose(text: string) {
    setState({ kind: "asking", text, busy: true });
    const b = await post({ action: "propose", request: text, options: options ?? {} });
    if (!b?.ok || !b.data) { setState({ kind: "asking", text, busy: false, error: errorText(b?.error) }); return; }
    setState({ kind: "review", text, ...b.data });
  }

  function use(s: Extract<State, { kind: "review" }>) {
    onApply(s.proposal.values);
    void post({ action: "used", proposalId: s.proposalId });
    setState({ kind: "filled", count: s.lines.length, steps: s.proposal.steps });
  }

  function discard(s: Extract<State, { kind: "review" }>) {
    void post({ action: "discarded", proposalId: s.proposalId });
    setState({ kind: "asking", text: s.text, busy: false });
  }

  if (!info.available) {
    if (info.reason === "ai_off") return null; // AI is a workspace choice; the form is the whole path without it.
    return (
      <p className={`setup-assist-line ${className}`}>
        <span>Let the Agent set this up</span>
        <span className="text-zinc-500">· needs AI credits</span>
        <Link href="/control/usage-billing" className="cockpit-link">Add credits</Link>
      </p>
    );
  }

  if (state.kind === "closed") {
    return (
      <p className={`setup-assist-line ${className}`}>
        <button type="button" className="setup-assist-trigger" onClick={() => setState({ kind: "asking", text: "", busy: false })}>
          <AgentFigure state="idle" size={16} />Let the Agent set this up
        </button>
        <span className="text-zinc-500">· {priceText(info.price)} per use</span>
      </p>
    );
  }

  if (state.kind === "filled") {
    return (
      <div className={`setup-assist-panel ${className}`} role="status">
        <p className="text-[13px] text-zinc-200">The Agent filled {state.count} field{state.count === 1 ? "" : "s"}. Check them, then save the form as usual.</p>
        {state.steps.length > 0 && <Steps steps={state.steps} />}
        <button type="button" className="setup-assist-trigger mt-2" onClick={() => setState({ kind: "asking", text: "", busy: false })}>Ask again</button>
      </div>
    );
  }

  if (state.kind === "review") {
    const { proposal, lines } = state;
    return (
      <div className={`setup-assist-panel ${className}`} aria-label="The Agent's proposal">
        {proposal.question ? <p className="text-[13px] text-zinc-200">{proposal.question}</p> : <p className="text-[13px] text-zinc-200">{proposal.summary}</p>}
        {lines.length > 0 && (
          <dl className="setup-assist-values">
            {lines.map((l) => <div key={l.field}><dt>{l.label}</dt><dd>{l.items ? <ul className="setup-assist-items">{l.items.map((item, i) => <li key={i}>{item}</li>)}</ul> : l.shown}</dd></div>)}
          </dl>
        )}
        {proposal.skipped.length > 0 && <p className="mt-2 text-xs text-zinc-400">Left for you: {proposal.skipped.join(", ")}.</p>}
        {proposal.steps.length > 0 && <Steps steps={proposal.steps} />}
        <div className="mt-3 flex flex-wrap gap-2">
          {lines.length > 0 && <button type="button" className="cockpit-btn cockpit-btn-primary" onClick={() => use(state)}>Fill the form</button>}
          <button type="button" className="cockpit-btn" onClick={() => discard(state)}>{lines.length ? "Change the request" : "Answer"}</button>
          <button type="button" className="cockpit-btn" onClick={() => setState({ kind: "closed" })}>Close</button>
        </div>
      </div>
    );
  }

  const submit = () => { if (state.text.trim() && !state.busy) void propose(state.text.trim()); };
  return (
    // A div, not a form: this sits inside the host form, and forms can't nest.
    <div className={`setup-assist-panel ${className}`} role="group" aria-label="Let the Agent set this up">
      <label htmlFor={inputId} className="block text-[13px] text-zinc-200">What should the Agent set up?</label>
      <textarea id={inputId} rows={2} maxLength={1000} autoFocus value={state.text} placeholder={info.example}
        onChange={(e) => setState({ kind: "asking", text: e.target.value, busy: false })}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } if (e.key === "Escape") setState({ kind: "closed" }); }}
        className="setup-assist-input" />
      <p className="mt-1 text-xs text-zinc-400">The Agent proposes the values; you check them and save the form yourself. Keys and passwords stay with you.</p>
      {state.error && <p role="alert" className="mt-2 text-xs text-zinc-200">{state.error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={submit} disabled={!state.text.trim() || state.busy} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">{state.busy ? "Working…" : "Propose values"}</button>
        <button type="button" className="cockpit-btn" onClick={() => setState({ kind: "closed" })}>Cancel</button>
        <span className="text-xs text-zinc-500">{priceText(info.price)}</span>
      </div>
    </div>
  );
}

function Steps({ steps }: { steps: string[] }) {
  return (
    <div className="mt-3">
      <p className="text-xs text-zinc-400">You do this part:</p>
      <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs text-zinc-200">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
    </div>
  );
}
