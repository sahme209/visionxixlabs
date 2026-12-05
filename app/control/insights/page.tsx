import { redirect } from "next/navigation";
import Link from "next/link";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { OUTCOME_ROW_LIMIT, OUTCOME_WINDOW_DAYS, summarizeDeploymentOutcomes, type ExecutionOutcomeRow } from "@/lib/releaseops/deploymentOutcomeSummary";
import { incidentRecoveryMetrics } from "@/lib/desktop/incidentRecoveryMetrics";
import { checkEvidenceCoverage } from "@/lib/releaseops/checkEvidenceCoverage";
import { changeFailureRate } from "@/lib/releaseops/changeFailureRate";
import { readStabilityWarning, type StabilityRepo } from "@/lib/releaseops/stabilityWarning";
import { summarizeGateRefusals } from "@/lib/releaseops/gateRefusalSummary";
import { summarizeFreezeHistory } from "@/lib/releaseops/freezeHistory";
import { SectionTabs } from "@/components/cockpit/SectionTabs";
import { DailyOutcomeBars } from "@/components/cockpit/DailyOutcomeBars";
import { EvidenceSchedulesPanel } from "@/components/cockpit/EvidenceSchedulesPanel";
import { AuditorRoomPanel } from "@/components/cockpit/AuditorRoomPanel";
import { paidAddOnsLive } from "@/lib/billing/paidAddOns";
import { summarizeAiCostByTask } from "@/lib/billing/aiCostByTask";
import { summarizeAgentActivity } from "@/lib/agentGateway/agentActivitySummary";
import { readDeliveryByRepository } from "@/lib/releaseops/deliveryByRepositoryRead";
import { readSloHealth } from "@/lib/slo/sloHealth";

const SLO_VERDICT = { healthy: "Healthy", burning_fast: "Burning faster than the budget allows", exhausted: "Budget spent", no_data: "No samples yet", unavailable: "Samples could not be read" } as const;
const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
export const dynamic = "force-dynamic";

const INCIDENT_WINDOW_DAYS = 90;
const INCIDENT_ROW_LIMIT = 2000;

interface InsightsRepo {
  deploymentExecution: {
    findMany(args: { where: { organizationId: string; createdAt: { gte: Date } }; orderBy: { createdAt: "desc" }; take: number; select: { status: true; conclusion: true; createdAt: true; completedAt: true } }): Promise<ExecutionOutcomeRow[]>;
    count(args: { where: { organizationId: string; createdAt: { gte: Date; lt: Date } } }): Promise<number>;
  };
  deploymentIncident: {
    findMany(args: { where: { organizationId: string; reportedAt: { gte: Date } }; orderBy: { reportedAt: "desc" }; take: number; select: { status: true; reportedAt: true; mitigatedAt: true; resolvedAt: true } }): Promise<Array<{ status: string; reportedAt: Date; mitigatedAt: Date | null; resolvedAt: Date | null }>>;
  };
}

function duration(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}


function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="rounded-xl border border-white/8 bg-[#111111] p-4"><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-2 text-2xl tabular-nums text-zinc-100">{value}</dd>{note && <dd className="mt-1 text-[12px] text-zinc-400">{note}</dd>}</div>;
}

