import { useEffect, useRef, useState } from "react";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { AgentFigure, type AgentFigureState } from "./AgentFigure";
import { V19_HELPER_PANEL_ID, focusV19HelperLauncher } from "./V19HelperOrb";
import { dockV19HelperPanel, undockV19HelperPanel } from "./v19HelperDock";
import { askLocalV19AiHelper, installLocalV19Ai, localV19AiStatus, type LocalV19AiStatus } from "../lib/v19AiLocal";
import { pairedDesktopPost } from "../lib/desktopPairedApi";
import { openCockpitPage } from "../lib/cockpitLinks";
import {
  HELPER_AI_NOTICE, HELPER_NAME, HELPER_SCHEMA, buildHelperPrompt, helperPageFor, helperQuestionError, helperStarters, parseHelperReply,
  type HelperReply, type HelperTurn,
} from "../../../lib/v19Helper/helperKernel";
import { DESKTOP_HELPER_PAGES } from "../../../lib/v19Helper/desktopHelperPages";
import {
  CHECK_IN, CHECK_IN_NO, CHECK_IN_YES, HELPER_THINKING, HELPER_UNREACHABLE, afterHandingToAgent, afterOpening, helperWelcome, notSortedReply, sortedReply, wantsCheckIn,
} from "../../../lib/v19Helper/helperVoice";
import { visibleHeadings } from "../../../lib/v19Helper/onScreen";
import "./V19Helper.css";

export { DESKTOP_HELPER_PAGES };

type Source = "device" | "v19_ai" | "docs";
/** followUp: something the panel itself said after acting (opened a page, handed to the Agent) or after a check-in; it gets no "Did that sort it?". */
type Entry = { role: "you"; text: string } | { role: "helper"; reply: HelperReply; source: Source; sources?: { title: string; href: string }[]; followUp?: true };
type DocsExcerpt = { title: string; href: string; text: string };
type ServerAnswer = { reply: HelperReply; source: "v19_ai" | "docs"; sources: { title: string; href: string }[] };
type Install = { state: "idle" } | { state: "downloading" } | { state: "failed"; message: string };

const OLLAMA_DOWNLOAD = "https://ollama.com/download";

/**
 * V19 AI on every desktop screen: a launcher in the top bar (V19HelperOrb, placed by TopBar) and a
 * side panel docked beside the page. Works on first open: with V19's own model on this device (the
 * local `v19-ai` slot) it answers there, $0 and nothing leaves the machine; until then it answers
 * through the V19 server (V19's own model there, else the docs; still $0) and offers one-click setup.
 * It answers, opens pages and drafts requests for the V19 Agent; it never acts by itself.
 */
