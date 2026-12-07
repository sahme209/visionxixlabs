import { reportedTokenText } from "../lib/aiUsageText";
import { SkeletonRows } from "../components/SkeletonRows";
import { Notice } from "../components/Notice";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ViewShell } from "../components/Primitives";
import { desktopClient } from "../lib/desktopClient";
import {
  aiEngineHealth,
  aiEngineLabel,
  aiLatencyText as ms,
  aiOutcome,
  aiRateTone,
  aiSuccessPct,
  type AiTone,
} from "../../../lib/ai/aiCallPresentation";

/**
 * AI call log (Settings → AI → AI calls). Same labels, colours and health words as the cockpit's
 * /control/ai-agents/calls page, from lib/ai/aiCallPresentation.ts, so the two never disagree.
 */

type CircuitState = "closed" | "open" | "half_open";

interface EngineStats {
  windowSize: number;
  okCount: number;
  errorCount: number;
  timeoutCount: number;
  shortCircuitCount: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  promptTokensTotal: number;
  completionTokensTotal: number;
  successRate: number;
}

interface EngineBreakdown {
  engineName: string;
  state: CircuitState;
  stats: EngineStats;
}

interface CallView {
  id: string;
  organizationId: string | null;
  engineName: string;
  model: string | null;
  outcome: string;
  errorMessage: string | null;
  latencyMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  startedAtIso: string;
}

interface LogData {
  generatedAt: string;
  calls: CallView[];
  engines: EngineBreakdown[];
  summary: {
    total: number;
    ok: number;
    error: number;
    timeout: number;
    shortCircuit: number;
    totalLatencyMs: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
  };
}

type Body = { ok: true; data: LogData } | { ok: false; error: string; hint?: string };

const RECENT_PREVIEW = 25;
const num = new Intl.NumberFormat("en-US");

const TONE_TEXT: Record<AiTone, string> = {
  green: "text-[color:var(--status-green)]",
  amber: "text-[color:var(--status-amber)]",
  red: "text-[color:var(--status-red)]",
  muted: "text-zinc-400",
};
const TONE_DOT: Record<AiTone, string> = {
  green: "bg-[color:var(--status-green)]",
  amber: "bg-[color:var(--status-amber)]",
  red: "bg-[color:var(--status-red)]",
  muted: "bg-zinc-600",
};

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** `embedded` renders inside Settings → AI → AI calls without its own page frame. */
export function AiCallLogView({ embedded = false }: { embedded?: boolean } = {}) {
  const revision = useSyncExternalStore(desktopClient.subscribeContext, desktopClient.getContextRevision, desktopClient.getContextRevision);
  return <ScopedAiCallLog key={revision} revision={revision} embedded={embedded} />;
}

