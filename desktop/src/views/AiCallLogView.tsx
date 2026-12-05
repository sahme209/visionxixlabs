import { reportedTokenText } from "../lib/aiUsageText";
import { SkeletonRows } from "../components/SkeletonRows";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ViewShell } from "../components/Primitives";
import { desktopClient } from "../lib/desktopClient";

/**
 * AI call log — Phase 531 desktop sibling.
 * Engineer-facing observability for every AI provider call.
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

const STATE_CLASS: Record<CircuitState, string> = {
  closed:    "bg-emerald-500/15 text-emerald-300 border-emerald-500/25",
  open:      "bg-rose-500/20 text-rose-200 border-rose-500/40",
  half_open: "bg-white/15 text-zinc-300 border-white/25",
};

const OUTCOME_CLASS: Record<string, string> = {
  ok:            "bg-emerald-500/15 text-emerald-300 border-emerald-500/25",
  error:         "bg-rose-500/15 text-rose-300 border-rose-500/25",
  timeout:       "bg-white/15 text-zinc-300 border-white/25",
  short_circuit: "bg-violet-500/15 text-violet-300 border-violet-500/25",
};

const ENGINE_LABEL: Record<string, string> = {
  council_voter:         "Council voter",
  council_rationale:     "Council rationale",
  triage_rationale:      "Triage rationale",
  remediation_rationale: "Remediation rationale",
  memory_summary:        "Memory summary",
  memory_chat:           "Memory chat",
  proactive_suggestion:  "Proactive suggestion",
  ad_hoc:                "Ad-hoc",
};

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

  const generation = useRef(0);
  function load() {
    const request = ++generation.current;
    const current = () => request === generation.current && revision === desktopClient.getContextRevision();
    setResp(null);
    setLoading(true);
    setNetworkError(null);
    void desktopClient.aiCallLog<LogData>({ take: 200, ...(engineFilter ? { engineName: engineFilter } : {}) })
      .then((result) => {
        if (!current()) return;
        if (result.ok) setResp({ ok: true, data: result.data });
        else setNetworkError(result.error === "desktop_session_required"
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
  const overallSuccessRate = useMemo(() => {
    if (!data) return 0;
    const provider = data.summary.ok + data.summary.error + data.summary.timeout;
    return provider === 0 ? 0 : Math.round((data.summary.ok / provider) * 100);
  }, [data]);
  const openCircuits = useMemo(
    () => data?.engines.filter((e) => e.state === "open" || e.state === "half_open") ?? [],
    [data],
  );

  const Heading = embedded ? "h2" : "h1";
  return (
    <Frame embedded={embedded}>
      <div>
        <Heading id="ai-call-log-title" className="text-xl font-bold tracking-tight">AI call log</Heading>
        <p className="text-sm text-zinc-500 mt-0.5">
          Every provider call · circuit breaker · p50/p95 latency · token usage{data ? ` · ${data.summary.total} calls · ${overallSuccessRate}% success` : ""}
        </p>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] font-mono text-zinc-500">Workspace-scoped</span>
        <FilterPill label="All engines" active={!engineFilter} onClick={() => setEngineFilter(null)} />
        {data?.engines.map((e) => (
          <FilterPill key={e.engineName} label={ENGINE_LABEL[e.engineName] ?? e.engineName} active={engineFilter === e.engineName} onClick={() => setEngineFilter(e.engineName)} />
        ))}
        <button
          type="button"
          onClick={load}
          className="ml-auto px-2.5 py-1 rounded-md border border-zinc-700/40 bg-zinc-900/40 text-[11px] font-mono text-zinc-300 hover:bg-zinc-800/60"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {data && (
        <div className="grid grid-cols-5 gap-2">
          <Stat label="Total" value={String(data.summary.total)} />
          <Stat label="Ok" value={String(data.summary.ok)} tone={data.summary.ok > 0 ? "emerald" : "zinc"} />
          <Stat label="Error" value={String(data.summary.error)} tone={data.summary.error > 0 ? "rose" : "zinc"} />
          <Stat label="Timeout" value={String(data.summary.timeout)} tone={data.summary.timeout > 0 ? "amber" : "zinc"} />
          <Stat label="Short-circuit" value={String(data.summary.shortCircuit)} tone={data.summary.shortCircuit > 0 ? "violet" : "zinc"} />
        </div>
      )}

      {openCircuits.length > 0 && (
        <div className="glass-card p-3 border border-rose-500/30">
          <p className="text-[12px] font-semibold text-rose-200 mb-1.5">
            ⚡ {openCircuits.length} circuit{openCircuits.length === 1 ? "" : "s"} tripped
          </p>
          <div className="flex flex-wrap gap-1.5">
            {openCircuits.map((e) => (
              <span key={e.engineName} className={`text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-sm border ${STATE_CLASS[e.state]}`}>
                {ENGINE_LABEL[e.engineName] ?? e.engineName} · {e.state}
              </span>
            ))}
          </div>
        </div>
      )}

      {loading && <div className="glass-card p-4"><SkeletonRows rows={5} label="Loading call log…" /></div>}
      {!loading && networkError && (
        <div className="glass-card p-4 text-sm text-rose-300 border border-rose-500/20">{networkError}</div>
      )}
      {!loading && errorBody?.error === "migration_pending" && (
        <div className="glass-card p-4 border border-white/30">
          <p className="text-sm font-semibold text-zinc-300 mb-1">Schema migration pending</p>
          <p className="text-xs text-zinc-400">{errorBody.hint}</p>
        </div>
      )}

      {data && data.engines.length > 0 && (
        <div className="space-y-2">
          <p className="text-[12px] font-semibold text-zinc-200">Per-engine breakdown</p>
          {data.engines.map((e) => <EngineBreakdownCard key={e.engineName} engine={e} />)}
        </div>
      )}

      {data && data.calls.length === 0 && (
        <div className="glass-card p-8 text-center text-sm text-zinc-400">
          No AI calls logged yet. Trigger any AGI engine to populate this surface.
        </div>
      )}

      {data && data.calls.length > 0 && (
        <div className="space-y-2">
          <p className="text-[12px] font-semibold text-zinc-200">Recent calls</p>
          <p className="text-xs text-zinc-500">Provider-reported counts only. Missing usage is not zero; tokens are not a bill or a measure of task quality.</p>
          <div className="glass-card overflow-x-auto">
            <table className="w-full text-[11.5px] font-mono">
              <thead>
                <tr className="border-b border-white/6">
                  <th className="text-left px-3 py-2 text-zinc-500 uppercase tracking-[0.18em] text-[10px]">When</th>
                  <th className="text-left px-3 py-2 text-zinc-500 uppercase tracking-[0.18em] text-[10px]">Engine</th>
                  <th className="text-left px-3 py-2 text-zinc-500 uppercase tracking-[0.18em] text-[10px]">Model</th>
                  <th className="text-left px-3 py-2 text-zinc-500 uppercase tracking-[0.18em] text-[10px]">Outcome</th>
                  <th className="text-right px-3 py-2 text-zinc-500 uppercase tracking-[0.18em] text-[10px]">Lat</th>
                  <th className="text-right px-3 py-2 text-zinc-500 uppercase tracking-[0.18em] text-[10px]">Input tokens</th>
                  <th className="text-right px-3 py-2 text-zinc-500 uppercase tracking-[0.18em] text-[10px]">Output tokens</th>
                  <th className="text-right px-3 py-2 text-zinc-500 uppercase tracking-[0.18em] text-[10px]">Total tokens</th>
                </tr>
              </thead>
              <tbody>
                {data.calls.map((c) => (
                  <tr key={c.id} className="border-b border-white/4 last:border-0">
                    <td className="px-3 py-1.5 text-zinc-300">{new Date(c.startedAtIso).toLocaleString()}</td>
                    <td className="px-3 py-1.5 text-zinc-200">{ENGINE_LABEL[c.engineName] ?? c.engineName}</td>
                    <td className="px-3 py-1.5 text-zinc-400">{c.model ?? "—"}</td>
                    <td className="px-3 py-1.5">
                      <span className={`px-1.5 py-0.5 rounded-sm border text-[10px] uppercase tracking-wider ${OUTCOME_CLASS[c.outcome] ?? OUTCOME_CLASS.error}`}>
                        {c.outcome}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-right text-zinc-300">{c.latencyMs}ms</td>
                    <td className="px-3 py-1.5 text-right text-zinc-400">{reportedTokenText(c.promptTokens) ?? "Not reported"}</td>
                    <td className="px-3 py-1.5 text-right text-zinc-400">{reportedTokenText(c.completionTokens) ?? "Not reported"}</td>
                    <td className="px-3 py-1.5 text-right text-zinc-400">{reportedTokenText(c.totalTokens) ?? "Not reported"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Frame>
  );
}

function EngineBreakdownCard({ engine }: { engine: EngineBreakdown }) {
  const successPct = Math.round(engine.stats.successRate * 100);
  return (
    <div className="glass-card p-3">
      <div className="flex items-center gap-2 mb-1.5 flex-wrap">
        <span className="text-[11.5px] font-semibold text-white">{ENGINE_LABEL[engine.engineName] ?? engine.engineName}</span>
        <span className={`text-[9.5px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-sm border ${STATE_CLASS[engine.state]}`}>
          circuit {engine.state}
        </span>
        <span className="text-[10px] font-mono text-zinc-500 ml-auto">window: {engine.stats.windowSize}</span>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-[10.5px] font-mono">
        <Inline label="Success" value={`${successPct}%`} tone={successPct >= 80 ? "emerald" : successPct >= 50 ? "amber" : "rose"} />
        <Inline label="p50" value={`${engine.stats.latencyP50Ms}ms`} />
        <Inline label="p95" value={`${engine.stats.latencyP95Ms}ms`} />
        <Inline label="Ok/Err/TO/SC" value={`${engine.stats.okCount}/${engine.stats.errorCount}/${engine.stats.timeoutCount}/${engine.stats.shortCircuitCount}`} />
        <Inline label="Prompt tok" value={String(engine.stats.promptTokensTotal)} />
        <Inline label="Compl tok" value={String(engine.stats.completionTokensTotal)} />
      </div>
    </div>
  );
}

function Inline({ label, value, tone = "zinc" }: { label: string; value: string; tone?: "emerald" | "amber" | "rose" | "zinc" }) {
  const cls = {
    emerald: "text-emerald-300",
    amber:   "text-zinc-300",
    rose:    "text-rose-300",
    zinc:    "text-zinc-200",
  }[tone];
  return (
    <div className="rounded-sm border border-zinc-700/40 bg-zinc-900/40 px-1.5 py-1">
      <p className="text-zinc-500 uppercase tracking-[0.18em] text-[8px]">{label}</p>
      <p className={`${cls} font-bold`}>{value}</p>
    </div>
  );
}

function FilterPill({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors ${
        active
          ? "border-violet-500/40 bg-violet-500/[0.14] text-violet-100"
          : "border-zinc-700/40 bg-zinc-900/40 text-zinc-300 hover:bg-zinc-800/60"
      }`}
    >
      {label}
    </button>
  );
}

function Stat({ label, value, tone = "zinc" }: { label: string; value: string; tone?: "emerald" | "amber" | "rose" | "violet" | "zinc" }) {
  const cls = {
    emerald: "border-emerald-500/20 text-emerald-200",
    amber:   "border-white/20 text-zinc-200",
    rose:    "border-rose-500/20 text-rose-200",
    violet:  "border-violet-500/20 text-violet-200",
    zinc:    "border-zinc-700/40 text-zinc-200",
  }[tone];
  return (
    <div className={`glass-card p-3 border ${cls}`}>
      <p className="text-[9px] font-mono uppercase tracking-wider opacity-70">{label}</p>
      <p className="text-lg font-bold mt-0.5">{value}</p>
    </div>
  );
}
