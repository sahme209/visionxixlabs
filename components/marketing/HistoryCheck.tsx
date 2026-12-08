"use client";

/**
 * The free 90-day history check on /check. Reads a cloud audit log export the person drops in, entirely in
 * this browser tab: this component makes no network request and nothing it reads leaves the page.
 * The counting lives in lib/changes/historyCheck.ts.
 */
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import {
  HISTORY_SOURCE_LABEL, SAMPLE_PIPELINE, SENSITIVE_LABEL, historyCommands, historyCsv, parseAuditExport,
  sampleHistoryExport, summarizeHistory, type HistorySource, type ParsedHistory,
} from "@/lib/changes/historyCheck";

const MAX_FILE_BYTES = 200 * 1024 * 1024;
const SOURCES: HistorySource[] = ["aws", "azure", "gcp"];
const ERRORS: Record<NonNullable<ParsedHistory["error"]>, string> = {
  empty: "The file is empty.",
  not_json: "This isn't JSON. Run the command with --output json (AWS, Azure) or --format=json (Google Cloud) and try again.",
  no_records: "No AWS CloudTrail, Azure Activity Log or Google Cloud audit records were found in this file.",
};
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function HistoryCheck() {
  const [source, setSource] = useState<HistorySource>("aws");
  const [parsed, setParsed] = useState<ParsedHistory | null>(null);
  const [isSample, setIsSample] = useState(false);
  const [pipeline, setPipeline] = useState<string[]>([]);
  const [pipelineText, setPipelineText] = useState("");
  const [copied, setCopied] = useState(false);
  const [reading, setReading] = useState(false);
  const [tooBig, setTooBig] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const commands = useMemo(() => historyCommands(new Date()), []);
  const summary = useMemo(() => (parsed && !parsed.error ? summarizeHistory(parsed.events, pipeline) : null), [parsed, pipeline]);

  function load(text: string, sample: boolean) {
    setParsed(parseAuditExport(text));
    setIsSample(sample);
    if (sample) { setPipeline([SAMPLE_PIPELINE]); setPipelineText(SAMPLE_PIPELINE); }
  }

  function readFile(file: File | undefined) {
    if (!file) return;
    setTooBig(false);
    if (file.size > MAX_FILE_BYTES) { setTooBig(true); return; }
    setReading(true);
    file.text().then((t) => load(t, false)).finally(() => setReading(false));
  }

  function setPipelineFrom(text: string) {
    setPipelineText(text);
    setPipeline(text.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean));
  }

  function togglePipeline(key: string) {
    const next = pipeline.includes(key) ? pipeline.filter((p) => p !== key) : [...pipeline, key];
    setPipeline(next);
    setPipelineText(next.join(", "));
  }

  function downloadCsv() {
    if (!parsed) return;
    const url = URL.createObjectURL(new Blob([historyCsv(parsed.events, pipeline)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = "v19-changes-outside-pipeline.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  async function copy() {
    try { await navigator.clipboard.writeText(commands[source].command); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* the command stays selectable */ }
  }

  return (
    <div className="grid gap-10">
      <section aria-labelledby="check-step-1">
        <h2 id="check-step-1" className="text-base font-medium text-zinc-100"><span className="mr-2 text-zinc-500">1</span>Run one read-only command</h2>
        <div role="tablist" aria-label="Cloud" className="mt-4 inline-flex rounded-full border border-white/10 p-1">
          {SOURCES.map((s) => (
            <button key={s} type="button" role="tab" aria-selected={source === s} onClick={() => setSource(s)}
              className={`min-h-9 rounded-full px-4 text-sm ${source === s ? "bg-zinc-100 text-zinc-950" : "text-zinc-300 hover:text-zinc-100"}`}>
              {s === "aws" ? "AWS" : s === "azure" ? "Azure" : "Google Cloud"}
            </button>
          ))}
        </div>
        <div className="mt-4 rounded-2xl border border-white/8 bg-[#111111] p-4">
          <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-[13px] leading-6 text-zinc-200"><code>{commands[source].command}</code></pre>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-2xl text-xs leading-5 text-zinc-500">{commands[source].note}</p>
            <button type="button" onClick={() => void copy()} className="min-h-9 rounded-full border border-white/15 px-4 text-sm text-zinc-200 hover:bg-white/5">{copied ? "Copied" : "Copy"}</button>
          </div>
        </div>
      </section>

      <section aria-labelledby="check-step-2">
        <h2 id="check-step-2" className="text-base font-medium text-zinc-100"><span className="mr-2 text-zinc-500">2</span>Drop the file here</h2>
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); readFile(e.dataTransfer.files?.[0]); }}
          className="mt-4 grid place-items-center gap-3 rounded-2xl border border-dashed border-white/15 px-6 py-10 text-center"
        >
          <p className="text-sm text-zinc-300">{reading ? "Reading…" : "Drop v19-check.json here, or"}</p>
          <div className="flex flex-wrap justify-center gap-3">
            <button type="button" onClick={() => fileRef.current?.click()} className="min-h-11 rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Choose file</button>
            <button type="button" onClick={() => load(sampleHistoryExport(new Date()), true)} className="min-h-11 rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Try it with sample data</button>
          </div>
          <input ref={fileRef} type="file" accept=".json,.jsonl,application/json" className="sr-only" aria-label="Audit log export" onChange={(e) => readFile(e.target.files?.[0])} />
          <p className="max-w-md text-xs leading-5 text-zinc-500">The file is read by this page in your browser and is never uploaded. You can turn off your network before dropping it in.</p>
          {tooBig && <p role="alert" className="text-sm text-zinc-200">That file is over 200 MB. Run the command with a smaller --max-items or for one region at a time.</p>}
          {parsed?.error && <p role="alert" className="max-w-md text-sm text-zinc-200">{ERRORS[parsed.error]}</p>}
        </div>
      </section>

      {summary && parsed && (
        <section aria-labelledby="check-result" aria-live="polite">
          <h2 id="check-result" className="text-base font-medium text-zinc-100"><span className="mr-2 text-zinc-500">3</span>What happened in your cloud{isSample && <span className="ml-2 text-sm font-normal text-zinc-500">(sample data)</span>}</h2>

          <label className="mt-4 block max-w-2xl text-sm text-zinc-300" htmlFor="check-pipeline">Your pipeline identities</label>
          <input id="check-pipeline" value={pipelineText} onChange={(e) => setPipelineFrom(e.target.value)} placeholder="for example github-deploy, terraform-ci"
            className="mt-2 w-full max-w-2xl rounded-xl border border-white/10 bg-[#111111] px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600" />
          <p className="mt-1 max-w-2xl text-xs text-zinc-500">Role, user or service account names your deploy pipeline uses. Or mark them in the list below.</p>

          <p className="mt-8 max-w-3xl text-[clamp(1.4rem,3vw,2rem)] font-medium leading-tight tracking-tight text-zinc-100">{summary.headline}</p>
          <dl className="mt-6 grid max-w-3xl grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              ["Changes in the file", summary.total],
              ["Outside your pipeline", summary.outside],
              ["Touched access, network, logging or deleted", summary.sensitiveOutside],
              ["Identities outside the pipeline", summary.outsideIdentities],
            ].map(([label, value]) => (
              <div key={label as string} className="rounded-2xl border border-white/8 bg-[#111111] p-4">
                <dt className="text-xs leading-5 text-zinc-500">{label}</dt>
                <dd className="mt-1 text-2xl font-medium tabular-nums text-zinc-100">{(value as number).toLocaleString("en-US")}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-zinc-500">
            {summary.sources.map((s) => HISTORY_SOURCE_LABEL[s]).join(", ")} · {summary.accounts.join(", ")}
            {summary.firstAt && summary.lastAt && <> · {day(summary.firstAt)} to {day(summary.lastAt)}</>}
            {parsed.notChanges > 0 && <> · {parsed.notChanges.toLocaleString("en-US")} reads or failed calls skipped</>}
            {parsed.providerService > 0 && <> · {parsed.providerService.toLocaleString("en-US")} made by AWS services left out</>}
            {parsed.truncated && <> · only the newest 50,000 changes were read</>}
          </p>

          {summary.findings.length > 0 && (
            <div className="mt-10">
              <h3 className="text-sm font-medium text-zinc-200">The ones an auditor will ask about first</h3>
              <ul className="mt-3 divide-y divide-white/8 border-y border-white/8">
                {summary.findings.slice(0, 12).map(({ event, kind }) => (
                  <li key={`${event.source}:${event.eventId}`} className="grid gap-1 py-3 text-sm md:grid-cols-[9rem_1fr_1.2fr] md:gap-4">
                    <span className="text-zinc-500 tabular-nums">{when(event.occurredAt)}</span>
                    <span className="break-all text-zinc-300">{event.actor}</span>
                    <span className="text-zinc-400"><span aria-hidden="true" className="mr-2 inline-block size-1.5 rounded-full bg-red-400 align-middle" />{SENSITIVE_LABEL[kind]}: <span className="break-all text-zinc-300">{event.action}</span></span>
                  </li>
                ))}
              </ul>
              {summary.findings.length > 12 && <p className="mt-2 text-xs text-zinc-500">And {(summary.findings.length - 12).toLocaleString("en-US")} more in the CSV.</p>}
            </div>
          )}

          <div className="mt-10">
            <h3 className="text-sm font-medium text-zinc-200">Who made changes</h3>
            <ul className="mt-3 divide-y divide-white/8 border-y border-white/8">
              {summary.actors.slice(0, 15).map((a) => (
                <li key={a.actor} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <span className="min-w-0 flex-1 break-all text-zinc-300">{a.actor}</span>
                  <span className="tabular-nums text-zinc-400">{a.count.toLocaleString("en-US")} change{a.count === 1 ? "" : "s"}{a.sensitive ? ` · ${a.sensitive} sensitive` : ""}</span>
                  <button type="button" onClick={() => togglePipeline(a.pipelineKey)} aria-pressed={a.isPipeline}
                    className={`min-h-9 rounded-full px-3 text-xs ${a.isPipeline ? "bg-zinc-100 text-zinc-950" : "border border-white/15 text-zinc-300 hover:bg-white/5"}`}>
                    {a.isPipeline ? "Pipeline" : "Mark as pipeline"}
                  </button>
                </li>
              ))}
            </ul>
            {summary.actors.length > 15 && <p className="mt-2 text-xs text-zinc-500">And {summary.actors.length - 15} more identities in the CSV.</p>}
          </div>

          <div className="mt-8 flex flex-wrap gap-3">
            <button type="button" onClick={downloadCsv} className="min-h-11 rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Download the list (CSV)</button>
          </div>

          <div className="mt-12 rounded-2xl border border-white/8 bg-[var(--public-surface)] p-6 sm:p-8">
            <h3 className="text-lg font-medium tracking-tight text-zinc-100">This was the past. V19 watches from now on.</h3>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
              Connect this account once and every new production change is tied to the deployment and the approval that
              explain it, or flagged within minutes when nothing does. Your auditor gets the complete population, not a sample.
              Free to start, unlimited users.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/start" className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Watch this account from now on, free</Link>
              <Link href="/docs/audit-logs#changes-outside-v19" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">How watching works</Link>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
