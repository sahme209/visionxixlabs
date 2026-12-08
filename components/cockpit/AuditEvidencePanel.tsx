"use client";

import { useMemo, useState } from "react";

export type AuditEvidenceRecord = {
  id: string;
  action: string;
  outcome: string;
  actorKind: string;
  actorUserId: string | null;
  entityRef: string | null;
  correlationId: string;
  source: string;
  occurredAt: string;
  errorCode: string | null;
};
const PAGE_SIZE = 20;
const tones: Record<string, string> = { success: "text-emerald-300", failure: "text-rose-300", blocked: "text-amber-300" };
const stripTone = (outcome: string) => (outcome === "success" ? "ok" : outcome === "failure" ? "bad" : outcome === "blocked" ? "held" : "neutral");
function timestamp(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(date) : "Time unavailable";
}

export function AuditEvidencePanel({ records }: { records: AuditEvidenceRecord[] }) {
  const [query, setQuery] = useState("");
  const [outcome, setOutcome] = useState("all");
  const [page, setPage] = useState(0);
  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase();
    return records.filter(record => (outcome === "all" || record.outcome === outcome)
      && (!search || [record.action, record.correlationId, record.entityRef, record.actorUserId, record.actorKind, record.errorCode, record.source].some(value => value?.toLowerCase().includes(search))));
  }, [records, query, outcome]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const visible = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const buttonClass = "cockpit-btn";

  return <section className="mt-6 rounded-xl border border-white/8 bg-white/1.5 p-4" aria-labelledby="audit-events-heading">
    <h2 id="audit-events-heading" className="text-sm font-medium text-zinc-100">Recent audit evidence</h2>
    <p className="mt-2 text-xs leading-5 text-zinc-400">{records.length > 0 ? "Latest 100 workspace records, one mark each. Choose an outcome to see only those; filters apply to these loaded records. Times shown in UTC." : "Every approval, deployment, sign-in and refusal in this workspace is recorded here as it happens."}</p>
    {records.length > 0 && <div className="cockpit-audit-trail">
      <ol aria-label="Loaded records, oldest to newest" className="cockpit-audit-strip">{[...records].reverse().map(record => <li key={record.id} data-tone={stripTone(record.outcome)} data-dim={outcome !== "all" && record.outcome !== outcome ? "" : undefined} title={`${record.outcome} · ${record.action} · ${timestamp(record.occurredAt)}`} />)}</ol>
      <div className="cockpit-audit-legend">{(["success", "blocked", "failure"] as const).map(kind => { const count = records.filter(record => record.outcome === kind).length; return <button key={kind} type="button" data-tone={stripTone(kind)} aria-pressed={outcome === kind} disabled={count === 0} onClick={() => { setOutcome(outcome === kind ? "all" : kind); setPage(0); }}><b>{count}</b> {kind === "success" ? "succeeded" : kind === "failure" ? "failed" : "blocked"}</button>; })}</div>
    </div>}
    {records.length > 0 && <div className="mt-4 flex flex-wrap items-end gap-3">
      <label className="min-w-0 grow text-xs text-zinc-400">Search loaded audit records
        <input type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} placeholder="Action, actor, reference, or correlation ID" className="mt-1.5 block h-8 w-full rounded-md border border-white/10 bg-[#111] px-3 text-[13px] text-zinc-200 placeholder:text-zinc-600" />
      </label>
      <label className="text-xs text-zinc-400">Audit outcome
        <select value={outcome} onChange={event => { setOutcome(event.target.value); setPage(0); }} className="mt-1.5 block h-9 rounded-lg border border-white/10 bg-[#171717] px-3 text-xs text-zinc-200">
          <option value="all">All outcomes</option><option value="success">Success</option><option value="failure">Failure</option><option value="blocked">Blocked</option>
        </select>
      </label>
      <button type="button" disabled={!query && outcome === "all"} onClick={() => { setQuery(""); setOutcome("all"); setPage(0); }} className={buttonClass}>Clear audit filters</button>
    </div>}
    {records.length === 0 ? <p className="cockpit-empty-line mt-4">No audit records have been written for this organization.</p> : filtered.length === 0 ? <p className="cockpit-empty mt-4">No matching audit records.</p> : <ul className="mt-4 divide-y divide-white/6 border-y border-white/6">
      {visible.map(record => <li key={record.id} className="py-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <span className={Object.prototype.hasOwnProperty.call(tones, record.outcome) ? tones[record.outcome] : "text-zinc-400"}>{record.outcome === "success" ? "Succeeded" : record.outcome === "failure" ? "Failed" : record.outcome === "blocked" ? "Blocked" : record.outcome}</span>
            <span className="text-zinc-200">{auditActionLabel(record.action)}</span>
            <code className="break-all font-mono text-[12px] text-zinc-500">{record.action}</code>
            {record.errorCode && <code className="break-all font-mono text-[12px] text-rose-300">{record.errorCode}</code>}
          </div>
          <time dateTime={record.occurredAt} className="text-[12px] text-zinc-500">{timestamp(record.occurredAt)}</time>
        </div>
        <details className="mt-2 text-xs text-zinc-500">
          <summary className="cursor-pointer text-zinc-400">Evidence details</summary>
          <dl className="mt-2 grid gap-2 rounded-lg bg-white/2.5 p-3 sm:grid-cols-[105px_minmax(0,1fr)]">
            <dt>Reference</dt><dd className="break-all text-zinc-300">{record.entityRef ? <code className="font-mono text-[12px]">{record.entityRef}</code> : "Organization"}</dd>
            <dt>Correlation ID</dt><dd className="break-all font-mono text-[12px] text-zinc-300">{record.correlationId}</dd>
            <dt>Actor</dt><dd className="break-all text-zinc-300">{record.actorKind}{record.actorUserId ? ` · ${record.actorUserId}` : ""}</dd>
            <dt>Source</dt><dd className="break-all text-zinc-300">{record.source}</dd>
          </dl>
        </details>
      </li>)}
    </ul>}
    {records.length > 0 && <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p role="status" className="text-xs tabular-nums text-zinc-500">{filtered.length ? `${currentPage * PAGE_SIZE + 1}–${Math.min((currentPage + 1) * PAGE_SIZE, filtered.length)}` : "0"} of {filtered.length} matching records · {records.length} loaded</p>
      <div className="flex gap-2">
        <button type="button" aria-label="Previous audit page" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className={buttonClass}>Previous</button>
        <button type="button" aria-label="Next audit page" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)} className={buttonClass}>Next</button>
      </div>
    </div>}
  </section>;
}

/** A readable sentence for an audit action code; the exact code stays beside it for auditors. */
export function auditActionLabel(action: string): string {
  const words = action.split(/[._:]+/).filter(Boolean).map(word => word === "api" ? "API" : word === "ai" ? "AI" : word === "v19" ? "V19" : word === "sso" ? "SSO" : word);
  const text = words.join(" ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : action;
}
