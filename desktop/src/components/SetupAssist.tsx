/**
 * "Let the Agent set this up" in the desktop app: the same quiet entry point and flow as the cockpit
 * (components/cockpit/SetupAssist.tsx). The person says what they want, the Agent proposes values
 * (one metered AI use, price shown first), "Fill the form" puts them in, and the form's own button
 * still saves. Secrets are never filled. Rules and prompt: lib/setupAssist/.
 */
import { useEffect, useId, useState } from "react";
import { pairedDesktopGet, pairedDesktopPost } from "../lib/desktopPairedApi";
import { openCockpitPage } from "../lib/cockpitLinks";
import { setupPriceLabel, type SetupOptions, type SetupPrice, type SetupProposal, type SetupValues } from "../../../lib/setupAssist/setupAssist";
import type { SetupTaskId } from "../../../lib/setupAssist/setupAssistTasks";

type Info = { example: string } & ({ available: true; price: SetupPrice } | { available: false; reason: "ai_off" | "no_credits" | "unavailable" });
type Line = { field: string; label: string; shown: string; items?: string[] };
type Proposed = { proposalId: string; proposal: SetupProposal; lines: Line[] };
type State =
  | { kind: "closed" }
  | { kind: "asking"; text: string; busy: boolean; error?: string }
  | ({ kind: "review"; text: string } & Proposed)
  | { kind: "filled"; count: number; steps: string[] };

const ROUTE = "/api/desktop/setup-assist" as const;
const btn = "rounded-md border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.08]";
const primary = "rounded-md bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50";

function errorText(code: string): string {
  if (code.includes("workspace_ai_disabled")) return "AI is off for this workspace. Fill the form yourself, or ask an admin to turn AI on.";
  if (code.includes("credit_pool_exhausted")) return "Your AI credits ran out. Add credits in the cockpit, or fill the form yourself.";
  if (code.includes("credit_budget_exceeded")) return "This month's AI limit is reached. Fill the form yourself, or raise the limit in the cockpit.";
  if (code.includes("rate_limited")) return "Too many requests in a minute. Wait a moment and ask again.";
  return "The Agent couldn't fill this right now. Fill the form yourself or try again.";
}

