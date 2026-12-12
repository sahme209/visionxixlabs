"use client";
/**
 * Live log viewer for one rollout: build output, rollout steps and the running app's output, oldest first.
 * Polls every 1.5 seconds while the rollout is in progress or live output is being followed, keeps the view pinned
 * to the newest line unless the reader scrolls up, and can download everything shown.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, RolloutPill } from "./hostingUi";

interface Line { id: string; stream: "build" | "deploy" | "app"; text: string; at: string }
interface LogsResponse { rollout: { id: string; status: string; reason: string | null; logTail: string | null; logsWatched: boolean }; lines: Line[] }
const TERMINAL = new Set(["healthy", "failed", "superseded", "removed", "cancelled"]);
const STREAMS = [["all", "All"], ["build", "Build"], ["deploy", "Deploy"], ["app", "App"]] as const;
const ERROR_RE = /\b(error|failed|fatal|panic|exception)\b/i;

export function LogViewer({ rolloutId, title, replaced = false, linkTab = "deployments" }: { rolloutId: string; title?: string; replaced?: boolean; linkTab?: "deployments" | "previews" }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [rollout, setRollout] = useState<LogsResponse["rollout"] | null>(null);
  const [filter, setFilter] = useState<(typeof STREAMS)[number][0]>("all");
  const [query, setQuery] = useState("");
  const [follow, setFollow] = useState(true);
  const [watchError, setWatchError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const after = useRef("0");
  const body = useRef<HTMLDivElement>(null);

  const poll = useCallback(async () => {
    const r = await api<LogsResponse>(`/api/control/hosting/rollouts/${rolloutId}/logs?after=${after.current}`);
    if (!r.ok) return false;
    setRollout(r.data.rollout);
    if (r.data.lines.length) {
      after.current = r.data.lines[r.data.lines.length - 1].id;
      setLines((prev) => [...prev, ...r.data.lines].slice(-20_000));
    }
    return !TERMINAL.has(r.data.rollout.status) || r.data.rollout.logsWatched;
  }, [rolloutId]);

  useEffect(() => {
    // Each rollout gets its own viewer (the parent keys it by rollout), so state starts empty here.
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { const again = await poll(); if (!stop) timer = setTimeout(loop, again ? 1500 : 8000); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [poll]);

  useEffect(() => { if (follow && body.current) body.current.scrollTop = body.current.scrollHeight; }, [lines, follow]);

  const shown = lines.filter((l) => (filter === "all" || l.stream === filter) && (!query || l.text.toLowerCase().includes(query.toLowerCase())));
  const download = () => {
    const blob = new Blob([lines.map((l) => `${l.at} [${l.stream}] ${l.text}`).join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `rollout-${rolloutId}.log`; a.click(); URL.revokeObjectURL(url);
  };
  async function watch() {
    setWatchError(null);
    const r = await api(`/api/control/hosting/rollouts/${rolloutId}/logs`, { method: "POST" });
    if (!r.ok) setWatchError(r.error === "not_running" ? "Live output is only available while this version is running." : "Live output couldn't start. Try again.");
    else void poll();
  }

  return (
    <div className="hosting-terminal">
      <div className="hosting-terminal-bar">
        {title && <p className="mr-2 text-xs text-zinc-300">{title}</p>}
        {rollout && (replaced && rollout.status === "healthy" ? <RolloutPill status="superseded" /> : <RolloutPill status={rollout.status} />)}
        <div className="hosting-segment ml-auto" role="group" aria-label="Which output">
          {STREAMS.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
        </div>
        <input className="hosting-input" placeholder="Search" aria-label="Search the log" value={query} onChange={(e) => setQuery(e.target.value)} />
        {rollout?.status === "healthy" && !replaced && <button type="button" className="hosting-btn text-xs" onClick={() => void watch()} disabled={rollout.logsWatched}>{rollout.logsWatched ? "Following live output" : "Follow live output (2 min)"}</button>}
        <button type="button" className="hosting-btn text-xs" onClick={() => { void navigator.clipboard?.writeText(`${window.location.origin}${window.location.pathname}?tab=${linkTab}&rollout=${encodeURIComponent(rolloutId)}`); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Link copied" : "Copy link"}</button>
        <button type="button" className="hosting-btn text-xs" onClick={download} disabled={lines.length === 0}>Download</button>
      </div>
      {watchError && <p className="px-3 pt-2 text-xs text-amber-200">{watchError}</p>}
      <div ref={body} className="hosting-terminal-body hosting-mono" role="log" aria-live="polite" aria-label="Rollout output" tabIndex={0}
        onScroll={(e) => { const el = e.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24); }}>
        {shown.length === 0 ? (
          <p className="px-4 text-zinc-500">{rollout && TERMINAL.has(rollout.status) ? (rollout.logTail ? "" : "No output was recorded.") : "Waiting for the server to start…"}</p>
        ) : shown.map((l, i) => (
          <div key={l.id} className="hosting-log-line" data-stream={l.stream} data-level={ERROR_RE.test(l.text) ? "error" : undefined}>
            <span className="n">{i + 1}</span><span className="s">{l.stream}</span><span>{l.text}</span>
          </div>
        ))}
        {shown.length === 0 && rollout?.logTail && <pre className="whitespace-pre-wrap px-4 text-zinc-300">{rollout.logTail}</pre>}
      </div>
      {rollout?.reason && <p className={`border-t border-white/[0.07] px-4 py-2 text-xs ${rollout.status === "failed" ? "text-red-200" : "text-zinc-400"}`}>{rollout.reason}</p>}
      {!follow && <button type="button" className="hosting-btn m-2 text-xs" onClick={() => setFollow(true)}>Jump to newest</button>}
    </div>
  );
}
