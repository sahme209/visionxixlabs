/**
 * Changes → Look back 90 days. Reads a cloud audit log export the person picks, in this window only,
 * and shows the changes no pipeline identity made: the same check as the public /check page, using the
 * same kernel (lib/changes/historyCheck.ts). Nothing is uploaded or saved, so nothing here enters the
 * workspace's record; watching the account in the cockpit is what ties new changes to approvals.
 */
import { useMemo, useRef, useState } from "react";
import {
  HISTORY_SOURCE_LABEL, SENSITIVE_LABEL, historyCommands, historyCsv, parseAuditExport, summarizeHistory,
  type HistorySource, type ParsedHistory,
} from "../../../lib/changes/historyCheck";

const SOURCES: Array<[HistorySource, string]> = [["aws", "AWS"], ["azure", "Azure"], ["gcp", "Google Cloud"]];
const ERRORS: Record<NonNullable<ParsedHistory["error"]>, string> = {
  empty: "The file is empty.",
  not_json: "This isn't JSON. Run the command with --output json (AWS, Azure) or --format=json (Google Cloud).",
  no_records: "No AWS CloudTrail, Azure Activity Log or Google Cloud audit records were found in this file.",
};
const when = (d: Date) => d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function ChangesLookBack({ onSetUpWatch }: { onSetUpWatch: () => void }) {
  const [source, setSource] = useState<HistorySource>("aws");
  const [parsed, setParsed] = useState<ParsedHistory | null>(null);
  const [pipelineText, setPipelineText] = useState("");
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const commands = useMemo(() => historyCommands(new Date()), []);
  const pipeline = useMemo(() => pipelineText.split(/[\s,]+/).map(s => s.trim()).filter(Boolean), [pipelineText]);
  const summary = useMemo(() => (parsed && !parsed.error ? summarizeHistory(parsed.events, pipeline) : null), [parsed, pipeline]);

  function toggle(key: string) {
    setPipelineText(pipeline.includes(key) ? pipeline.filter(p => p !== key).join(", ") : [...pipeline, key].join(", "));
  }
  function downloadCsv() {
    if (!parsed) return;
    const url = URL.createObjectURL(new Blob([historyCsv(parsed.events, pipeline)], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = "v19-changes-outside-pipeline.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  return <div className="space-y-4 text-xs">
    <p className="max-w-2xl text-zinc-400">Your cloud keeps the last 90 days of changes. Run one read-only command, pick the file, and see which changes your deploy pipeline didn&apos;t make. The file is read here and never uploaded or saved.</p>
    <div className="flex flex-wrap gap-1" role="tablist" aria-label="Cloud">
      {SOURCES.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={source === id} onClick={() => setSource(id)} className={source === id ? "btn-primary" : "btn-secondary"}>{label}</button>)}
    </div>
    <div className="rounded-lg border border-white/10 p-3">
      <code className="block break-all font-mono text-zinc-200">{commands[source].command}</code>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-zinc-500">{commands[source].note}</span>
        <button type="button" className="btn-secondary" onClick={() => { void navigator.clipboard?.writeText(commands[source].command).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }).catch(() => undefined); }}>{copied ? "Copied" : "Copy"}</button>
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn-primary" onClick={() => fileRef.current?.click()}>Choose the file</button>
      <input ref={fileRef} type="file" accept=".json,.jsonl,application/json" className="sr-only" aria-label="Audit log export"
        onChange={e => { const f = e.target.files?.[0]; if (f) void f.text().then(t => setParsed(parseAuditExport(t))); }} />
      {parsed?.error && <span role="alert" className="text-zinc-200">{ERRORS[parsed.error]}</span>}
    </div>

    {summary && parsed && <div className="space-y-3" aria-live="polite">
      <label className="block text-zinc-300">Your pipeline identities
        <input value={pipelineText} onChange={e => setPipelineText(e.target.value)} placeholder="for example github-deploy, terraform-ci"
          className="mt-1 w-full max-w-xl rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-zinc-100" />
      </label>
      <p className="text-sm font-medium text-zinc-100">{summary.headline}</p>
      <p className="text-zinc-500">
        {summary.sensitiveOutside} touched audit logging, access or network rules, or deleted something · {summary.sources.map(s => HISTORY_SOURCE_LABEL[s]).join(", ")} · {summary.accounts.join(", ")}
        {parsed.providerService > 0 && ` · ${parsed.providerService} made by AWS services left out`}
        {parsed.truncated && " · only the newest 50,000 read"}
      </p>
      {summary.findings.length > 0 && <ul className="space-y-1" aria-label="Sensitive changes outside the pipeline">
        {summary.findings.slice(0, 10).map(({ event, kind }) => <li key={`${event.source}:${event.eventId}`} className="rounded-lg border border-white/10 p-2">
          <span className="text-zinc-500">{when(event.occurredAt)}</span> · <span className="break-all text-zinc-200">{event.actor}</span>
          <p className="mt-0.5 text-zinc-400"><span aria-hidden="true" className="delivery-pulse-dot" data-tone="red" />{SENSITIVE_LABEL[kind]}: <span className="break-all">{event.action}</span></p>
        </li>)}
      </ul>}
      <ul className="space-y-1" aria-label="Who made changes">
        {summary.actors.slice(0, 12).map(a => <li key={a.actor} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 p-2">
          <span className="min-w-0 flex-1 break-all text-zinc-200">{a.actor}</span>
          <span className="text-zinc-400">{a.count} change{a.count === 1 ? "" : "s"}{a.sensitive ? ` · ${a.sensitive} sensitive` : ""}</span>
          <button type="button" aria-pressed={a.isPipeline} className={a.isPipeline ? "btn-primary" : "btn-secondary"} onClick={() => toggle(a.pipelineKey)}>{a.isPipeline ? "Pipeline" : "Mark as pipeline"}</button>
        </li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" onClick={downloadCsv}>Download the list (CSV)</button>
        <button type="button" className="btn-primary" onClick={onSetUpWatch}>Watch this account from now on</button>
      </div>
      <p className="text-zinc-500">This doesn&apos;t know your approvals and never says a change was wrong. Once the account is watched, V19 ties each new change to the deployment or approved change that explains it.</p>
    </div>}
  </div>;
}
