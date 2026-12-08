"use client";
/**
 * V19 Hosting runtime logs on the Logs tab: what each live app printed, newest first, with level, environment and
 * time filters and a search that needs every word. Up to 60 lines a minute per environment are kept (errors first,
 * secrets masked); a marker line says when more were left out. Refreshes every 15 seconds while showing the newest.
 * RuntimeAround shows the lines one environment printed within 30 seconds of a request, under that request.
 * Given an issue from Logs → Errors, it shows only that error's lines over the 3 days kept.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "./hostingUi";

type Range = "1h" | "24h" | "3d";
type Level = "all" | "error" | "warn";
interface Line { id: string; at: string; level: "error" | "warn" | "info" | "dropped"; text: string; copy: number; environment: string; commit: string | null }
interface Page { environments: Array<{ id: string; name: string }>; lines: Line[]; next: string | null; sentence: string }

const LEVELS: Array<[Level, string]> = [["all", "All"], ["error", "Errors"], ["warn", "Warnings and errors"]];
const LEVEL_LABEL: Record<Line["level"], string> = { error: "Error", warn: "Warning", info: "Info", dropped: "Left out" };
const clock = (at: string) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** One issue from Logs → Errors whose lines to show (its environment, the whole 3 days). */
export interface RuntimeIssueFilter { fingerprint: string; title: string; environmentId: string }

