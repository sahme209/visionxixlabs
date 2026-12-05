import Link from "next/link";
import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { buildAiCallLogResponse, type AiCallLogRepo, type LogData } from "@/lib/releaseops/aiCallLogResponder";

export const dynamic = "force-dynamic";

const engineLabel = (name: string) => name.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
const tokens = (n: number | null) => (n === null ? "Not reported" : n.toLocaleString("en-US"));
const OUTCOME: Record<string, { label: string; tone: string }> = {
  ok: { label: "OK", tone: "text-emerald-300" },
  error: { label: "Failed", tone: "text-red-300" },
  timeout: { label: "Timed out", tone: "text-amber-300" },
  short_circuit: { label: "Paused", tone: "text-amber-300" },
};
/** Colour key for a success rate: green 95% and up, amber 80% and up, red below. */
const rateTone = (pct: number) => (pct >= 95 ? "text-emerald-300" : pct >= 80 ? "text-amber-300" : "text-red-300");
const STATE: Record<string, { label: string; tone: string }> = {
  closed: { label: "Healthy", tone: "bg-emerald-400" },
  half_open: { label: "Recovering", tone: "bg-amber-400" },
  open: { label: "Paused after errors", tone: "bg-red-400" },
};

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
  const providerCalls = data ? data.summary.ok + data.summary.error + data.summary.timeout : 0;
  const successPct = data && providerCalls > 0 ? Math.round((data.summary.ok / providerCalls) * 100) : null;
  const success = successPct === null ? "No calls yet" : `${successPct}%`;

  return (
    <div className="w-full min-w-0">
      <p className="text-xs text-zinc-500"><Link href="/control/ai-agents" className="hover:text-zinc-300">AI &amp; Agents</Link> / AI call log</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-[-0.045em]">AI call log</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Every AI provider call this workspace made: which engine asked, how long it took, tokens used and whether it worked. When an engine keeps failing, V19 pauses its calls for a short time and shows it here.</p>

      {!data ? <p role="alert" className="mt-6 text-sm text-amber-300">{r.body.ok ? "" : r.body.error === "migration_pending" ? "AI call history is unavailable while a service update is pending." : "The AI call log could not be read. Refresh to try again."}</p> : <>
        <dl aria-label="AI call summary" className="mt-6 grid gap-3 sm:grid-cols-4">
          {[["Calls", data.summary.total.toLocaleString("en-US"), ""], ["Succeeded", success, successPct === null ? "" : rateTone(successPct)], ["Errors and timeouts", (data.summary.error + data.summary.timeout).toLocaleString("en-US"), data.summary.error + data.summary.timeout > 0 ? "text-red-300" : ""], ["Paused calls", data.summary.shortCircuit.toLocaleString("en-US"), data.summary.shortCircuit > 0 ? "text-amber-300" : ""]].map(([label, value, tone]) => (
            <div key={label} className="rounded-xl border border-white/8 bg-[#111111] p-4"><dt className="text-xs text-zinc-500">{label}</dt><dd className={`mt-1 text-2xl tabular-nums ${tone || "text-zinc-100"}`}>{value}</dd></div>
          ))}
        </dl>

        <nav aria-label="Filter by engine" className="mt-6 flex flex-wrap gap-2 text-xs">
          <Link href="/control/ai-agents/calls" aria-current={!engineName ? "page" : undefined} className={`rounded-full px-3 py-1 ${!engineName ? "bg-white text-black" : "bg-white/5 text-zinc-300"}`}>All engines</Link>
          {engines.map((e) => <Link key={e.engineName} href={`/control/ai-agents/calls?engine=${encodeURIComponent(e.engineName)}`} aria-current={engineName === e.engineName ? "page" : undefined} className={`rounded-full px-3 py-1 ${engineName === e.engineName ? "bg-white text-black" : "bg-white/5 text-zinc-300"}`}>{engineLabel(e.engineName)}</Link>)}
        </nav>

        {data.engines.length > 0 && <section aria-labelledby="engines-heading" className="mt-6">
          <h2 id="engines-heading" className="text-base font-medium">Engines</h2>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-xs text-zinc-500"><tr><th className="py-2 font-normal">Engine</th><th className="font-normal">Health</th><th className="text-right font-normal">Success</th><th className="text-right font-normal">p50 / p95</th><th className="text-right font-normal">Tokens in / out</th></tr></thead>
            <tbody className="divide-y divide-white/[0.07]">{data.engines.map((e) => (
              <tr key={e.engineName}><td className="py-2">{engineLabel(e.engineName)}</td>
                <td><span aria-hidden="true" className={`mr-2 inline-block h-2 w-2 rounded-full ${STATE[e.state]?.tone ?? "bg-zinc-500"}`} />{STATE[e.state]?.label ?? e.state}</td>
                <td className={`text-right tabular-nums ${rateTone(Math.round(e.stats.successRate * 100))}`}>{Math.round(e.stats.successRate * 100)}%</td>
                <td className="text-right tabular-nums">{e.stats.latencyP50Ms} / {e.stats.latencyP95Ms} ms</td>
                <td className="text-right tabular-nums">{e.stats.promptTokensTotal.toLocaleString("en-US")} / {e.stats.completionTokensTotal.toLocaleString("en-US")}</td></tr>))}</tbody>
          </table>
        </section>}

        <section aria-labelledby="calls-heading" className="mt-8">
          <h2 id="calls-heading" className="text-base font-medium">Recent calls</h2>
          {data.calls.length === 0 ? <p className="mt-3 text-sm text-zinc-500">No AI calls recorded{engineName ? " for this engine" : ""} yet.</p> : (
            <table className="mt-3 w-full text-left text-sm">
              <thead className="text-xs text-zinc-500"><tr><th className="py-2 font-normal">When</th><th className="font-normal">Engine</th><th className="font-normal">Model</th><th className="font-normal">Outcome</th><th className="text-right font-normal">Time</th><th className="text-right font-normal">Input tokens</th><th className="text-right font-normal">Output tokens</th><th className="text-right font-normal">Total tokens</th></tr></thead>
              <tbody className="divide-y divide-white/[0.07]">{data.calls.map((c) => (
                <tr key={c.id}><td className="py-2 text-xs text-zinc-400"><time dateTime={c.startedAtIso}>{new Date(c.startedAtIso).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC</time></td>
                  <td>{engineLabel(c.engineName)}</td><td className="font-mono text-xs text-zinc-400">{c.model ?? "Unknown"}</td>
                  <td className={OUTCOME[c.outcome]?.tone ?? "text-zinc-300"}>{OUTCOME[c.outcome]?.label ?? c.outcome.replaceAll("_", " ")}{c.errorMessage && c.outcome !== "ok" && <span className="block max-w-56 truncate text-[11px] text-zinc-500" title={c.errorMessage}>{c.errorMessage}</span>}</td>
                  <td className="text-right tabular-nums">{c.latencyMs} ms</td><td className="text-right tabular-nums">{tokens(c.promptTokens)}</td><td className="text-right tabular-nums">{tokens(c.completionTokens)}</td><td className="text-right tabular-nums">{tokens(c.totalTokens)}</td></tr>))}</tbody>
            </table>)}
        </section>
      </>}
    </div>
  );
}