export function SetupAssist({ task, options, onApply, className = "" }: { task: SetupTaskId; options?: SetupOptions; onApply: (values: SetupValues) => void; className?: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [state, setState] = useState<State>({ kind: "closed" });
  const inputId = useId();

  useEffect(() => {
    let live = true;
    void pairedDesktopGet<Info>(`/api/desktop/setup-assist?task=${task}`).then((r) => { if (live && r.ok) setInfo(r.data); });
    return () => { live = false; };
  }, [task]);

  if (!info || (!info.available && info.reason !== "no_credits")) return null;

  if (!info.available) {
    return (
      <p className={`flex flex-wrap items-center gap-1.5 text-xs text-zinc-400 ${className}`}>
        Let the Agent set this up · needs AI credits
        <button type="button" className="text-zinc-200 underline underline-offset-2" onClick={() => void openCockpitPage("/control/usage-billing")}>Add credits</button>
      </p>
    );
  }
  const price = setupPriceLabel(info.price);

  async function propose(text: string) {
    setState({ kind: "asking", text, busy: true });
    const r = await pairedDesktopPost<Proposed>(ROUTE, { task, action: "propose", request: text, options: options ?? {} });
    if (!r.ok) { setState({ kind: "asking", text, busy: false, error: errorText(r.error) }); return; }
    setState({ kind: "review", text, ...r.data });
  }

  if (state.kind === "closed") {
    return (
      <p className={`flex flex-wrap items-center gap-1.5 text-xs text-zinc-400 ${className}`}>
        <button type="button" data-help-id="setup-assist.open" className="inline-flex items-center gap-1.5 text-[13px] text-zinc-200 hover:text-white hover:underline underline-offset-2" onClick={() => setState({ kind: "asking", text: "", busy: false })}>
          <span aria-hidden="true" className="h-3.5 w-3.5 rounded border border-white/25 bg-gradient-to-br from-white/15 to-white/0" />Let the Agent set this up
        </button>
        <span className="text-zinc-500">· {price} per use</span>
      </p>
    );
  }

  const panel = `rounded-lg border border-white/10 bg-white/[0.025] p-3 ${className}`;

  if (state.kind === "filled") {
    return (
      <div className={panel} role="status">
        <p className="text-xs text-zinc-200">The Agent filled {state.count} field{state.count === 1 ? "" : "s"}. Check them, then save the form as usual.</p>
        {state.steps.length > 0 && <Steps steps={state.steps} />}
        <button type="button" className="mt-2 text-xs text-zinc-300 underline underline-offset-2" onClick={() => setState({ kind: "asking", text: "", busy: false })}>Ask again</button>
      </div>
    );
  }

  if (state.kind === "review") {
    const s = state;
    return (
      <div className={panel} aria-label="The Agent's proposal">
        <p className="text-xs text-zinc-200">{s.proposal.question ?? s.proposal.summary}</p>
        {s.lines.length > 0 && <dl className="mt-2 grid gap-1 text-xs">{s.lines.map((l) => <div key={l.field} className="grid grid-cols-[minmax(7rem,10rem)_1fr] gap-3"><dt className="text-zinc-400">{l.label}</dt><dd className="break-words font-mono text-zinc-100">{l.items ? <ol className="list-decimal space-y-0.5 pl-4">{l.items.map((item, i) => <li key={i}>{item}</li>)}</ol> : l.shown}</dd></div>)}</dl>}
        {s.proposal.skipped.length > 0 && <p className="mt-2 text-xs text-zinc-400">Left for you: {s.proposal.skipped.join(", ")}.</p>}
        {s.proposal.steps.length > 0 && <Steps steps={s.proposal.steps} />}
        <div className="mt-3 flex flex-wrap gap-2">
          {s.lines.length > 0 && <button type="button" className={primary} onClick={() => { onApply(s.proposal.values); void pairedDesktopPost(ROUTE, { task, action: "used", proposalId: s.proposalId }); setState({ kind: "filled", count: s.lines.length, steps: s.proposal.steps }); }}>Fill the form</button>}
          <button type="button" className={btn} onClick={() => { void pairedDesktopPost(ROUTE, { task, action: "discarded", proposalId: s.proposalId }); setState({ kind: "asking", text: s.text, busy: false }); }}>{s.lines.length ? "Change the request" : "Answer"}</button>
          <button type="button" className={btn} onClick={() => setState({ kind: "closed" })}>Close</button>
        </div>
      </div>
    );
  }

  const submit = () => { if (state.text.trim() && !state.busy) void propose(state.text.trim()); };
  return (
    // A div, not a form: this sits inside the host form, and forms can't nest.
    <div className={panel} role="group" aria-label="Let the Agent set this up">
      <label htmlFor={inputId} className="block text-xs text-zinc-200">What should the Agent set up?</label>
      <textarea id={inputId} rows={2} maxLength={1000} autoFocus value={state.text} placeholder={info.example}
        onChange={(e) => setState({ kind: "asking", text: e.target.value, busy: false })}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } if (e.key === "Escape") setState({ kind: "closed" }); }}
        className="mt-1 block w-full resize-y rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-zinc-100" />
      <p className="mt-1 text-xs text-zinc-500">The Agent proposes the values; you check them and save the form yourself. Keys and passwords stay with you.</p>
      {state.error && <p role="alert" className="mt-2 text-xs text-zinc-200">{state.error}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className={primary} disabled={!state.text.trim() || state.busy} onClick={submit}>{state.busy ? "Working…" : "Propose values"}</button>
        <button type="button" className={btn} onClick={() => setState({ kind: "closed" })}>Cancel</button>
        <span className="text-xs text-zinc-500">{price}</span>
      </div>
    </div>
  );
}

function Steps({ steps }: { steps: string[] }) {
  return (
    <div className="mt-2">
      <p className="text-xs text-zinc-400">You do this part:</p>
      <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs text-zinc-200">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
    </div>
  );
}
