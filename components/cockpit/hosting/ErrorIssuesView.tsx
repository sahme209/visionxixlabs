"use client";
/**
 * V19 Hosting Logs → Errors: what the app printed as errors, grouped into issues (same error, different ids = one
 * issue), with how often, first and last seen, and the release that printed it. Resolve, ignore or reopen one; a
 * resolved error that is printed again reopens and alerts. "Show lines" opens Runtime filtered to that issue.
 */
import { useCallback, useEffect, useState } from "react";
import { api, errorText, timeAgo } from "./hostingUi";

type Status = "open" | "resolved" | "ignored";
type StatusFilter = Status | "all";
type Sort = "last" | "count" | "first";
export interface Issue {
  id: string; title: string; sample: string; fingerprint: string; status: Status; count: number; last24h: number;
  firstSeenAt: string; lastSeenAt: string; isNew: boolean; environment: string; environmentId: string;
  firstCommit: string | null; lastCommit: string | null; statusAt: string | null; statusBy: string | null;
}
interface Page { environments: Array<{ id: string; name: string }>; issues: Issue[]; counts: { open: number; resolved: number; ignored: number; newToday: number }; sentence: string; canTriage: boolean }

const STATUS_LABEL: Record<Status, string> = { open: "Open", resolved: "Resolved", ignored: "Ignored" };
const n = (v: number) => v.toLocaleString("en-US");

