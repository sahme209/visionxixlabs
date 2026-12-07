import Link from "next/link";
import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { aiEngineHealth, aiEngineLabel as engineLabel, aiLatencyText, aiOutcome, aiRateTone, aiSuccessPct, type AiTone } from "@/lib/ai/aiCallPresentation";
import { buildAiCallLogResponse, type AiCallLogRepo, type LogData } from "@/lib/releaseops/aiCallLogResponder";

export const dynamic = "force-dynamic";

const tokens = (n: number | null) => (n === null ? "Not reported" : n.toLocaleString("en-US"));
const TONE_TEXT: Record<AiTone, string> = { green: "text-emerald-300", amber: "text-amber-300", red: "text-red-300", muted: "text-zinc-400" };
const TONE_DOT: Record<AiTone, string> = { green: "bg-emerald-400", amber: "bg-amber-400", red: "bg-red-400", muted: "bg-zinc-500" };

/**
 * AI call log in the cockpit: every AI provider call this workspace made, with per-engine health
 * (circuit state, p50/p95 latency, tokens, success rate). Same data as desktop Settings → AI → AI calls.
 */
export default async function AiCallsPage({ searchParams }: { searchParams: Promise<{ engine?: string }> }) {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/ai-agents/calls");
  const { engine } = await searchParams;
  const engineName = typeof engine === "string" && /^[a-z0-9_]{1,64}$/.test(engine) ? engine : undefined;
  const repo = prisma as unknown as AiCallLogRepo;
  const organizationId = String(context.organizationId);
  // The engine list always comes from every call, so a filtered view can still switch to another engine.
  const [r, all] = await Promise.all([
    buildAiCallLogResponse(repo, { organizationId, take: 200, ...(engineName ? { engineName } : {}) }),
    engineName ? buildAiCallLogResponse(repo, { organizationId, take: 200 }) : null,
  ]);
  const data: LogData | null = r.body.ok ? r.body.data : null;
  const engines = (all ? (all.body.ok ? all.body.data.engines : data?.engines) : data?.engines) ?? [];
  const successPct = data ? aiSuccessPct(data.summary) : null;
  const rateTone = (pct: number) => TONE_TEXT[aiRateTone(pct)];
  const success = successPct === null ? "No calls yet" : `${successPct}%`;

  return (
    <div className="w-full min-w-0">
      <p className="text-xs text-zinc-500"><Link href="/control/ai-agents" className="hover:text-zinc-300">AI &amp; Agents</Link> / AI call log</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-[-0.045em]">AI call log</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Every call V19 made to an AI model for this workspace: which feature asked, which model answered, how long it took and the tokens the provider reported. When a feature keeps failing, V19 pauses its calls for a short time and shows it here.</p>

      {!data ? <div role="alert" className="cockpit-notice mt-6"><p>{r.body.ok ? "" : r.body.error === "migration_pending" ? "AI call history is unavailable while a service update is pending." : "The AI call log could not be read. Refresh to try again."}</p><Link href="/control/ai-agents/calls" className="cockpit-btn cockpit-btn-sm">Try again</Link></div> : <>
        <dl aria-label="AI call summary" className="mt-6 grid gap-3 sm:grid-cols-4">
          {([
            ["Calls", data.summary.total.toLocaleString("en-US"), data.summary.total > 0 ? "blue" : "", "", null],
            ["Succeeded", success, successPct === null ? "" : aiRateTone(successPct), successPct === null ? "" : `${data.summary.ok.toLocaleString("en-US")} of ${(data.summary.ok + data.summary.error + data.summary.timeout).toLocaleString("en-US")}`, successPct === null ? null : successPct / 100],
            ["Errors and timeouts", (data.summary.error + data.summary.timeout).toLocaleString("en-US"), data.summary.error + data.summary.timeout > 0 ? "red" : "", data.summary.timeout > 0 ? `${data.summary.timeout.toLocaleString("en-US")} timed out` : "None in these calls", data.summary.total > 0 ? (data.summary.error + data.summary.timeout) / data.summary.total : null],
            ["Paused calls", data.summary.shortCircuit.toLocaleString("en-US"), data.summary.shortCircuit > 0 ? "amber" : "", "Skipped while a feature recovered", data.summary.total > 0 ? data.summary.shortCircuit / data.summary.total : null],
          ] as const).map(([label, value, tone, note, share]) => (
            <div key={label} className="cockpit-card cockpit-call-card">
              <dt className="text-xs text-zinc-400"><span aria-hidden="true" className="cockpit-state-dot" data-tone={tone || undefined} />{label}</dt>
              <dd className="mt-1 text-2xl tabular-nums text-zinc-100">{value}</dd>
              {note && <dd className="mt-1 text-xs text-zinc-500">{note}</dd>}
              {label === "Calls" && data.summary.total > 0 && (
                <dd className="cockpit-call-mix" aria-hidden="true" title="Succeeded, failed, timed out and paused calls">
                  {([["ok", data.summary.ok], ["error", data.summary.error], ["timeout", data.summary.timeout], ["paused", data.summary.shortCircuit]] as const).filter(([, n]) => n > 0).map(([part, n]) => <i key={part} data-part={part} style={{ flexGrow: n }} />)}
                </dd>
              )}
              {share !== null && <dd className="cockpit-call-share" data-tone={tone || undefined} aria-hidden="true">{share > 0 && <i style={{ width: `${Math.min(100, share * 100)}%` }} />}</dd>}
            </div>
          ))}
        </dl>

        <nav aria-label="Filter by feature" className="mt-6 flex flex-wrap gap-2 text-xs">
          <Link href="/control/ai-agents/calls" aria-current={!engineName ? "page" : undefined} className={`rounded-full px-3 py-1 ${!engineName ? "bg-white text-black" : "bg-white/5 text-zinc-300"}`}>All features</Link>
          {engines.map((e) => <Link key={e.engineName} href={`/control/ai-agents/calls?engine=${encodeURIComponent(e.engineName)}`} aria-current={engineName === e.engineName ? "page" : undefined} className={`rounded-full px-3 py-1 ${engineName === e.engineName ? "bg-white text-black" : "bg-white/5 text-zinc-300"}`}>{engineLabel(e.engineName)}</Link>)}
        </nav>

        {data.engines.length > 0 && <section aria-labelledby="engines-heading" className="mt-6">
          <h2 id="engines-heading" className="text-base font-medium">By feature</h2>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-xs text-zinc-500"><tr><th className="py-2 font-normal">Feature</th><th className="font-normal">Health</th><th className="text-right font-normal">Success</th><th className="text-right font-normal">Typical / slow</th><th className="text-right font-normal">Tokens in / out</th></tr></thead>
            <tbody className="divide-y divide-white/[0.07]">{data.engines.map((e) => (
              <tr key={e.engineName}><td className="py-2">{engineLabel(e.engineName)}</td>
                <td title={aiEngineHealth(e.state).explain}><span aria-hidden="true" className={`mr-2 inline-block h-2 w-2 rounded-full ${TONE_DOT[aiEngineHealth(e.state).tone]}`} />{aiEngineHealth(e.state).label}</td>
                {e.stats.okCount + e.stats.errorCount + e.stats.timeoutCount === 0
                  ? <td className="text-right text-zinc-500">No calls</td>
                  : <td className={`text-right tabular-nums ${rateTone(Math.round(e.stats.successRate * 100))}`}>{Math.round(e.stats.successRate * 100)}%</td>}
                <td className="text-right tabular-nums">{aiLatencyText(e.stats.latencyP50Ms)} / {aiLatencyText(e.stats.latencyP95Ms)}</td>
                <td className="text-right tabular-nums">{e.stats.promptTokensTotal.toLocaleString("en-US")} / {e.stats.completionTokensTotal.toLocaleString("en-US")}</td></tr>))}</tbody>
          </table>
        </section>}

        <section aria-labelledby="calls-heading" className="mt-8">
          <h2 id="calls-heading" className="text-base font-medium">Recent calls</h2>
          {data.calls.length === 0 ? <p className="mt-3 text-sm text-zinc-500">No AI calls recorded{engineName ? " for this feature" : ""} yet.</p> : (
            <table className="mt-3 w-full text-left text-sm">
              <thead className="text-xs text-zinc-500"><tr><th className="py-2 font-normal">When</th><th className="font-normal">Feature</th><th className="font-normal">Model</th><th className="font-normal">Outcome</th><th className="text-right font-normal">Time</th><th className="text-right font-normal">Input tokens</th><th className="text-right font-normal">Output tokens</th><th className="text-right font-normal">Total tokens</th></tr></thead>
              <tbody className="divide-y divide-white/[0.07]">{data.calls.map((c) => (
                <tr key={c.id}><td className="py-2 text-xs text-zinc-400"><time dateTime={c.startedAtIso}>{new Date(c.startedAtIso).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC</time></td>
                  <td>{engineLabel(c.engineName)}</td><td className="font-mono text-xs text-zinc-400">{c.model ?? "Not reported"}</td>
                  <td><span aria-hidden="true" className="cockpit-state-dot" data-tone={aiOutcome(c.outcome).tone === "muted" ? undefined : aiOutcome(c.outcome).tone} />{aiOutcome(c.outcome).label}{c.errorMessage && c.outcome !== "ok" && <span className="block max-w-56 truncate text-[12px] text-zinc-500" title={c.errorMessage}>{c.errorMessage}</span>}</td>
                  <td className="text-right tabular-nums">{aiLatencyText(c.latencyMs)}</td><td className="text-right tabular-nums">{tokens(c.promptTokens)}</td><td className="text-right tabular-nums">{tokens(c.completionTokens)}</td><td className="text-right tabular-nums">{tokens(c.totalTokens)}</td></tr>))}</tbody>
            </table>)}
        </section>
      </>}
    </div>
  );
}