export default async function InsightsPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/insights");
  const organizationId = String(context.organizationId);
  const repo = prisma as unknown as InsightsRepo;
  const now = new Date();
  const since = new Date(now.getTime() - OUTCOME_WINDOW_DAYS * 86_400_000);
  const incidentSince = new Date(now.getTime() - INCIDENT_WINDOW_DAYS * 86_400_000);
  const [runs, previous, incidents] = await Promise.all([
    repo.deploymentExecution.findMany({ where: { organizationId, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: OUTCOME_ROW_LIMIT + 1, select: { status: true, conclusion: true, createdAt: true, completedAt: true } }).catch(() => null),
    repo.deploymentExecution.count({ where: { organizationId, createdAt: { gte: new Date(since.getTime() - OUTCOME_WINDOW_DAYS * 86_400_000), lt: since } } }).catch(() => null),
    repo.deploymentIncident.findMany({ where: { organizationId, reportedAt: { gte: incidentSince } }, orderBy: { reportedAt: "desc" }, take: INCIDENT_ROW_LIMIT + 1, select: { status: true, reportedAt: true, mitigatedAt: true, resolvedAt: true } }).catch(() => null),
  ]);
  const outcome = runs ? summarizeDeploymentOutcomes(runs.slice(0, OUTCOME_ROW_LIMIT), runs.length > OUTCOME_ROW_LIMIT, now, previous) : null;
  const recovery = incidents ? incidentRecoveryMetrics(incidents.slice(0, INCIDENT_ROW_LIMIT).map((i) => ({ status: i.status, reportedAt: i.reportedAt.toISOString(), mitigatedAt: i.mitigatedAt?.toISOString() ?? null, resolvedAt: i.resolvedAt?.toISOString() ?? null }))) : null;
  // Change failure rate from recorded releases over the incident window; optional, so a read failure hides only this section.
  const changes = await (async () => {
    const releases = await prisma.release.findMany({ where: { organizationId, actualDeployEnd: { gte: incidentSince } }, take: 2000, select: { id: true, status: true, actualDeployEnd: true } });
    const ids = releases.map((r) => r.id);
    const withIncidents = ids.length ? await prisma.deploymentIncident.findMany({ where: { organizationId, releaseId: { in: ids } }, take: 5000, select: { releaseId: true } }) : [];
    return changeFailureRate(releases, new Set(withIncidents.map((i) => i.releaseId)));
  })().catch(() => null);
  const stability = await readStabilityWarning(prisma as unknown as StabilityRepo, organizationId, now);
  // Agent gateway activity; optional, so a read failure hides only this section.
  const agents = await (async () => summarizeAgentActivity(await prisma.agentGatewayRequest.findMany({ where: { organizationId, createdAt: { gte: since } }, take: 5000, select: { status: true, reviewTriage: true, agentName: true } })))().catch(() => null);
  // Release-gate refusals recorded in the audit trail; optional, so a read failure hides only this section.
  const refusals = await (async () => summarizeGateRefusals(await prisma.auditEvent.findMany({ where: { organizationId, kind: "release.gate_refused", createdAt: { gte: since } }, take: 5000, select: { detailJson: true } })))().catch(() => null);
  // Deployment freezes started or ended early; optional, so a read failure hides only this section.
  const freezes = await (async () => summarizeFreezeHistory(await prisma.auditEvent.findMany({ where: { organizationId, kind: { in: ["environment.freeze", "environment.freeze_end"] }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 500, select: { kind: true, createdAt: true, detailJson: true } })))().catch(() => null);
  // Measured AI cost per task from recorded usage; optional, so a read failure hides only this section.
  const aiCost = await (async () => summarizeAiCostByTask(await prisma.usageEvent.findMany({ where: { organizationId, eventKind: { in: ["ai_invocation", "agent_run"] }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 10_000, select: { eventKind: true, model: true, inputTokens: true, outputTokens: true, billedCents: true, billingStatus: true, metadata: true } })))().catch(() => null);
  // Deployment check evidence for recorded runs; optional, so a read failure hides only this section.
  const coverage = await (async () => {
    const blocking = await prisma.deploymentCheck.findMany({ where: { organizationId, enabled: true, mode: "blocking" }, take: 200, select: { key: true } });
    if (blocking.length === 0) return { none: true as const };
    const shas = await prisma.deploymentExecution.findMany({ where: { organizationId, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: OUTCOME_ROW_LIMIT, select: { sourceCommitSha: true } });
    const commits = [...new Set(shas.map((r) => r.sourceCommitSha).filter((v): v is string => Boolean(v)))];
    const results = commits.length ? await prisma.deploymentCheckResult.findMany({ where: { organizationId, releaseRef: { in: commits.slice(0, 1000) } }, take: 5000, select: { checkKey: true, releaseRef: true, status: true } }) : [];
    return checkEvidenceCoverage(shas.map((r) => r.sourceCommitSha), blocking.map((b) => b.key), results);
  })().catch(() => null);
  // Delivery per repository; optional, so a read failure hides only this section.
  const byRepo = await readDeliveryByRepository(organizationId, OUTCOME_WINDOW_DAYS, now).catch(() => null);
  // Error budget health per SLO environment; optional, so a read failure hides only this section.
  const slo = await readSloHealth(organizationId, now).catch(() => null);
  const perWeek = outcome ? (outcome.recorded / (OUTCOME_WINDOW_DAYS / 7)).toFixed(1) : null;
  const change = outcome && typeof outcome.previousRecorded === "number" && outcome.previousRecorded > 0 ? Math.round(((outcome.recorded - outcome.previousRecorded) / outcome.previousRecorded) * 100) : null;
  return (
    <div className="w-full min-w-0">
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Delivery insights</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">How often this workspace ships and how quickly it recovers, from recorded workflow runs and incidents, and how much error budget each service has left, from the request counts your monitoring reports. Unrecorded work and provider-side runs are not counted.</p>

      <div className="mt-6">
      <SectionTabs label="Insights sections" keepMounted items={[
        { id: "delivery", label: "Delivery", content: <>
      <section aria-labelledby="insights-delivery" className="mt-8">
        <h2 id="insights-delivery" className="text-base font-medium">Delivery · last {OUTCOME_WINDOW_DAYS} days</h2>
        {!outcome ? <p role="status" className="mt-3 text-sm text-zinc-400">Workflow run records could not be read. Nothing is shown rather than an estimate.</p>
          : outcome.recorded === 0 ? <p role="status" className="mt-3 text-sm text-zinc-400">No workflow runs were recorded in the last {OUTCOME_WINDOW_DAYS} days. Runs appear here after a governed release dispatches its workflow.</p> : <>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Workflow runs" value={outcome.recorded.toLocaleString()} note={change === null ? undefined : `${change >= 0 ? "+" : ""}${change}% vs previous ${OUTCOME_WINDOW_DAYS} days`} />
            <Metric label="Runs per week" value={perWeek ?? "—"} note="Deployment frequency proxy" />
            <Metric label="Run success rate" value={outcome.successRate === null ? "—" : `${outcome.successRate}%`} note={`${outcome.succeeded} succeeded · ${outcome.failed} failed`} />
            <Metric label="Median time to complete" value={duration(outcome.medianSeconds)} note="Dispatch to recorded completion" />
          </dl>
          {outcome.dailyOutcome && <DailyOutcomeBars days={outcome.dailyOutcome} endDate={now} label={`Workflow runs per day over the last ${OUTCOME_WINDOW_DAYS} days, by result`} />}
          {outcome.truncated && <p className="mt-2 text-xs text-zinc-400">Only the latest {OUTCOME_ROW_LIMIT.toLocaleString()} runs are counted.</p>}
        </>}
      </section>
      {byRepo && byRepo.repositories.length > 0 && (
        <section aria-labelledby="insights-by-repo" className="mt-8">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="insights-by-repo" className="text-base font-medium">By repository · last {OUTCOME_WINDOW_DAYS} days</h2>
            <a href={`/api/control/insights/delivery.csv?windowDays=${OUTCOME_WINDOW_DAYS}`} className="text-xs text-zinc-300 underline underline-offset-4 hover:text-white">Download CSV</a>
          </div>
          <div className="mt-3 overflow-x-auto rounded-xl border border-white/8">
            <table className="w-full text-left text-[13px]">
              <thead className="text-zinc-400"><tr><th scope="col" className="px-3 py-2 font-medium">Repository</th><th scope="col" className="px-3 py-2 font-medium">Runs</th><th scope="col" className="px-3 py-2 font-medium">Per week</th><th scope="col" className="px-3 py-2 font-medium">Failed</th><th scope="col" className="px-3 py-2 font-medium">Median run</th><th scope="col" className="px-3 py-2 font-medium">Lead time</th><th scope="col" className="px-3 py-2 font-medium">Rollbacks</th></tr></thead>
              <tbody>{byRepo.repositories.slice(0, 25).map((r) => (
                <tr key={r.repository} className="border-t border-white/6">
                  <td className="px-3 py-2 text-zinc-100">{r.repository}</td>
                  <td className="px-3 py-2 tabular-nums">{r.deployments}</td>
                  <td className="px-3 py-2 tabular-nums">{r.perWeek}</td>
                  <td className="px-3 py-2 tabular-nums">{r.failureRatePercent === null ? "—" : `${r.failureRatePercent}%`}</td>
                  <td className="px-3 py-2 tabular-nums">{r.medianSeconds === null ? "—" : r.medianSeconds >= 120 ? `${Math.round(r.medianSeconds / 60)} min` : `${r.medianSeconds} s`}</td>
                  <td className="px-3 py-2 tabular-nums">{r.medianLeadTimeSeconds === null ? "—" : duration(r.medianLeadTimeSeconds)}</td>
                  <td className="px-3 py-2 tabular-nums">{r.rollbacks}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-zinc-400">{byRepo.repositories.length > 25 ? `Top 25 of ${byRepo.repositories.length} repositories; the CSV has all of them. ` : ""}Failed is the share of finished runs that failed. Lead time is the median from commit to a successful deployment, counted only when V19 recorded the commit time of the exact deployed commit. Also available to BI tools at <code>/api/v1/insights/delivery</code> with a pipeline:read key.</p>
        </section>
      )}
      <section aria-labelledby="insights-change-failure" className="mt-8">
        <h2 id="insights-change-failure" className="text-base font-medium">Change failure rate · releases finished in the last {INCIDENT_WINDOW_DAYS} days</h2>
        {changes === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Release records could not be read. Nothing is shown rather than an estimate.</p>
          : changes.ratePercent === null ? <p className="cockpit-empty-line mt-3">No release finished in this window yet.</p>
          : <dl className="mt-4 grid gap-3 sm:grid-cols-3">
              <Metric label="Change failure rate" value={`${changes.ratePercent}%`} note={`${changes.failedChanges} of ${changes.finished} finished releases`} />
              <Metric label="Failed or rolled back" value={changes.byReason.failedOrRolledBack.toLocaleString()} />
              <Metric label="Deployed, then an incident" value={changes.byReason.incidentOnly.toLocaleString()} />
            </dl>}
      </section>
      <section aria-labelledby="insights-stability" className="mt-8">
        <h2 id="insights-stability" className="text-base font-medium">Stability early warning · last 7 days against the 90 before</h2>
        {stability === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Release records could not be read. Nothing is shown rather than an estimate.</p>
          : <p className={`mt-3 max-w-2xl text-sm ${stability.level === "elevated" ? "text-amber-200" : "text-zinc-300"}`}>{stability.level === "elevated" ? "Elevated: " : stability.level === "steady" ? "Steady: " : ""}{stability.message}{stability.level === "elevated" ? " Production deployments ask for a reason until the rate settles." : ""}</p>}
      </section>
      <section aria-labelledby="insights-gate-refusals" className="mt-8">
        <h2 id="insights-gate-refusals" className="text-base font-medium">Deployments refused by release gates · last {OUTCOME_WINDOW_DAYS} days</h2>
        {refusals === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Refusals could not be read. Nothing is shown rather than an estimate.</p>
          : refusals.total === 0 ? <p className="cockpit-empty-line mt-3">No deployment was refused by a release gate in this window.</p>
          : <dl className="mt-4 grid gap-3 sm:grid-cols-3">{refusals.byReason.map((r) => <Metric key={r.reason} label={r.label} value={r.count.toLocaleString()} />)}</dl>}
      </section>
      <section aria-labelledby="insights-freezes" className="mt-8">
        <h2 id="insights-freezes" className="text-base font-medium">Deployment freezes · last {OUTCOME_WINDOW_DAYS} days</h2>
        {freezes === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Freezes could not be read. Nothing is shown rather than an estimate.</p>
          : freezes.started === 0 && freezes.ended === 0 ? <p className="cockpit-empty-line mt-3">No workspace freeze was started in this window. Freeze production from the <Link href="/control" className="underline underline-offset-4">Overview</Link> during an incident.</p>
          : <><p className="mt-3 text-sm text-zinc-300">{freezes.started} started · {freezes.ended} ended early</p>
            <ul aria-label="Recent freezes" className="mt-3 space-y-1.5 text-sm text-zinc-300">{freezes.entries.map((f) => (
              <li key={`${f.at}-${f.kind}`}><span className="text-zinc-400">{new Date(f.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span> · {f.kind === "started" ? "Froze" : "Ended freeze on"} {f.environments.join(", ") || "environments"}{f.kind === "started" && f.endsAt ? ` until ${new Date(f.endsAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : ""}: {f.reason}{f.source === "api_key" ? " · by an API key" : f.source === "cockpit" ? " · from the cockpit" : ""}</li>))}</ul></>}
      </section>
      <section aria-labelledby="insights-checks" className="mt-8">
        <h2 id="insights-checks" className="text-base font-medium">Deployment check evidence · last {OUTCOME_WINDOW_DAYS} days</h2>
        {coverage === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Check evidence could not be read. Nothing is shown rather than an estimate.</p>
          : "none" in coverage ? <p className="cockpit-empty-line mt-3">No blocking deployment checks are configured. <Link href="/control/checks" className="underline underline-offset-4">Add checks</Link> to see how many deployments had passing evidence.</p>
          : <><dl className="mt-4 grid gap-3 sm:grid-cols-3">
              <Metric label="All blocking checks passed" value={`${coverage.allPassed} of ${coverage.deployments}`} />
              <Metric label="A blocking check failed" value={coverage.anyFailed.toLocaleString()} />
              <Metric label="Evidence missing" value={coverage.missing.toLocaleString()} note="Includes deployments before a check existed and emergency bypasses" />
            </dl>
            <p className="mt-3 max-w-2xl text-xs leading-5 text-zinc-400">Counts recorded workflow runs against today&apos;s blocking checks, by commit.</p></>}
      </section>
        </> },
        { id: "reliability", label: "Reliability", content: <>
      <section aria-labelledby="insights-slo" className="mt-8">
        <h2 id="insights-slo" className="text-base font-medium">Error budgets</h2>
        {slo === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Environments could not be read. Nothing is shown rather than an estimate.</p>
          : slo.environments.length === 0 ? <p className="cockpit-empty-line mt-3 max-w-2xl">No environment has a service-level objective. Tag one <code className="text-zinc-300">slo:99.9</code> and have your monitoring send hourly request counts to <code className="text-zinc-300">POST /api/v1/slo/samples</code>; an exhausted budget then holds production deploys.</p>
          : <div className="mt-4 space-y-4">{slo.environments.map((e) => (
              <div key={e.environment} className="rounded-xl border border-white/8 bg-[#111111] p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm text-zinc-100">{e.environment} <span className="text-xs text-zinc-400">· {(e.target * 100).toFixed(3).replace(/\.?0+$/, "")}% over {e.windowDays} days{e.gate ? "" : " · report only"}</span></p>
                  <p className={`text-xs ${e.verdict === "exhausted" || e.verdict === "unavailable" ? "text-red-300" : e.verdict === "burning_fast" ? "text-amber-200" : "text-zinc-300"}`}>{SLO_VERDICT[e.verdict]}{e.deploysBlocked ? " · production deploys held" : ""}</p>
                </div>
                {e.services.length > 0 && <table className="mt-3 w-full text-left text-[13px]">
                  <thead className="text-zinc-400"><tr><th scope="col" className="py-1 pr-3 font-medium">Service</th><th scope="col" className="py-1 pr-3 font-medium">Availability</th><th scope="col" className="py-1 pr-3 font-medium">Budget left</th><th scope="col" className="py-1 pr-3 font-medium">Burn (window · last hour)</th><th scope="col" className="py-1 font-medium">Last reset</th></tr></thead>
                  <tbody>{e.services.map((s) => (
                    <tr key={s.service} className="border-t border-white/6">
                      <td className="py-1.5 pr-3 text-zinc-100">{s.service}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{(s.availability * 100).toFixed(3)}%</td>
                      <td className={`py-1.5 pr-3 tabular-nums ${s.remainingBudgetPercent !== null && s.remainingBudgetPercent < 0 ? "text-red-300" : ""}`}>{s.remainingBudgetPercent === null ? "—" : `${s.remainingBudgetPercent}%`}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{s.burnRate === null ? "—" : `${s.burnRate.toFixed(1)}x`} · {s.lastHourBurnRate === null ? "—" : `${s.lastHourBurnRate.toFixed(1)}x`}</td>
                      <td className="py-1.5 text-zinc-400">{s.lastResetAt ? new Date(s.lastResetAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—"}</td>
                    </tr>))}</tbody>
                </table>}
                {e.resets.length > 0 && <p className="mt-2 text-xs text-zinc-400">Latest reset: {e.resets[0].service === "*" ? "every service" : e.resets[0].service}, {e.resets[0].reason}</p>}
              </div>))}
            {slo.truncated > 0 && <p className="text-xs text-zinc-400">{slo.truncated} more environments are not shown; GET /api/v1/slo lists them all.</p>}
            <p className="max-w-2xl text-xs leading-5 text-zinc-400">A burn of 1x spends the budget exactly over the window; 14.4x in the hour after a deployment means roll it back. After fixing the cause, an owner or admin can reset a service with <code className="text-zinc-300">POST /api/v1/environments/&#123;slug&#125;/slo/reset</code> and a reason, at most once a day.</p>
          </div>}
      </section>
      <section aria-labelledby="insights-recovery" className="mt-8">
        <h2 id="insights-recovery" className="text-base font-medium">Recovery · incidents reported in the last {INCIDENT_WINDOW_DAYS} days</h2>
        {!recovery ? <p role="status" className="mt-3 text-sm text-zinc-400">Incident records could not be read. Nothing is shown rather than an estimate.</p> : <dl className="mt-4 grid gap-3 sm:grid-cols-3">
          <Metric label="Open incidents" value={recovery.open.toLocaleString()} />
          <Metric label="Median time to mitigate" value={duration(recovery.mitigate.medianSeconds)} note={`${recovery.mitigate.count} mitigated`} />
          <Metric label="Median time to resolve" value={duration(recovery.resolve.medianSeconds)} note={`${recovery.resolve.count} resolved`} />
        </dl>}
      </section>
      <section aria-labelledby="insights-downtime-avoided" className="mt-8">
        <h2 id="insights-downtime-avoided" className="text-base font-medium">Downtime avoided</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">What the gates saved in a period, in your own numbers. Changes a gate stopped and that never shipped are valued at your change failure rate; a regression halted at a small stage is valued by the share of the fleet it never reached. Both use your recovery time and your cost of an hour of downtime. Recovery time and failure rate come from your own history unless you enter them. Refused deployments are counted, not valued, because they usually ship once the gate clears. An estimate, not a guarantee; the arithmetic is in the file.</p>
        <form method="get" action="/api/control/insights/downtime-avoided" className="mt-4 flex max-w-2xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Cost of an hour of downtime ($)
            <input type="number" name="costPerHour" min="1" step="1" required placeholder="300000" className="mt-1 block w-36 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">From
            <input type="date" name="from" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">To
            <input type="date" name="to" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Recovery hours (optional)
            <input type="number" name="outageHours" min="0.1" max="720" step="0.1" placeholder="measured" className="mt-1 block w-28 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Failure rate 0–1 (optional)
            <input type="number" name="changeFailureRate" min="0" max="1" step="0.01" placeholder="measured" className="mt-1 block w-28 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <button type="submit" className="cockpit-btn">Download estimate</button>
        </form>
      </section>
        </> },
        { id: "ai", label: "AI and agents", content: <>
      <section aria-labelledby="insights-agents" className="mt-8">
        <h2 id="insights-agents" className="text-base font-medium">AI agent requests · last {OUTCOME_WINDOW_DAYS} days</h2>
        {agents === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Agent requests could not be read. Nothing is shown rather than an estimate.</p>
          : agents.total === 0 ? <p className="cockpit-empty-line mt-3">No AI agent asked for anything in this window.</p>
          : <><dl className="mt-4 grid gap-3 sm:grid-cols-4">
              <Metric label="Agent requests" value={agents.total.toLocaleString()} note={`${agents.agents} ${agents.agents === 1 ? "agent" : "agents"}`} />
              <Metric label="Approved or allowed" value={agents.approved.toLocaleString()} />
              <Metric label="Rejected or refused" value={agents.rejected.toLocaleString()} />
              <Metric label="Waiting for a decision" value={agents.pending.toLocaleString()} />
            </dl>
            {agents.byLane.length > 0 && <p className="mt-3 text-xs text-zinc-400">By review lane: {agents.byLane.map((l) => `${l.label} ${l.count}`).join(" · ")}</p>}</>}
      </section>
      <section aria-labelledby="insights-ai-cost" className="mt-8">
        <h2 id="insights-ai-cost" className="text-base font-medium">AI cost by task · last {OUTCOME_WINDOW_DAYS} days</h2>
        {aiCost === null ? <p role="status" className="mt-3 text-sm text-zinc-400">AI usage could not be read. Nothing is shown rather than an estimate.</p>
          : aiCost.calls === 0 ? <p className="cockpit-empty-line mt-3">No AI usage was recorded in this window.</p>
          : <><p className="mt-3 text-sm text-zinc-300">{aiCost.calls.toLocaleString()} AI calls · {usd(aiCost.totalSettledCents)} settled{aiCost.totalPendingCents > 0 ? ` · ${usd(aiCost.totalPendingCents)} awaiting settlement` : ""}</p>
            <ul aria-label="AI cost by task" className="mt-4 max-w-3xl space-y-3">{aiCost.tasks.slice(0, 8).map((t) => {
              const total = t.settledCents + t.pendingCents; const max = Math.max(1, ...aiCost.tasks.map((x) => x.settledCents + x.pendingCents));
              return <li key={t.task} className="text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="text-zinc-200">{t.task}</span><span className="tabular-nums text-zinc-300">{usd(total)} <span className="text-xs text-zinc-500">· {t.calls.toLocaleString()} calls · {t.averageCents === null ? "—" : `${usd(t.averageCents)} per call`}</span></span></div>
                <div aria-hidden="true" className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-white/5"><span className="bg-sky-400" style={{ width: `${(t.settledCents / max) * 100}%` }} /><span className="bg-amber-300/70" style={{ width: `${(t.pendingCents / max) * 100}%` }} /></div>
                <p className="mt-1 text-[12px] text-zinc-500">{t.tokens.toLocaleString()} tokens · {t.models.join(", ") || "model not recorded"}</p>
              </li>; })}</ul>
            <p className="mt-3 text-xs text-zinc-500">Blue is settled cost; amber is awaiting settlement. Cost is what V19 billed for each recorded call.</p></>}
      </section>
        </> },
        { id: "evidence", label: "Evidence and reports", content: <>
      <section aria-labelledby="insights-evidence-pack" className="mt-8">
        <h2 id="insights-evidence-pack" className="text-base font-medium">Export release evidence</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Download the evidence pack for one commit: who requested and approved each deployment, the check results CI reported (including SBOM, provenance, signing and scan checks), artifact digests, change tickets, the audit events, one combined timeline and the audit seal that covers them. The pack carries a SHA-256 digest and V19&apos;s signature, which an auditor can check against V19&apos;s public keys with the verifier included in the zip. Configuration values are not included, only their fingerprints. Missing evidence is listed as a gap, never filled in.</p>
        <form method="get" action="/api/control/releases/evidence-pack" className="mt-4 flex max-w-2xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Repository
            <input name="repository" required pattern="[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+" placeholder="owner/name" spellCheck={false} className="mt-1 block w-48 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200 focus-visible:outline-2 focus-visible:outline-zinc-300" />
          </label>
          <label className="max-w-full text-xs text-zinc-400">Full commit SHA
            <input name="commit" required pattern="[0-9a-fA-F]{40}" placeholder="40 hexadecimal characters" spellCheck={false} className="mt-1 block w-80 max-w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200 focus-visible:outline-2 focus-visible:outline-zinc-300" />
          </label>
          <label className="text-xs text-zinc-400">Format
            <select name="format" defaultValue="zip" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="zip">Zip for auditors</option><option value="json">JSON only</option></select>
          </label>
          <button type="submit" className="cockpit-btn cockpit-btn-primary">Download evidence pack</button>
        </form>
      </section>
      <section aria-labelledby="insights-change-report" className="mt-8">
        <h2 id="insights-change-report" className="text-base font-medium">Change-management report</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Every recorded deployment in a period with who triggered it, the branch policy, review evidence, blocking checks, any emergency bypass and the outcome, plus a SHA-256 digest. Missing evidence is flagged as an exception, so an auditor sees the gaps as well as the controls. Up to 366 days.</p>
        <form method="get" action="/api/control/compliance/change-report" className="mt-4 flex max-w-2xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">From
            <input type="date" name="from" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">To
            <input type="date" name="to" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Format
            <select name="format" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="csv">CSV</option><option value="json">JSON</option></select>
          </label>
          <button type="submit" className="cockpit-btn">Download report</button>
        </form>
      </section>
      <section aria-labelledby="insights-regulator-pack" className="mt-8">
        <h2 id="insights-regulator-pack" className="text-base font-medium">Regulator evidence pack</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">The same period mapped to one framework&apos;s change-management controls: recorded, authorized, tested, independently reviewed, emergency changes agreed, a way back, and changes made outside V19. Each control shows its coverage and the exact deployments or changes that are exceptions. Includes config, flag, database and access changes and AI agent requests, not only code. Coverage is measured, not certified; your auditor decides.</p>
        <form method="get" action="/api/control/compliance/regulator-pack" className="mt-4 flex max-w-2xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Framework
            <select name="framework" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="dora">DORA (EU)</option><option value="sox">SOX ITGC</option><option value="soc2">SOC 2 CC8.1</option><option value="pci">PCI DSS 6.5</option><option value="iso27001">ISO 27001 A.8.32</option><option value="hipaa">HIPAA Security Rule</option><option value="hitrust">HITRUST CSF</option></select>
          </label>
          <label className="text-xs text-zinc-400">From
            <input type="date" name="from" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">To
            <input type="date" name="to" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Format
            <select name="format" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="json">JSON (full)</option><option value="csv">CSV (controls)</option></select>
          </label>
          <button type="submit" className="cockpit-btn">Download pack</button>
        </form>
      </section>
      <AuditorRoomPanel live={paidAddOnsLive()} />
      <EvidenceSchedulesPanel />
      <section aria-labelledby="insights-access-review" className="mt-8">
        <h2 id="insights-access-review" className="text-base font-medium">User access review</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Every member of this workspace with their role, when access was granted and their latest recorded activity, with a keep, revoke or investigate suggestion for the periodic access review auditors ask for. Activity means an action recorded in the audit log or a desktop app check-in; browsing in the web app is not recorded. Suggestions are for a person to decide; nothing is changed. Owners and admins only.</p>
        <form method="get" action="/api/control/access-review" className="mt-4 flex max-w-2xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Suggest revoking after
            <select name="days" defaultValue="90" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option><option value="180">180 days</option><option value="365">365 days</option></select>
          </label>
          <label className="text-xs text-zinc-400">Format
            <select name="format" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="csv">CSV</option><option value="json">JSON</option></select>
          </label>
          <button type="submit" className="cockpit-btn">Download review</button>
        </form>
      </section>
        </> },
      ]} />
      </div>

      <p className="mt-8 max-w-2xl text-xs leading-5 text-zinc-400">These are workflow and incident records, not DORA certification: a workflow failure is not always a failed change, and lead time covers only runs with a recorded commit time. See <Link className="underline underline-offset-4" href="/docs/releaseops">Release operations</Link>.</p>
    </div>
  );
}