export function ErrorIssuesView({ appId, onShowLines }: { appId: string; onShowLines: (issue: Issue) => void }) {
  const [status, setStatus] = useState<StatusFilter>("open");
  const [environment, setEnvironment] = useState("all");
  const [sort, setSort] = useState<Sort>("last");
  const [input, setInput] = useState("");
  const [find, setFind] = useState("");
  useEffect(() => { const t = setTimeout(() => setFind(input.trim()), 300); return () => clearTimeout(t); }, [input]);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const query = `status=${status}&environment=${encodeURIComponent(environment)}&sort=${sort}&find=${encodeURIComponent(find)}`;

  const load = useCallback(async () => {
    const r = await api<Page>(`/api/control/hosting/apps/${appId}/issues?${query}`);
    if (!r.ok) { setError(errorText(r.error)); return; }
    setError(null); setPage(r.data);
  }, [appId, query]);
  useEffect(() => {
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { if (document.visibilityState !== "hidden") await load(); if (!stop) timer = setTimeout(loop, 30_000); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [load]);

  async function change(issue: Issue, to: Status) {
    setBusy(issue.id); setNote(null);
    const r = await api(`/api/control/hosting/apps/${appId}/issues`, { method: "POST", json: { issueId: issue.id, status: to } });
    setBusy(null);
    if (!r.ok) { setNote(errorText(r.error)); return; }
    setNote(to === "resolved" ? "Marked resolved. If the app prints it again, it reopens and you get an alert." : to === "ignored" ? "Ignored. It still counts here but never alerts." : "Reopened.");
    await load();
  }

  const counts = page?.counts;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="hosting-segment" role="group" aria-label="Status">
          {(["open", "resolved", "ignored", "all"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}>
              {s === "all" ? "All" : STATUS_LABEL[s]}{counts && s !== "all" ? <span className="hosting-issue-count">{n(counts[s])}</span> : null}
            </button>
          ))}
        </div>
        {page && page.environments.length > 1 && (
          <div className="hosting-segment" role="group" aria-label="Environment">
            <button type="button" aria-pressed={environment === "all"} onClick={() => setEnvironment("all")}>All</button>
            {page.environments.map((e) => <button key={e.id} type="button" aria-pressed={environment === e.id} onClick={() => setEnvironment(e.id)}>{e.name}</button>)}
          </div>
        )}
        <label className="hosting-field ml-auto flex items-center gap-2">Sort
          <select className="hosting-input hosting-input-inline" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="last">Last seen</option><option value="count">Most often</option><option value="first">Newest</option>
          </select>
        </label>
      </div>
      <input type="search" className="hosting-input mt-0" value={input} maxLength={120} onChange={(e) => setInput(e.target.value)} placeholder="Find errors containing every word, like: timeout orders" aria-label="Find errors" />
      {error && !page && <p className="text-sm text-zinc-300">{error}</p>}
      {!page && !error && <div className="hosting-card h-48 animate-pulse" aria-busy="true" aria-label="Loading errors" />}
      {page && (
        <>
          <p className="text-xs text-zinc-400" aria-live="polite">{page.sentence}</p>
          {note && <p className="text-sm text-zinc-200" role="status">{note}</p>}
          {!page.issues.length ? (
            <p className="cockpit-empty-line">{status === "open" && !find && environment === "all" ? "No open errors. When the app prints one, it shows up here within a minute." : "No errors match."}</p>
          ) : (
            <ul className="hosting-card hosting-issues" aria-label="Errors">
              {page.issues.map((i) => {
                const expanded = open === i.id;
                return (
                  <li key={i.id} data-status={i.status}>
                    <button type="button" className="hosting-issue-head" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : i.id)}>
                      <span className="hosting-issue-title hosting-mono">{i.title}</span>
                      <span className="hosting-issue-tags">
                        {i.status === "open" && i.statusAt && !i.statusBy ? <span className="hosting-pill" data-tone="new" title="It was marked resolved and the app printed it again">Came back</span>
                          : i.isNew && i.status === "open" && <span className="hosting-pill" data-tone="new">New</span>}
                        {i.status !== "open" && <span className="hosting-pill">{STATUS_LABEL[i.status]}</span>}
                        {i.environment && <span>{i.environment}</span>}
                      </span>
                      <span className="hosting-issue-stats">
                        <strong>{n(i.count)}</strong> {i.count === 1 ? "time" : "times"}
                        <span className="block text-xs text-zinc-400">{n(i.last24h)} in 24h</span>
                      </span>
                      <span className="hosting-issue-seen">
                        <span title={new Date(i.lastSeenAt).toLocaleString()}>Last {timeAgo(i.lastSeenAt)}{i.lastCommit ? <> in <span className="hosting-mono">{i.lastCommit}</span></> : null}</span>
                        <span className="block text-xs text-zinc-400" title={new Date(i.firstSeenAt).toLocaleString()}>First {timeAgo(i.firstSeenAt)}{i.firstCommit ? <> in <span className="hosting-mono">{i.firstCommit}</span></> : null}</span>
                      </span>
                    </button>
                    {expanded && (
                      <div className="hosting-issue-body">
                        <p className="hosting-eyebrow">First line seen</p>
                        <pre className="hosting-issue-sample hosting-mono">{i.sample}</pre>
                        {i.statusBy && i.statusAt && <p className="text-xs text-zinc-400">{STATUS_LABEL[i.status]} by {i.statusBy} {timeAgo(i.statusAt)}.</p>}
                        <div className="flex flex-wrap gap-2">
                          <button type="button" className="hosting-btn text-sm" onClick={() => onShowLines(i)}>Show lines</button>
                          {page.canTriage && i.status !== "resolved" && <button type="button" className="hosting-btn text-sm" disabled={busy === i.id} onClick={() => void change(i, "resolved")}>Resolve</button>}
                          {page.canTriage && i.status !== "ignored" && <button type="button" className="hosting-btn hosting-btn-quiet text-sm" disabled={busy === i.id} onClick={() => void change(i, "ignored")}>Ignore</button>}
                          {page.canTriage && i.status !== "open" && <button type="button" className="hosting-btn hosting-btn-quiet text-sm" disabled={busy === i.id} onClick={() => void change(i, "open")}>Reopen</button>}
                        </div>
                        <p className="text-xs text-zinc-400">Resolved errors reopen and alert if the app prints them again. Ignored errors keep counting but never alert. Lines are kept 3 days; an error nobody sees for 30 days is forgotten.</p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
