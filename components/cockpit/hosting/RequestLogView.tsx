"use client";
/**
 * V19 Hosting request logs on the Logs tab: every server error, client error and slow request the servers kept, and
 * a sample of the rest, newest first. Filters for environment, status and time, and one search box that takes a
 * status ("502", "5xx"), a method ("POST") or part of a path. Refreshes every 15 seconds while showing the newest.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { RuntimeAround } from "./RuntimeLogView";
import { api, errorText } from "./hostingUi";

type Range = "1h" | "24h" | "3d";
type Status = "all" | "5xx" | "4xx" | "slow";
interface Line { id: string; at: string; method: string; path: string; status: number; ms: number | null; bytes: number; kind: "error" | "client" | "slow" | "sample"; environment: string; slot: string }
interface Page { environments: Array<{ id: string; name: string }>; lines: Line[]; next: string | null; sentence: string }

const STATUS: Array<[Status, string]> = [["all", "All"], ["5xx", "Server errors"], ["4xx", "Client errors"], ["slow", "Slow"]];
const tone = (s: number) => (s >= 500 ? "bad" : s >= 400 ? "warn" : s >= 300 ? "idle" : "ok");
const dur = (ms: number | null) => (ms === null ? "—" : ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} s` : `${ms} ms`);
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

export function RequestLogView({ appId }: { appId: string }) {
  const [range, setRange] = useState<Range>("24h");
  const [status, setStatus] = useState<Status>("all");
  const [environment, setEnvironment] = useState("all");
  const [environments, setEnvironments] = useState<Page["environments"]>([]);
  const [input, setInput] = useState("");
  const [find, setFind] = useState("");
  useEffect(() => { const t = setTimeout(() => setFind(input.trim()), 300); return () => clearTimeout(t); }, [input]);
  const query = `range=${range}&status=${status}&environment=${encodeURIComponent(environment)}&find=${encodeURIComponent(find)}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {environments.length > 1 && (
          <div className="hosting-segment" role="group" aria-label="Environment">
            <button type="button" aria-pressed={environment === "all"} onClick={() => setEnvironment("all")}>All</button>
            {environments.map((e) => <button key={e.id} type="button" aria-pressed={environment === e.id} onClick={() => setEnvironment(e.id)}>{e.name}</button>)}
          </div>
        )}
        <div className="hosting-segment" role="group" aria-label="Status">
          {STATUS.map(([id, label]) => <button key={id} type="button" aria-pressed={status === id} onClick={() => setStatus(id)}>{label}</button>)}
        </div>
        <div className="hosting-segment ml-auto" role="group" aria-label="Time range">
          {(["1h", "24h", "3d"] as const).map((r) => <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>)}
        </div>
      </div>
      <input type="search" className="hosting-input mt-0" value={input} maxLength={120} onChange={(e) => setInput(e.target.value)} placeholder="Find by path, status (502, 5xx) or method (POST)" aria-label="Find requests by path, status or method" />
      {/* New filters start from the newest page again. */}
      <Results key={query} appId={appId} query={query} filtered={Boolean(find) || status !== "all"} onEnvironments={setEnvironments}
        onPath={setInput} onClear={() => { setInput(""); setStatus("all"); }} />
    </div>
  );
}

function Results({ appId, query, filtered, onEnvironments, onPath, onClear }: { appId: string; query: string; filtered: boolean; onEnvironments: (e: Page["environments"]) => void; onPath: (p: string) => void; onClear: () => void }) {
  const [page, setPage] = useState<Page | null>(null);
  const [older, setOlder] = useState<Line[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const olderCount = useRef(0);
  useEffect(() => { olderCount.current = older.length; }, [older.length]);

  const load = useCallback(async () => {
    const r = await api<Page>(`/api/control/hosting/apps/${appId}/requests?${query}`);
    if (!r.ok) { setError(errorText(r.error)); return; }
    setError(null); setPage(r.data); onEnvironments(r.data.environments);
    // Until older pages are loaded, "Show older" continues from the newest page; after that it keeps its place.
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
    const r = await api<Page>(`/api/control/hosting/apps/${appId}/requests?${query}&before=${next}`);
    setLoadingMore(false);
    if (!r.ok) { setError(errorText(r.error)); return; }
    setOlder((o) => [...o, ...r.data.lines]); setNext(r.data.next);
  }

  if (error && !page) return <p className="text-sm text-zinc-300">{error}</p>;
  if (!page) return <div className="hosting-card h-48 animate-pulse" aria-busy="true" aria-label="Loading requests" />;
  const lines = [...page.lines, ...older.filter((l) => !page.lines.some((p) => p.id === l.id))];
  return (
    <>
      <p className="text-xs text-zinc-400" aria-live="polite">{page.sentence} Paths have ids replaced and no query; no visitor address is kept.</p>
      {!lines.length ? <p className="cockpit-empty-line">No logged requests match. {filtered && <button type="button" className="text-zinc-200 underline underline-offset-2" onClick={onClear}>Clear the filters</button>}</p> : (
        <div className="hosting-card overflow-x-auto">
          <table className="hosting-table hosting-requests" aria-label="Request log">
            <colgroup><col className="w-[120px]" /><col className="w-[130px]" /><col /><col className="w-[84px]" /><col className="w-[96px]" /><col className="w-[80px]" /><col className="w-[92px]" /></colgroup>
            <thead><tr><th scope="col">Time</th><th scope="col">Environment</th><th scope="col">Request</th><th scope="col" className="num">Status</th><th scope="col" className="num">Duration</th><th scope="col" className="num">Size</th><th scope="col"><span className="sr-only">App output</span></th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <Fragment key={l.id}>
                <tr data-kind={l.kind} data-open={open === l.id ? "" : undefined}>
                  <td className="hosting-mono whitespace-nowrap text-zinc-400" title={new Date(l.at).toLocaleString()}>{new Date(l.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</td>
                  <td className="whitespace-nowrap text-zinc-400">{l.environment}</td>
                  <td className="hosting-mono max-w-0 truncate" title={`${l.method} ${l.path}`}>
                    <span className="text-zinc-500">{l.method}</span>{" "}
                    <button type="button" className="hosting-request-path" onClick={() => onPath(l.path)} title="Show only this path">{l.path}</button>
                    {l.kind === "sample" && <span className="hosting-request-sampled">sampled</span>}
                  </td>
                  <td className="num"><span className="hosting-request-status" data-tone={tone(l.status)}>{l.status}</span></td>
                  <td className="num hosting-mono" data-slow={l.ms !== null && l.ms >= 1000 ? "" : undefined}>{dur(l.ms)}</td>
                  <td className="num hosting-mono text-zinc-400">{size(l.bytes)}</td>
                  <td className="text-right">
                    <button type="button" className="hosting-request-output" aria-expanded={open === l.id} aria-controls={`out-${l.id}`} onClick={() => setOpen(open === l.id ? null : l.id)}>{open === l.id ? "Hide output" : "App output"}</button>
                  </td>
                </tr>
                {open === l.id && (
                  <tr className="hosting-request-around" id={`out-${l.id}`}><td colSpan={7}><RuntimeAround appId={appId} at={l.at} slot={l.slot} /></td></tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && <div className="flex justify-center"><button type="button" className="hosting-btn text-sm" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Show older requests"}</button></div>}
    </>
  );
}