export function V19Helper({ open, onClose, currentView, onOpenPage, onAskAgent, onOpenModels }: {
  open: boolean;
  onClose: () => void;
  currentView: string;
  onOpenPage: (id: string) => void;
  onAskAgent: (text: string) => void;
  onOpenModels: () => void;
}) {
  const [status, setStatus] = useState<LocalV19AiStatus | null>(null);
  const [install, setInstall] = useState<Install>({ state: "idle" });
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const page = helperPageFor(currentView, DESKTOP_HELPER_PAGES);
  const onDevice = status?.state === "ready";

  useEffect(() => {
    if (!open) return;
    let live = true;
    dockV19HelperPanel(".workspace-topbar");
    void localV19AiStatus().then(s => { if (live) setStatus(s); });
    input.current?.focus();
    return () => { live = false; undockV19HelperPanel(); };
  }, [open]);

  function close() { onClose(); focusV19HelperLauncher(); }

  async function askServer(question: string, history: HelperTurn[]): Promise<Entry | string> {
    const r = await pairedDesktopPost<ServerAnswer>("/api/desktop/v19-helper", { question, view: page.id, history, onScreen: visibleHeadings() });
    if (!r.ok) return r.error && !r.error.includes("_") ? r.error : HELPER_UNREACHABLE;
    const parsed = parseHelperReply(JSON.stringify({ answer: r.data.reply.answer, open: r.data.reply.open?.id ?? null, agentTask: r.data.reply.agentTask ?? null }), DESKTOP_HELPER_PAGES);
    if (!parsed.ok) return "Sorry, I got muddled answering that. Could you ask it another way?";
    return { role: "helper", reply: parsed.reply, source: r.data.source, sources: r.data.sources.slice(0, 3) };
  }

  /** The docs sentences about this question, so the device model answers from them. Best-effort: without them it still answers. */
  async function docsFor(question: string): Promise<DocsExcerpt[]> {
    try {
      const r = await pairedDesktopPost<{ docs: DocsExcerpt[] }>("/api/desktop/v19-helper", { mode: "docs", question, view: page.id });
      return r.ok && Array.isArray(r.data.docs) ? r.data.docs.slice(0, 3) : [];
    } catch { return []; }
  }

  async function askDevice(question: string, history: HelperTurn[]): Promise<Entry | string | null> {
    const docs = await docsFor(question);
    const prompt = buildHelperPrompt({ surface: "desktop", page, pages: DESKTOP_HELPER_PAGES, question, history, onScreen: visibleHeadings(), docs });
    const result = await askLocalV19AiHelper(prompt, HELPER_SCHEMA, status ?? undefined);
    if (!result.ok) {
      if (result.notReady) { setStatus(await localV19AiStatus()); return null; }
      return result.message;
    }
    const parsed = parseHelperReply(result.content, DESKTOP_HELPER_PAGES);
    return parsed.ok ? { role: "helper", reply: parsed.reply, source: "device", sources: docs.map(d => ({ title: d.title, href: d.href })) } : "Sorry, I got muddled answering that. Could you ask it another way?";
  }

  async function ask(asked?: string) {
    const question = (asked ?? draft).trim();
    const invalid = helperQuestionError(question);
    if (invalid) { setError(invalid); return; }
    setError(null);
    setBusy(true);
    const history: HelperTurn[] = entries.map(e => e.role === "you" ? { role: "you", text: e.text } : { role: "helper", text: e.reply.answer });
    setEntries(list => [...list, { role: "you", text: question }]);
    setDraft("");
    try {
      // The device model when it's there; otherwise (or if it has just gone away) the V19 server.
      const answer = (onDevice ? await askDevice(question, history) : null) ?? await askServer(question, history);
      if (typeof answer === "string") setError(answer);
      else setEntries(list => [...list, answer]);
    } finally {
      setBusy(false);
    }
  }

  /** The panel says what it just did, so the person knows it's done and what comes next. */
  function say(answer: string, extra: Partial<HelperReply> = {}) {
    setEntries(list => [...list, { role: "helper", reply: { answer, ...extra }, source: "device", followUp: true }]);
  }

  function openPage(id: string) {
    onOpenPage(id);
    say(afterOpening(helperPageFor(id, DESKTOP_HELPER_PAGES)));
  }

  function handToAgent(task: string) {
    onAskAgent(task);
    say(afterHandingToAgent("desktop", "box"));
  }

  /** "Did that sort it?" — yes closes the loop, not yet asks what happened and offers the Agent. */
  function checkIn(sorted: boolean) {
    const lastQuestion = [...entries].reverse().find((e): e is { role: "you"; text: string } => e.role === "you")?.text ?? "";
    setEntries(list => [...list, { role: "you", text: sorted ? CHECK_IN_YES : CHECK_IN_NO },
      { role: "helper", reply: sorted ? { answer: sortedReply() } : notSortedReply(lastQuestion, "desktop"), source: "device", followUp: true }]);
    if (!sorted) input.current?.focus();
  }

  async function setUpOnDevice() {
    setInstall({ state: "downloading" });
    const result = await installLocalV19Ai();
    if (!result.ok) { setInstall({ state: "failed", message: result.message }); setStatus(await localV19AiStatus()); return; }
    setStatus(result.status);
    setInstall(result.status.state === "ready" ? { state: "idle" } : { state: "failed", message: "The download finished but V19 AI isn't ready yet. Try again." });
  }

  const figure: AgentFigureState = busy || install.state === "downloading" ? "thinking" : "idle";
  const where = onDevice ? "runs on this device, $0" : "free, V19's own model or the docs";

  if (!open) return null;
  return (
    <aside id={V19_HELPER_PANEL_ID} className="v19-helper-panel" role="complementary" aria-label={`${HELPER_NAME} assistant`}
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
      <p className="v19-helper-context">On this page: <strong>{page.label}</strong> · {where}</p>
      <div className="v19-helper-log" aria-live="polite">
        {entries.length === 0 && <>
          <p className="text-[13px] text-zinc-300">{helperWelcome(page, "desktop")}</p>
          <div className="v19-helper-starters">{helperStarters(page).map(q => <button key={q} type="button" disabled={busy} onClick={() => void ask(q)}>{q}</button>)}</div>
        </>}
        {entries.map((entry, index) => entry.role === "you"
          ? <p key={index} className="v19-helper-you">{entry.text}</p>
          : <div key={index} className="v19-helper-answer">
            {entry.source === "docs" && !entry.followUp && <p className="v19-helper-source">From the docs</p>}
            <p>{entry.reply.answer}</p>
            {entry.sources && entry.sources.length > 0 && <ul className="mt-1 text-[12px]">{entry.sources.map(s => <li key={s.href}>
              <button type="button" className="text-left text-zinc-300 underline hover:text-white" onClick={() => void openCockpitPage(s.href)}>{s.title}</button>
            </li>)}</ul>}
            {(entry.reply.open || entry.reply.agentTask) && <div className="mt-2 flex flex-wrap gap-2">
              {entry.reply.open && entry.reply.open.id !== page.id && <button type="button" className="btn-secondary" onClick={() => openPage(entry.reply.open!.id)}>Open {entry.reply.open.label}</button>}
              {entry.reply.agentTask && <button type="button" className="btn-primary" onClick={() => handToAgent(entry.reply.agentTask!)}>Hand to the Agent</button>}
            </div>}
            {entry.reply.agentTask && <p className="mt-1 text-[12px] text-zinc-500">The Agent gets: “{entry.reply.agentTask}”. You review it before it runs.</p>}
            {index === entries.length - 1 && !entry.followUp && !busy && wantsCheckIn(entries[index - 1]?.role === "you" ? (entries[index - 1] as { text: string }).text : "", entry.reply) && <div className="v19-helper-checkin" role="group" aria-label={CHECK_IN}>
              <span>{CHECK_IN}</span>
              <button type="button" onClick={() => checkIn(true)}>{CHECK_IN_YES}</button>
              <button type="button" onClick={() => checkIn(false)}>{CHECK_IN_NO}</button>
            </div>}
          </div>)}
        {busy && <p className="text-[12px] text-zinc-500">{HELPER_THINKING}</p>}
        {error && <p role="alert" className="text-[12px] text-red-300">{error}</p>}
        {status && !onDevice && status.state !== "unavailable" && <div className="v19-helper-setup">
          {install.state === "downloading"
            ? <p role="status">Downloading V19 AI to this device (about 2.7 GB, once). Keep asking meanwhile; answers come from the V19 server until it&apos;s ready.</p>
            : status.state === "slot_missing"
              ? <p>For fuller, private answers, put V19&apos;s own model on this device. It&apos;s free and nothing you ask leaves the machine.</p>
              : <p>For fuller, private answers, V19 AI can run on this device through the free Ollama app. Install and open Ollama, then come back here.</p>}
          {install.state === "failed" && <p role="alert" className="mt-1 text-[12px] text-red-300">{install.message}</p>}
          {install.state !== "downloading" && <div className="v19-helper-setup-actions">
            {status.state === "slot_missing"
              ? <button type="button" className="btn-secondary" onClick={() => void setUpOnDevice()}>Download V19 AI (2.7 GB)</button>
              : <>
                <button type="button" className="btn-secondary" onClick={() => void openExternal(OLLAMA_DOWNLOAD)}>Get Ollama</button>
                <button type="button" className="btn-secondary" onClick={() => void localV19AiStatus().then(setStatus)}>Check again</button>
              </>}
            <button type="button" className="text-[12px] text-zinc-400 underline hover:text-white" onClick={onOpenModels}>Model settings</button>
          </div>}
        </div>}
      </div>
      <form className="v19-helper-compose" onSubmit={event => { event.preventDefault(); void ask(); }}>
        <label className="sr-only" htmlFor="v19-helper-input">Ask {HELPER_NAME}</label>
        <textarea id="v19-helper-input" ref={input} rows={2} value={draft} disabled={busy}
          placeholder={`Ask about ${page.label}…`} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void ask(); } }} />
        <button type="submit" className="btn-primary" disabled={busy || !draft.trim()}>Ask</button>
      </form>
    </aside>
  );
}
