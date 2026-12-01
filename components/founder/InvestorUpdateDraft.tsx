"use client";
import { useState } from "react";

/** Editable investor update draft with a copy button. Nothing is sent from here. */
export function InvestorUpdateDraft({ subject, body }: { subject: string; body: string }) {
  const [text, setText] = useState(body);
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  async function copy() {
    try { await navigator.clipboard.writeText(`${subject}\n\n${text}`); setCopied("done"); } catch { setCopied("failed"); }
    setTimeout(() => setCopied("idle"), 2_000);
  }
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-zinc-300"><span className="text-xs text-zinc-500">Subject</span> {subject}</p>
        <div className="flex items-center gap-2">
          <span aria-live="polite" className="text-xs text-zinc-400">{copied === "done" ? "Copied" : copied === "failed" ? "Copy failed. Select the text instead." : ""}</span>
          <button type="button" onClick={() => setText(body)} disabled={text === body} className="rounded-md bg-white/5 px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/10 disabled:opacity-40">Reset edits</button>
          <button type="button" onClick={copy} className="rounded-md bg-sky-400/90 px-2.5 py-1 text-xs font-medium text-black hover:bg-sky-300">Copy subject and text</button>
        </div>
      </div>
      <label htmlFor="investor-update-text" className="sr-only">Investor update text</label>
      <textarea id="investor-update-text" value={text} onChange={(e) => setText(e.target.value)} rows={28} className="mt-2 w-full resize-y rounded-xl border border-white/10 bg-black/30 p-4 font-mono text-xs leading-relaxed text-zinc-200 focus:border-sky-400/50 focus:outline-none" />
    </div>
  );
}
