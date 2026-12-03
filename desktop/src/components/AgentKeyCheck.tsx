import { useState } from "react";
import { open } from "@tauri-apps/plugin-shell";
import { KEY_CHECK_DOCS_PATH, KEY_KIND_ADVICE, KEY_KIND_TITLE, keyCheckSummary, runKeyCheck, type KeyCheckReport } from "../lib/keyCheck";

const WEB_BASE = "https://visionxixlabs.com";

/**
 * Settings → Agents: finds long-lived cloud and database keys an AI agent on this computer could
 * read, and says how to move each one behind V19's approvals and short-lived credentials.
 * Read-only and local: it never changes a file and sends nothing to V19.
 */
export function AgentKeyCheck() {
  const [report, setReport] = useState<KeyCheckReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true); setError(null);
    const result = await runKeyCheck();
    setBusy(false);
    if (result.ok) setReport(result.report); else { setReport(null); setError(result.message); }
  }

  return <section aria-labelledby="agent-key-check-heading" className="mb-6 rounded-xl border border-white/[0.07] bg-white/2 p-4">
    <div className="flex items-start justify-between gap-4">
      <div>
        <h3 id="agent-key-check-heading" className="text-sm text-zinc-200">Key check</h3>
        <p className="mt-1 text-[11px] leading-5 text-zinc-400">An agent running on this computer can read any key you can. This looks for long-lived cloud and database keys in your cloud tool settings, the environment this app sees and the .env files of repositories in V19&apos;s folder. It only reads, shows where each key is and never shows or sends the key itself.</p>
      </div>
      <button data-help-id="settings.agents.key-check" type="button" onClick={() => void check()} disabled={busy} className="shrink-0 rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-200 hover:bg-white/6 disabled:opacity-50">{busy ? "Checking…" : report ? "Check again" : "Check this computer"}</button>
    </div>
    {error && <p role="alert" className="mt-3 text-xs text-amber-300">{error}</p>}
    {report && <div className="mt-4" role="status" aria-live="polite">
      <p className="text-xs text-zinc-200">{keyCheckSummary(report)}</p>
      {report.findings.length > 0 && <ul className="mt-3 space-y-2" aria-label="Keys found">
        {report.findings.map((f, i) => <li key={`${f.location}-${f.label ?? ""}-${i}`} className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3">
          <p className="text-xs text-zinc-100">{KEY_KIND_TITLE[f.kind]}{f.label ? <span className="text-zinc-400"> · {f.label}</span> : null}</p>
          <p className="mt-1 break-all font-mono text-[11px] text-zinc-400">{f.location}</p>
          <p className="mt-2 text-[11px] leading-5 text-zinc-300">{KEY_KIND_ADVICE[f.kind]}</p>
        </li>)}
      </ul>}
      <details className="mt-3 text-[11px] text-zinc-500"><summary className="cursor-pointer">Places checked ({report.checked.length})</summary>
        <ul className="mt-2 space-y-1 break-all font-mono">{report.checked.map(c => <li key={c}>{c}</li>)}</ul>
        <p className="mt-2">Keys elsewhere, such as in your shell profile, a password manager or another folder, aren&apos;t found by this check.</p>
      </details>
      <button data-help-id="settings.agents.key-check-docs" type="button" onClick={() => void open(`${WEB_BASE}${KEY_CHECK_DOCS_PATH}`)} className="mt-3 text-[11px] text-zinc-300 underline underline-offset-2 hover:text-white">How to give agents short-lived access instead</button>
    </div>}
  </section>;
}
