"use client";
/**
 * V19 AI on every cockpit page: launcher in the top bar (CockpitShell) and a side panel docked beside the page.
 * Answers come from V19's own model on V19's server, or from the docs when that model isn't reachable
 * (the panel says which). $0 per question. It opens pages and drafts requests for the Agent in the
 * desktop app; it never approves, deploys or changes anything. Route: /api/control/v19-helper.
 */
import { V19_HELPER_PANEL_ID, focusV19HelperLauncher } from "../../desktop/src/components/V19HelperOrb";
import { dockV19HelperPanel, undockV19HelperPanel } from "../../desktop/src/components/v19HelperDock";
import { AgentFigure } from "../../desktop/src/components/AgentFigure";
import "../../desktop/src/components/V19Helper.css";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { HELPER_AI_NOTICE, HELPER_NAME, agentDraftLink, helperQuestionError, helperStarters, type HelperReply, type HelperTurn } from "@/lib/v19Helper/helperKernel";
import { visibleHeadings } from "@/lib/v19Helper/onScreen";
import { cockpitHelperPage } from "@/lib/v19Helper/cockpitHelperPages";

type Answer = { reply: HelperReply; source: "v19_ai" | "docs"; sources?: { title: string; href: string }[] };
type Entry = { role: "you"; text: string } | ({ role: "helper" } & Answer);

export function V19Helper({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname() ?? "/control";
  const router = useRouter();
  const page = cockpitHelperPage(pathname);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    dockV19HelperPanel(".cockpit-topbar");
    input.current?.focus();
    return () => undockV19HelperPanel();
  }, [open]);

  function close() { onClose(); focusV19HelperLauncher(); }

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
      const res = await fetch("/api/control/v19-helper", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, path: pathname, history, onScreen: visibleHeadings() }) });
      const body = await res.json().catch(() => null) as ({ ok: true } & Answer) | { ok: false; error?: string } | null;
      if (!res.ok || !body || !body.ok) { setError(body && !body.ok && body.error && !body.error.includes("_") ? body.error : "V19 AI couldn't answer right now."); return; }
      setEntries(list => [...list, { role: "helper", reply: body.reply, source: body.source, sources: body.sources }]);
    } catch {
      setError("V19 AI couldn't answer right now.");
    } finally {
      setBusy(false);
    }
  }

  async function copyTask(index: number, task: string) {
    try { await navigator.clipboard.writeText(task); setCopied(index); } catch { setCopied(null); }
  }

  return <>
    {open && <aside id={V19_HELPER_PANEL_ID} className="v19-helper-panel" aria-label={`${HELPER_NAME} assistant`} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
      <header className="v19-helper-head">
        <AgentFigure state={busy ? "thinking" : "idle"} size={32} />
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-medium text-white">{HELPER_NAME} <span className="v19-helper-badge">AI</span></h2>
          <p className="text-[12px] leading-4 text-zinc-400">{HELPER_AI_NOTICE}</p>
        </div>
        {entries.length > 0 && <button type="button" className="v19-helper-new" onClick={() => { setEntries([]); setError(null); input.current?.focus(); }} disabled={busy}>New chat</button>}
        <button type="button" className="v19-helper-close" aria-label={`Close ${HELPER_NAME}`} onClick={close}>×</button>
      </header>
      <p className="v19-helper-context">On this page: <strong>{page.label}</strong> · free, runs on V19&apos;s own model</p>
      <div className="v19-helper-log" aria-live="polite">
        {entries.length === 0 && <>
          <p className="text-[13px] text-zinc-400">Ask how something on {page.label} works, where to find a setting, or what to do next. To get something done, I draft it for the V19 Agent in the desktop app, which asks for approval where your workspace requires it.</p>
          <div className="v19-helper-starters">{helperStarters(page).map(q => <button key={q} type="button" disabled={busy} onClick={() => void ask(q)}>{q}</button>)}</div>
        </>}
        {entries.map((entry, index) => entry.role === "you"
          ? <p key={index} className="v19-helper-you">{entry.text}</p>
          : <div key={index} className="v19-helper-answer">
            {entry.source === "docs" && <p className="mb-1 text-[11px] uppercase tracking-[0.08em] text-zinc-500">From the docs</p>}
            <p>{entry.reply.answer}</p>
            {entry.sources && entry.sources.length > 0 && <ul className="mt-1 text-[12px]">{entry.sources.map(s => <li key={s.href}><Link className="underline text-zinc-300 hover:text-white" href={s.href}>{s.title}</Link></li>)}</ul>}
            {(entry.reply.open || entry.reply.agentTask) && <div className="mt-2 flex flex-wrap gap-2">
              {entry.reply.open && entry.reply.open.id !== page.id && <button type="button" className="rounded-md border border-white/15 px-2.5 py-1 text-[12px] hover:bg-white/5" onClick={() => router.push(entry.reply.open!.id)}>Open {entry.reply.open.label}</button>}
              {entry.reply.agentTask && agentDraftLink(entry.reply.agentTask) && <a className="rounded-md bg-white px-2.5 py-1 text-[12px] font-medium text-black hover:bg-zinc-200" href={agentDraftLink(entry.reply.agentTask)!}>Open in the desktop Agent</a>}
              {entry.reply.agentTask && <button type="button" className="rounded-md border border-white/15 px-2.5 py-1 text-[12px] hover:bg-white/5" onClick={() => void copyTask(index, entry.reply.agentTask!)}>{copied === index ? "Copied" : "Copy"}</button>}
            </div>}
            {entry.reply.agentTask && <p className="mt-1 text-[12px] text-zinc-500">“{entry.reply.agentTask}” goes into the Agent box in the V19 desktop app. Nothing runs until you press Send there, and approvals still apply.</p>}
          </div>)}
        {busy && <p className="text-[12px] text-zinc-500">Thinking…</p>}
        {error && <p role="alert" className="text-[12px] text-red-300">{error}</p>}
      </div>
      <form className="v19-helper-compose" onSubmit={event => { event.preventDefault(); void ask(); }}>
        <label className="sr-only" htmlFor="v19-helper-input">Ask {HELPER_NAME}</label>
        <textarea id="v19-helper-input" ref={input} rows={2} value={draft} disabled={busy} placeholder={`Ask about ${page.label}…`}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void ask(); } }} />
        <button type="submit" className="rounded-md bg-white px-3 py-1.5 text-[13px] font-medium text-black disabled:opacity-40" disabled={busy || !draft.trim()}>Ask</button>
      </form>
    </aside>}
  </>;
}