export function RuntimeLogView({ appId, issue, onClearIssue }: { appId: string; issue?: RuntimeIssueFilter | null; onClearIssue?: () => void }) {
  const [range, setRange] = useState<Range>(issue ? "3d" : "1h");
  const [level, setLevel] = useState<Level>("all");
  const [environment, setEnvironment] = useState(issue?.environmentId ?? "all");
  const [environments, setEnvironments] = useState<Page["environments"]>([]);
  const [input, setInput] = useState("");
  const [find, setFind] = useState("");
  useEffect(() => { const t = setTimeout(() => setFind(input.trim()), 300); return () => clearTimeout(t); }, [input]);
  const query = `range=${range}&level=${level}&environment=${encodeURIComponent(environment)}&find=${encodeURIComponent(find)}${issue ? `&issue=${issue.fingerprint}` : ""}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {environments.length > 1 && (
          <div className="hosting-segment" role="group" aria-label="Environment">
            <button type="button" aria-pressed={environment === "all"} onClick={() => setEnvironment("all")}>All</button>
            {environments.map((e) => <button key={e.id} type="button" aria-pressed={environment === e.id} onClick={() => setEnvironment(e.id)}>{e.name}</button>)}
          </div>
        )}
        <div className="hosting-segment" role="group" aria-label="Level">
          {LEVELS.map(([id, label]) => <button key={id} type="button" aria-pressed={level === id} onClick={() => setLevel(id)}>{label}</button>)}
        </div>
        <div className="hosting-segment ml-auto" role="group" aria-label="Time range">
          {(["1h", "24h", "3d"] as const).map((r) => <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>)}
        </div>
      </div>
      {issue && (
        <p className="hosting-issue-filter"><span>Only lines of the error <span className="hosting-mono">{issue.title}</span></span>
          {onClearIssue && <button type="button" className="text-zinc-300 underline underline-offset-2" onClick={onClearIssue}>Show all lines</button>}</p>
      )}
      <input type="search" className="hosting-input mt-0" value={input} maxLength={120} onChange={(e) => setInput(e.target.value)} placeholder="Find lines containing every word, like: timeout orders" aria-label="Find runtime log lines" />
      {/* New filters start from the newest page again. */}
      <Results key={query} appId={appId} query={query} filtered={Boolean(find) || level !== "all" || Boolean(issue)} onEnvironments={setEnvironments}
        onClear={() => { setInput(""); setLevel("all"); onClearIssue?.(); }} />
    </div>
  );
}

function Results({ appId, query, filtered, onEnvironments, onClear }: { appId: string; query: string; filtered: boolean; onEnvironments: (e: Page["environments"]) => void; onClear: () => void }) {
  const [page, setPage] = useState<Page | null>(null);
  const [older, setOlder] = useState<Line[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const olderCount = useRef(0);
  useEffect(() => { olderCount.current = older.length; }, [older.length]);

  const load = useCallback(async () => {
    const r = await api<Page>(`/api/control/hosting/apps/${appId}/runtime-logs?${query}`);
    if (!r.ok) { setError(errorText(r.error)); return; }
    setError(null); setPage(r.data); onEnvironments(r.data.environments);
    if (!olderCount.current) setNext(r.data.next);
  }, [appId, query, onEnvironments]);
  useEffect(() => {
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { if (document.visibilityState !== "hidden") await load(); if (!stop) timer = setTimeout(loop, 15_000); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [load]);

  async function loadMore() {
    if (!next) return;
    setLoadingMore(true);
    const r = await api<Page>(`/api/control/hosting/apps/${appId}/runtime-logs?${query}&before=${next}`);
    setLoadingMore(false);
    if (!r.ok) { setError(errorText(r.error)); return; }
    setOlder((o) => [...o, ...r.data.lines]); setNext(r.data.next);
  }

  if (error && !page) return <p className="text-sm text-zinc-300">{error}</p>;
  if (!page) return <div className="hosting-card h-48 animate-pulse" aria-busy="true" aria-label="Loading runtime logs" />;
  const lines = [...page.lines, ...older.filter((l) => !page.lines.some((p) => p.id === l.id))];
  return (
    <>
      <p className="text-xs text-zinc-400" aria-live="polite">{page.sentence} Values of the app&apos;s secrets and anything that looks like a password or token are masked before lines leave the server.</p>
      {!lines.length ? <p className="cockpit-empty-line">No lines match. {filtered && <button type="button" className="text-zinc-200 underline underline-offset-2" onClick={onClear}>Clear the filters</button>}</p> : (
        <div className="hosting-card overflow-x-auto"><RuntimeLines lines={lines} showEnvironment label="Runtime log" /></div>
      )}
      {next && <div className="flex justify-center"><button type="button" className="hosting-btn text-sm" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Show older lines"}</button></div>}
    </>
  );
}

function RuntimeLines({ lines, showEnvironment, label, focus }: { lines: Line[]; showEnvironment: boolean; label: string; focus?: number }) {
  // Around a request, the line printed closest to it is marked so the eye lands there first.
  let closest: string | null = null;
  if (focus !== undefined) {
    let best = Infinity;
    for (const l of lines) { const d = Math.abs(new Date(l.at).getTime() - focus); if (l.level !== "dropped" && d < best) { best = d; closest = l.id; } }
  }
  return (
    <ol className="hosting-runtime" aria-label={label}>
      {lines.map((l) => (
        <li key={l.id} data-level={l.level} data-closest={l.id === closest ? "" : undefined}>
          <time className="hosting-mono" dateTime={l.at} title={new Date(l.at).toLocaleString()}>{clock(l.at)}</time>
          <span className="hosting-runtime-level" data-level={l.level}>{LEVEL_LABEL[l.level]}</span>
          <span className="hosting-runtime-text hosting-mono">{l.text}</span>
          <span className="hosting-runtime-meta">
            {showEnvironment && l.environment && <span>{l.environment}</span>}
            {l.commit && <span className="hosting-mono" title="Release that printed it">{l.commit}</span>}
            {l.level !== "dropped" && l.copy > 1 && <span title="Which copy of the app printed it">copy {l.copy}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The lines one environment printed within 30 seconds of a request, oldest first, shown under that request. */
export function RuntimeAround({ appId, at, slot }: { appId: string; at: string; slot: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ms = new Date(at).getTime();
  useEffect(() => {
    let live = true;
    void api<Page>(`/api/control/hosting/apps/${appId}/runtime-logs?around=${ms}&slot=${encodeURIComponent(slot)}`).then((r) => {
      if (!live) return;
      if (r.ok) setPage(r.data); else setError(errorText(r.error));
    });
    return () => { live = false; };
  }, [appId, ms, slot]);
  if (error) return <p className="text-sm text-zinc-300">{error}</p>;
  if (!page) return <div className="h-12 animate-pulse" aria-busy="true" aria-label="Loading app output around this request" />;
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-400">{page.sentence}</p>
      {page.lines.length ? <RuntimeLines lines={[...page.lines].reverse()} showEnvironment={false} label="App output around this request" focus={ms} />
        : <p className="text-sm text-zinc-400">The app printed nothing in this environment within 30 seconds of this request.</p>}
    </div>
  );
}
