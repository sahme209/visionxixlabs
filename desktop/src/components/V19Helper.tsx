import { useEffect, useRef, useState } from "react";
import { AgentFigure, type AgentFigureState } from "./AgentFigure";
import { CUSTOMER_NAVIGATION } from "../lib/customerNavigation";
import { askLocalV19AiHelper, localV19AiStatus, type LocalV19AiStatus } from "../lib/v19AiLocal";
import {
  HELPER_AI_NOTICE, HELPER_NAME, HELPER_SCHEMA, buildHelperPrompt, helperPageFor, helperQuestionError, helperStarters, parseHelperReply,
  type HelperPage, type HelperReply, type HelperTurn,
} from "../../../lib/v19Helper/helperKernel";
import { visibleHeadings } from "../../../lib/v19Helper/onScreen";
import "./V19Helper.css";

/** Every desktop destination the helper may offer, plus Home. */
export const DESKTOP_HELPER_PAGES: HelperPage[] = [
  { id: "home", label: "Home", hint: "start here, plan a release" },
  ...CUSTOMER_NAVIGATION.flatMap(group => group.items.map(item => ({ id: item.id, label: item.label, ...("title" in item ? { hint: item.title } : {}) }))),
];

type Entry = { role: "you"; text: string } | { role: "helper"; reply: HelperReply };

/**
 * V19 AI on every desktop screen: a small launcher at the bottom right and a side panel.
 * Runs on V19's own model on this device (the local `v19-ai` slot): $0, nothing leaves the machine.
 * It answers, opens pages and drafts requests for the V19 Agent; it never acts by itself.
 */
export function V19Helper({ currentView, onOpenPage, onAskAgent, onOpenModels }: {
  currentView: string;
  onOpenPage: (id: string) => void;
  onAskAgent: (text: string) => void;
  onOpenModels: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<LocalV19AiStatus | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const page = helperPageFor(currentView, DESKTOP_HELPER_PAGES);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void localV19AiStatus().then(s => { if (live) setStatus(s); });
    input.current?.focus();
    return () => { live = false; };
  }, [open]);

  function close() { setOpen(false); launcher.current?.focus(); }

  async function ask(asked?: string) {
    const question = (asked ?? draft).trim();
    const invalid = helperQuestionError(question);
    if (invalid) { setError(invalid); return; }
    setError(null);
    setBusy(true);
    const history: HelperTurn[] = entries.map(e => e.role === "you" ? { role: "you", text: e.text } : { role: "helper", text: e.reply.answer });
    setEntries(list => [...list, { role: "you", text: question }]);
    setDraft("");
    const prompt = buildHelperPrompt({ surface: "desktop", page, pages: DESKTOP_HELPER_PAGES, question, history, onScreen: visibleHeadings() });
    const result = await askLocalV19AiHelper(prompt, HELPER_SCHEMA, status ?? undefined);
    setBusy(false);
    if (!result.ok) {
      if (result.notReady) setStatus(await localV19AiStatus());
      setError(result.message);
      return;
    }
    const parsed = parseHelperReply(result.content, DESKTOP_HELPER_PAGES);
    if (!parsed.ok) { setError("V19 AI answered in an unexpected format. Try asking another way."); return; }
    setEntries(list => [...list, { role: "helper", reply: parsed.reply }]);
  }

  const figure: AgentFigureState = busy ? "thinking" : status && status.state !== "ready" ? "blocked" : "idle";

  return <>
    {!open && <button ref={launcher} type="button" className="v19-helper-launcher" onClick={() => setOpen(true)} aria-label={`Ask ${HELPER_NAME} about ${page.label}`}>
      <AgentFigure state="idle" size={20} /><span>Ask {HELPER_NAME}</span>
    </button>}
    {open && <aside className="v19-helper-panel" role="complementary" aria-label={`${HELPER_NAME} assistant`}
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
      <header className="v19-helper-head">
        <AgentFigure state={figure} size={32} />
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-medium text-white">{HELPER_NAME} <span className="v19-helper-badge">AI</span></h2>
          <p className="text-[12px] leading-4 text-zinc-400">{HELPER_AI_NOTICE}</p>
        </div>
        {entries.length > 0 && <button type="button" className="v19-helper-new" onClick={() => { setEntries([]); setError(null); input.current?.focus(); }} disabled={busy}>New chat</button>}
        <button type="button" className="v19-helper-close" aria-label={`Close ${HELPER_NAME}`} onClick={close}>×</button>
      </header>
      <p className="v19-helper-context">On this page: <strong>{page.label}</strong> · runs on this device, $0</p>
      <div className="v19-helper-log" aria-live="polite">
        {entries.length === 0 && status?.state === "ready" && <>
          <p className="text-[13px] text-zinc-400">Ask how something on {page.label} works, where to find a setting, or what to do next. To get something done, I draft it for the Agent, which asks for approval where your workspace requires it.</p>
          <div className="v19-helper-starters">{helperStarters(page).map(q => <button key={q} type="button" disabled={busy} onClick={() => void ask(q)}>{q}</button>)}</div>
        </>}
        {status && status.state !== "ready" && <div className="v19-helper-setup">
          <p>{status.state === "not_running" ? "V19 AI runs on this device through Ollama, which isn't running yet." : status.state === "slot_missing" ? "Ollama is running, but V19's own model isn't installed yet (about 2.7 GB, once)." : "V19 AI isn't available in this build."}</p>
          {status.state !== "unavailable" && <button type="button" className="btn-secondary mt-2" onClick={onOpenModels}>Set up V19 AI</button>}
        </div>}
        {entries.map((entry, index) => entry.role === "you"
          ? <p key={index} className="v19-helper-you">{entry.text}</p>
          : <div key={index} className="v19-helper-answer">
            <p>{entry.reply.answer}</p>
            {(entry.reply.open || entry.reply.agentTask) && <div className="mt-2 flex flex-wrap gap-2">
              {entry.reply.open && entry.reply.open.id !== page.id && <button type="button" className="btn-secondary" onClick={() => onOpenPage(entry.reply.open!.id)}>Open {entry.reply.open.label}</button>}
              {entry.reply.agentTask && <button type="button" className="btn-primary" onClick={() => onAskAgent(entry.reply.agentTask!)}>Hand to the Agent</button>}
            </div>}
            {entry.reply.agentTask && <p className="mt-1 text-[12px] text-zinc-500">The Agent gets: “{entry.reply.agentTask}”. You review it before it runs.</p>}
          </div>)}
        {busy && <p className="text-[12px] text-zinc-500">Thinking…</p>}
        {error && <p role="alert" className="text-[12px] text-red-300">{error}</p>}
      </div>
      <form className="v19-helper-compose" onSubmit={event => { event.preventDefault(); void ask(); }}>
        <label className="sr-only" htmlFor="v19-helper-input">Ask {HELPER_NAME}</label>
        <textarea id="v19-helper-input" ref={input} rows={2} value={draft} disabled={busy || status?.state !== "ready"}
          placeholder={`Ask about ${page.label}…`} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void ask(); } }} />
        <button type="submit" className="btn-primary" disabled={busy || status?.state !== "ready" || !draft.trim()}>Ask</button>
      </form>
    </aside>}
  </>;
}