function Frame({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  return embedded ? <section aria-labelledby="ai-call-log-title" className="space-y-6">{children}</section> : <ViewShell>{children}</ViewShell>;
}

function ScopedAiCallLog({ revision, embedded }: { revision: number; embedded: boolean }) {
  const [resp, setResp] = useState<Body | null>(null);
  const [loading, setLoading] = useState(true);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [engineFilter, setEngineFilter] = useState<string | null>(null);
  // Engine names from the last unfiltered load, so the other engines stay pickable while one is selected.
  const [allEngines, setAllEngines] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);

  const generation = useRef(0);
  function load() {
    const request = ++generation.current;
    const current = () => request === generation.current && revision === desktopClient.getContextRevision();
    const filter = engineFilter;
    setResp(null);
    setLoading(true);
    setNetworkError(null);
    setShowAll(false);
    void desktopClient.aiCallLog<LogData>({ take: 200, ...(filter ? { engineName: filter } : {}) })
      .then((result) => {
        if (!current()) return;
        if (result.ok) {
          setResp({ ok: true, data: result.data });
          if (!filter) setAllEngines(result.data.engines.map((e) => e.engineName));
        } else setNetworkError(result.error === "desktop_session_required"
          ? "Sign in to your workspace again to view AI call history."
          : result.error === "migration_pending"
            ? "AI call history is temporarily unavailable while a service update is pending."
            : "AI call log could not be loaded. Refresh to try again.");
      })
      .catch(() => { if (current()) setNetworkError("AI call log could not be loaded."); })
      .finally(() => { if (current()) setLoading(false); });
  }
  useEffect(() => { load(); return () => { generation.current++; }; }, [engineFilter]);

  const data = resp?.ok ? resp.data : null;
  const errorBody = resp && !resp.ok ? resp : null;
  const successPct = data ? aiSuccessPct(data.summary) : null;
  const unhealthy = useMemo(() => data?.engines.filter((e) => e.state !== "closed") ?? [], [data]);
  const engineChoices = useMemo(() => {
    const names = new Set(allEngines);
    if (engineFilter) names.add(engineFilter);
    data?.engines.forEach((e) => names.add(e.engineName));
    return [...names].sort((a, b) => aiEngineLabel(a).localeCompare(aiEngineLabel(b)));
  }, [allEngines, engineFilter, data]);
  const calls = data ? (showAll ? data.calls : data.calls.slice(0, RECENT_PREVIEW)) : [];

  const Heading = embedded ? "h2" : "h1";
  return (
    <Frame embedded={embedded}>
      <div>
        <Heading id="ai-call-log-title" className="text-xl font-semibold tracking-tight">AI call log</Heading>
        <p className="text-sm text-zinc-400 mt-0.5">
          Every call V19 made to an AI model for this workspace: which feature asked, which model answered, how long it took and the tokens the provider reported.
        </p>
      </div>

      <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Filter by feature">
        <FilterPill label="All features" active={!engineFilter} onClick={() => setEngineFilter(null)} />
        {engineChoices.map((name) => (
          <FilterPill key={name} label={aiEngineLabel(name)} active={engineFilter === name} onClick={() => setEngineFilter(name)} />
        ))}
        <button
          type="button"
          onClick={load}
          className="ml-auto px-3 py-1.5 rounded-md border border-zinc-700/60 bg-zinc-900/40 text-xs font-medium text-zinc-200 hover:bg-zinc-800/60"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {data && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat label="Calls" value={num.format(data.summary.total)} tone={data.summary.total > 0 ? "blue" : "muted"}>
            {data.summary.total > 0 && (
              <span className="ai-call-mix" aria-hidden="true" title="Succeeded, failed, timed out and paused calls">
                {([["ok", data.summary.ok], ["error", data.summary.error], ["timeout", data.summary.timeout], ["paused", data.summary.shortCircuit]] as const)
                  .filter(([, n]) => n > 0)
                  .map(([part, n]) => <i key={part} data-part={part} style={{ flexGrow: n }} />)}
              </span>
            )}
          </Stat>
          <Stat
            label="Succeeded"
            value={successPct === null ? "No calls yet" : `${successPct}%`}
            note={successPct === null ? undefined : `${num.format(data.summary.ok)} of ${num.format(data.summary.ok + data.summary.error + data.summary.timeout)}`}
            tone={successPct === null ? "muted" : aiRateTone(successPct)}
            share={successPct === null ? undefined : successPct / 100}
          />
          <Stat
            label="Errors and timeouts"
            value={num.format(data.summary.error + data.summary.timeout)}
            note={data.summary.timeout > 0 ? `${num.format(data.summary.timeout)} timed out` : undefined}
            tone={data.summary.error + data.summary.timeout > 0 ? "red" : "muted"}
            share={data.summary.total > 0 ? (data.summary.error + data.summary.timeout) / data.summary.total : undefined}
          />
          <Stat
            label="Paused calls"
            value={num.format(data.summary.shortCircuit)}
            note="Skipped while a feature recovered"
            tone={data.summary.shortCircuit > 0 ? "amber" : "muted"}
            share={data.summary.total > 0 ? data.summary.shortCircuit / data.summary.total : undefined}
          />
        </div>
      )}

      {unhealthy.length > 0 && (
        <div className="rounded-lg border border-zinc-700/60 bg-zinc-900/40 px-4 py-3">
          <p className="text-sm font-medium text-zinc-100">
            {unhealthy.length === 1 ? "1 feature is" : `${unhealthy.length} features are`} not calling AI normally right now
          </p>
          <ul className="mt-1.5 space-y-1">
            {unhealthy.map((e) => {
              const health = aiEngineHealth(e.state);
              return (
                <li key={e.engineName} className="flex items-center gap-2 text-xs text-zinc-300">
                  <span aria-hidden className={`h-2 w-2 rounded-full ${TONE_DOT[health.tone]}`} />
                  <span className="font-medium text-zinc-100">{aiEngineLabel(e.engineName)}</span>
                  <span className={TONE_TEXT[health.tone]}>{health.label}.</span>
                  <span className="text-zinc-400">{health.explain}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {loading && <div className="glass-card p-4"><SkeletonRows rows={5} label="Loading call log…" /></div>}
      {!loading && networkError && <Notice tone="warning" onRetry={() => load()}>{networkError}</Notice>}
      {!loading && errorBody?.error === "migration_pending" && (
        <div className="rounded-lg border border-zinc-700/60 bg-zinc-900/40 px-4 py-3">
          <p className="text-sm font-medium text-zinc-200 mb-1">Service update pending</p>
          <p className="text-xs text-zinc-400">{errorBody.hint}</p>
        </div>
      )}

      {data && data.engines.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-zinc-100">By feature</h3>
          <div className="glass-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/6 text-zinc-400">
                  <th className="text-left font-medium px-3 py-2">Feature</th>
                  <th className="text-left font-medium px-3 py-2">Health</th>
                  <th className="text-right font-medium px-3 py-2">Success</th>
                  <th className="text-right font-medium px-3 py-2">Typical / slow</th>
                  <th className="text-right font-medium px-3 py-2">Tokens in / out</th>
                </tr>
              </thead>
              <tbody>
                {data.engines.map((e) => {
                  const health = aiEngineHealth(e.state);
                  const tried = e.stats.okCount + e.stats.errorCount + e.stats.timeoutCount;
                  const pct = tried === 0 ? null : Math.round(e.stats.successRate * 100);
                  return (
                    <tr key={e.engineName} className="border-b border-white/4 last:border-0">
                      <td className="px-3 py-2 text-zinc-100 font-medium">{aiEngineLabel(e.engineName)}</td>
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1.5" title={health.explain}>
                          <span aria-hidden className={`h-2 w-2 rounded-full ${TONE_DOT[health.tone]}`} />
                          <span className={health.tone === "green" ? "text-zinc-200" : TONE_TEXT[health.tone]}>{health.label}</span>
                        </span>
                      </td>
                      <td className={`px-3 py-2 text-right tabular-nums ${pct === null ? "text-zinc-500" : TONE_TEXT[aiRateTone(pct)]}`}>
                        {pct === null ? "No calls" : `${pct}%`}
                        {pct !== null && <span className="text-zinc-500"> · {num.format(e.stats.okCount)} of {num.format(tried)}</span>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-zinc-300">{ms(e.stats.latencyP50Ms)} / {ms(e.stats.latencyP95Ms)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-zinc-300">{num.format(e.stats.promptTokensTotal)} / {num.format(e.stats.completionTokensTotal)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-zinc-500">Typical is the median call time and slow is the 95th percentile, over each feature's most recent calls.</p>
        </div>
      )}

      {data && data.calls.length === 0 && (
        <div className="glass-card p-8 text-center">
          <p className="text-sm font-medium text-zinc-200">No AI calls yet{engineFilter ? ` for ${aiEngineLabel(engineFilter)}` : ""}</p>
          <p className="text-xs text-zinc-400 mt-1">Calls appear here as soon as the agent, a release review or any other AI feature runs in this workspace.</p>
        </div>
      )}

      {data && data.calls.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-sm font-semibold text-zinc-100">Recent calls</h3>
            <p className="text-xs text-zinc-500">Tokens are what the provider reported. Missing usage is not zero.</p>
          </div>
          <div className="glass-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/6 text-zinc-400">
                  <th className="text-left font-medium px-3 py-2">When</th>
                  <th className="text-left font-medium px-3 py-2">Feature</th>
                  <th className="text-left font-medium px-3 py-2">Model</th>
                  <th className="text-left font-medium px-3 py-2">Outcome</th>
                  <th className="text-right font-medium px-3 py-2">Time</th>
                  <th className="text-right font-medium px-3 py-2">Input tokens</th>
                  <th className="text-right font-medium px-3 py-2">Output tokens</th>
                  <th className="text-right font-medium px-3 py-2">Total tokens</th>
                </tr>
              </thead>
              <tbody>
                {calls.map((c) => {
                  const outcome = aiOutcome(c.outcome);
                  return (
                    <tr key={c.id} className="border-b border-white/4 last:border-0 align-top">
                      <td className="px-3 py-2 text-zinc-300 whitespace-nowrap">
                        <time dateTime={c.startedAtIso} title={new Date(c.startedAtIso).toLocaleString()}>{when(c.startedAtIso)}</time>
                      </td>
                      <td className="px-3 py-2 text-zinc-100">{aiEngineLabel(c.engineName)}</td>
                      <td className="px-3 py-2 text-zinc-400 font-mono text-[12px]">{c.model ?? "Not reported"}</td>
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden className={`h-2 w-2 rounded-full ${TONE_DOT[outcome.tone]}`} />
                          <span className={outcome.tone === "green" ? "text-zinc-200" : TONE_TEXT[outcome.tone]}>{outcome.label}</span>
                        </span>
                        {c.outcome !== "ok" && c.errorMessage && (
                          <p className="mt-0.5 max-w-[36ch] text-[12px] text-zinc-500 break-words">{c.errorMessage}</p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-zinc-300">{ms(c.latencyMs)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-zinc-400">{reportedTokenText(c.promptTokens) ?? "Not reported"}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-zinc-400">{reportedTokenText(c.completionTokens) ?? "Not reported"}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-zinc-400">{reportedTokenText(c.totalTokens) ?? "Not reported"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.calls.length > RECENT_PREVIEW && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="text-xs font-medium text-zinc-300 hover:text-zinc-100 underline-offset-2 hover:underline"
            >
              {showAll ? `Show the latest ${RECENT_PREVIEW}` : `Show all ${num.format(data.calls.length)} calls`}
            </button>
          )}
        </div>
      )}
    </Frame>
  );
}

function FilterPill({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors ${
        active
          ? "border-zinc-300/60 bg-zinc-100 text-zinc-900"
          : "border-zinc-700/60 bg-zinc-900/40 text-zinc-300 hover:bg-zinc-800/60"
      }`}
    >
      {label}
    </button>
  );
}

function Stat({ label, value, note, tone, share, children }: { label: string; value: string; note?: string; tone: "blue" | AiTone; share?: number; children?: ReactNode }) {
  return (
    <dl className="studio-stat glass-card px-4 py-3 text-zinc-100" data-tone={tone}>
      <dt className="text-xs text-zinc-400">{label}</dt>
      <dd className="mt-1">
        <span className="block text-xl font-semibold tabular-nums">{value}</span>
        {note && <span className="block text-[12px] font-normal text-zinc-500 mt-0.5">{note}</span>}
        {children}
        {share !== undefined && (
          <span className="ai-call-share" aria-hidden="true">
            {share > 0 && <i style={{ width: `${Math.min(100, share * 100)}%` }} />}
          </span>
        )}
      </dd>
    </dl>
  );
}
