"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, CircleAlert, Play, Search, TriangleAlert } from "lucide-react";
import type { LogSection } from "@/lib/integrations/forgejo/actionLog";

/** Client parts of the Actions tab: Run workflow, and the job log viewer. */

const DISPATCH_ERROR: Record<string, string> = {
  forbidden_role: "Your role can't run workflows. Ask an owner or admin.",
  workflow_not_found: "The server doesn't list that workflow any more. Reload.",
  branch_not_found: "That branch isn't on the server.",
  forgejo_conflict: "The server refused: the workflow needs `on: workflow_dispatch` to be run by hand.",
  forgejo_write_denied: "V19's token can't start workflows here. Give it write access.",
};

export function RunWorkflowButton({ repository, workflows, branches, defaultBranch }: { repository: string; workflows: Array<{ id: string; name: string }>; branches: string[]; defaultBranch: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [workflow, setWorkflow] = useState(workflows[0]?.id ?? "");
  const [ref, setRef] = useState(defaultBranch);
  const [inputs, setInputs] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  if (workflows.length === 0) return null;

  async function run() {
    const parsed: Record<string, string> = {};
    for (const line of inputs.split("\n").map((row) => row.trim()).filter(Boolean)) {
      const at = line.indexOf("=");
      if (at < 1) { setStatus({ tone: "error", text: `Write inputs as name=value, one per line ("${line.slice(0, 40)}").` }); return; }
      parsed[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
    setBusy(true);
    setStatus(null);
    const response = await fetch("/api/dashboard/forgejo-code/actions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, workflow, ref, inputs: parsed }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    setBusy(false);
    if (response?.ok && body?.ok) {
      setStatus({ tone: "ok", text: "Started. The run appears below in a few seconds." });
      setTimeout(() => router.refresh(), 2500);
      return;
    }
    setStatus({ tone: "error", text: DISPATCH_ERROR[body?.error] ?? "The workflow didn't start. Try again." });
  }

  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-400"><Play aria-hidden className="h-3.5 w-3.5" />Run workflow</button>
      {open && (
        <div className="absolute right-0 z-20 mt-2 w-80 space-y-2.5 rounded-xl border border-white/12 bg-[#141414] p-3 shadow-2xl">
          <label className="block text-[12px] text-zinc-400">Workflow
            <select value={workflow} onChange={(event) => setWorkflow(event.target.value)} className="mt-1 w-full rounded-md border border-white/10 bg-black/40 px-2 py-1 text-[13px] text-zinc-100">
              {workflows.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
          </label>
          <label className="block text-[12px] text-zinc-400">Branch
            <select value={ref} onChange={(event) => setRef(event.target.value)} className="mt-1 w-full rounded-md border border-white/10 bg-black/40 px-2 py-1 font-mono text-[12px] text-zinc-100">
              {branches.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label className="block text-[12px] text-zinc-400">Inputs <span className="text-zinc-600">(optional, name=value per line)</span>
            <textarea value={inputs} onChange={(event) => setInputs(event.target.value)} rows={2} placeholder="suite=payments" className="mt-1 w-full rounded-md border border-white/10 bg-black/40 px-2 py-1 font-mono text-[12px] text-zinc-100 placeholder:text-zinc-600" />
          </label>
          <p className="text-[11px] text-zinc-500">The workflow must have <code className="font-mono">on: workflow_dispatch</code>. Starting it is recorded in the audit log.</p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void run()} disabled={busy || !workflow || !ref} className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-400 disabled:opacity-50">{busy ? "Starting…" : "Run"}</button>
            <button type="button" onClick={() => setOpen(false)} className="text-xs text-zinc-400 hover:text-white">Cancel</button>
          </div>
          <p aria-live="polite" className={`text-[12px] ${status?.tone === "error" ? "text-amber-200" : "text-emerald-200"}`}>{status?.text ?? ""}</p>
        </div>
      )}
    </div>
  );
}

const STEP_TONE: Record<LogSection["status"], string> = { success: "text-emerald-300", failure: "text-rose-300", skipped: "text-zinc-500", unknown: "text-zinc-400" };
const STEP_MARK: Record<LogSection["status"], string> = { success: "✓", failure: "✕", skipped: "–", unknown: "•" };

export function JobLogViewer({ sections, durations }: { sections: LogSection[]; durations: string[] }) {
  const [query, setQuery] = useState("");
  const [showRunner, setShowRunner] = useState(false);
  const failedIndex = sections.findIndex((section) => section.status === "failure");
  const [open, setOpen] = useState<Set<number>>(() => new Set(failedIndex >= 0 ? [failedIndex] : sections.length > 1 ? [sections.length - 2] : [0]));
  const q = query.trim().toLowerCase();
  const problems = useMemo(() => sections.flatMap((section, index) => section.lines.filter((line) => line.kind === "error" || line.kind === "warning").map((line) => ({ ...line, section: index }))).slice(0, 20), [sections]);

  const toggle = (index: number) => setOpen((current) => { const next = new Set(current); if (next.has(index)) next.delete(index); else next.add(index); return next; });
  const jump = (section: number, number: number) => {
    setOpen((current) => new Set([...current, section]));
    setTimeout(() => document.getElementById(`log-L${number}`)?.scrollIntoView({ block: "center" }), 0);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0c0c0c]">
      <div className="flex flex-wrap items-center gap-3 border-b border-white/10 px-3 py-2">
        <label className="inline-flex flex-1 items-center gap-1.5 rounded-lg border border-white/10 bg-black/40 px-2 py-1">
          <Search aria-hidden className="h-3.5 w-3.5 text-zinc-500" />
          <span className="sr-only">Search the log</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search the log" className="w-full bg-transparent text-xs text-zinc-100 outline-none placeholder:text-zinc-600" />
        </label>
        <label className="inline-flex items-center gap-1.5 text-[12px] text-zinc-400"><input type="checkbox" checked={showRunner} onChange={(event) => setShowRunner(event.target.checked)} />Show runner details</label>
      </div>
      {problems.length > 0 && (
        <ul aria-label="Errors and warnings" className="space-y-0.5 border-b border-white/10 bg-rose-400/[0.03] px-3 py-2">
          {problems.map((line) => (
            <li key={line.number}>
              <button type="button" onClick={() => jump(line.section, line.number)} className={`flex w-full items-start gap-1.5 text-left font-mono text-[12px] hover:underline ${line.kind === "error" ? "text-rose-200" : "text-amber-200"}`}>
                {line.kind === "error" ? <CircleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                <span className="truncate">{line.text}</span><span className="ml-auto shrink-0 text-zinc-500">line {line.number}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ol className="divide-y divide-white/[0.05]">
        {sections.map((section, index) => {
          const lines = section.lines.filter((line) => (showRunner || line.kind !== "runner") && (!q || line.text.toLowerCase().includes(q)));
          const expanded = open.has(index) || (q !== "" && lines.length > 0);
          if (q && lines.length === 0) return null;
          return (
            <li key={index}>
              <button type="button" onClick={() => toggle(index)} aria-expanded={expanded} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-zinc-200 hover:bg-white/[0.03]">
                {expanded ? <ChevronDown aria-hidden className="h-3.5 w-3.5 text-zinc-500" /> : <ChevronRight aria-hidden className="h-3.5 w-3.5 text-zinc-500" />}
                <span aria-label={section.status} className={`w-3 text-center ${STEP_TONE[section.status]}`}>{STEP_MARK[section.status]}</span>
                <span className="flex-1 truncate">{section.title}</span>
                {q && <span className="text-[11px] text-zinc-500">{lines.length} match{lines.length === 1 ? "" : "es"}</span>}
                <span className="text-[11px] tabular-nums text-zinc-500">{durations[index]}</span>
              </button>
              {expanded && (
                <pre className="overflow-x-auto bg-black/40 py-1.5 font-mono text-[12px] leading-5">
                  {lines.length === 0 && <span className="block px-3 text-zinc-600">No output.</span>}
                  {lines.map((line) => (
                    <span key={line.number} id={`log-L${line.number}`} className={`flex gap-3 px-3 ${line.kind === "error" ? "bg-rose-400/10 text-rose-100" : line.kind === "warning" ? "bg-white/[0.03] text-amber-100" : line.kind === "group" ? "font-semibold text-zinc-100" : line.kind === "runner" ? "text-zinc-600" : line.kind === "command" ? "text-sky-200" : "text-zinc-300"}`}>
                      <a href={`#log-L${line.number}`} className="w-10 shrink-0 select-none text-right text-zinc-600 hover:text-zinc-300">{line.number}</a>
                      <span className="whitespace-pre-wrap break-all">{line.text}</span>
                    </span>
                  ))}
                </pre>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
