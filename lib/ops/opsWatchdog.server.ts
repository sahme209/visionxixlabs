/**
 * Ops watchdog: gathers the facts, lets the pure kernel plan repairs, carries them out
 * and records each one. Runs hourly from /api/cron/ops-watchdog. Turn off with
 * OPS_WATCHDOG=off. A repair that fails emails the founder at most once a day per check.
 */
import { withBackOfficeLinks } from "@/lib/backOffice/backOfficeKernel";
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { isPlatformAdmin, listAdminEmails } from "@/lib/auth/platformAdmin";
import { processContactJobs } from "@/lib/supportAgent/jobs.server";
import { liveSupportDeps, sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { composeReply } from "@/lib/supportAgent/replies";
import { finalizeReply } from "@/lib/supportAgent/kernel";
import { takeStatusSample } from "@/lib/status/statusSample.server";
import { CUSTOMER_NOTICES_HEARTBEAT, runCustomerNotices } from "./customerNotices.server";
import { ANOMALY_WINDOWS, OPS_METRIC_HINT, OPS_METRIC_LABEL, describeAnomaly, detectAnomalies, rollingDailyCounts, type Anomaly, type OpsMetric } from "./anomaly";
import { composeWeeklyReport, weeklyReportDue, WEEKLY_REPORT_ACTION, type WeekNumbers } from "./weeklyReport";
import { supportOverview, type SupportOverview } from "@/lib/founder/supportOverview";
import { readSupportOverview } from "@/lib/founder/founderSupport";
import { readCustomers } from "@/lib/founder/founderWorkspace";
import { HEALTH_SNAPSHOT_ACTION, healthAlert, healthChanges, healthWatchDue, readHealthSnapshot, snapshotOf } from "@/lib/founder/healthWatch";
import { alertEngineJobs, type EngineAlertResult } from "@/lib/engine/engineAlerts.server";
import { OPS_CHECK_LABEL, OPS_WATCHDOG_LIMITS, describeRepair, planOpsRepairs, shouldAlert, wasEscalated, type OpsCheck, type OpsFacts, type OpsRepair } from "./opsWatchdog";


/** Founder console links in an owner's email point at the private back office entrance; never in mail to any other address. */
function ownerLinks(to: string, text: string): string {
  return isPlatformAdmin(to) ? withBackOfficeLinks(text, process.env) : text;
}

export const OPS_RECOVERED_ACTION = "ops_watchdog_recovered";
export const OPS_ALERT_ACTION = "ops_watchdog_alert";
export const OPS_ANOMALY_ACTION = "ops_anomaly_alert";
const SUPPORT_SOURCES = ["support_email", "support_chat", "contact"];

export interface OpsWatchdogRun {
  skipped?: true;
  repairs: Array<{ check: OpsCheck; action: OpsRepair["action"]; ok: boolean; detail: string }>;
  /** Checks skipped this run because their facts could not be read (retried next hour). */
  unread?: OpsCheck[];
  /** Unusual activity found this run (alerted at most once a day per metric). */
  anomalies?: Array<{ metric: OpsMetric; detail: string; alerted: boolean }>;
  /** The founder's weekly report: sent on Monday from 14:00 UTC, at most once a week. */
  weeklyReport?: "sent" | "not_due" | "no_recipient" | "failed";
  /** Daily paying-customer health watch: how many slipped to "At risk" this run, or why it didn't run. */
  customerHealth?: { newlyAtRisk: number; alerted: boolean } | "not_due" | "unavailable" | "failed";
  /** Scheduled jobs failing again and again or not running on time: emailed at most once a day per job. */
  engine?: EngineAlertResult | "failed";
}

export function opsWatchdogEnabled(): boolean {
  return (process.env.OPS_WATCHDOG ?? "").trim().toLowerCase() !== "off";
}

/**
 * Reads each fact on its own: one failed read only skips the check it feeds (listed in
 * `unread`), so the other repairs, alerts and reports still run.
 */
export async function gatherOpsFacts(now: Date): Promise<OpsFacts> {
  const since = new Date(now.getTime() - OPS_WATCHDOG_LIMITS.failedLookbackDays * 86_400_000);
  const [running, oldestDue, failed, lastSample, lastNotices] = await Promise.allSettled([
    prisma.agentJob.findMany({ where: { status: "running", type: "CONTACT_RESOLUTION" }, select: { id: true, attempts: true, updatedAt: true }, take: 200 }),
    prisma.agentJob.findFirst({ where: { status: "pending", type: "CONTACT_RESOLUTION", attempts: { lt: OPS_WATCHDOG_LIMITS.supportMaxAttempts }, runAt: { lte: now } }, orderBy: { runAt: "asc" }, select: { runAt: true } }),
    prisma.agentJob.findMany({ where: { status: "failed", type: "CONTACT_RESOLUTION", updatedAt: { gte: since } }, select: { id: true, leadId: true, updatedAt: true, result: true }, take: 50 }),
    prisma.statusSample.findFirst({ orderBy: { takenAt: "desc" }, select: { takenAt: true } }),
    prisma.auditLog.findFirst({ where: { action: CUSTOMER_NOTICES_HEARTBEAT }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  const unread: OpsCheck[] = [];
  const read = <T,>(r: PromiseSettledResult<T>, check: OpsCheck): T | undefined => {
    if (r.status === "fulfilled") return r.value;
    unread.push(check);
    console.error(`[ops-watchdog] could not read facts for ${check}:`, r.reason);
    return undefined;
  };
  const runningRows = read(running, "support_jobs_stuck") ?? [];
  const oldestDueRow = read(oldestDue, "support_backlog");
  const failedRows = read(failed, "support_jobs_failed") ?? [];
  const sampleRow = read(lastSample, "status_sampling");
  const noticesRow = read(lastNotices, "customer_notices");
  return {
    now,
    runningSupportJobs: runningRows,
    oldestDueSupportJobAt: oldestDueRow?.runAt ?? null,
    failedSupportJobs: failedRows.map((j) => ({ id: j.id, leadId: j.leadId, updatedAt: j.updatedAt, escalated: wasEscalated(j.result) })),
    lastStatusSampleAt: sampleRow?.takenAt ?? null,
    lastCustomerNoticesRunAt: noticesRow?.createdAt ?? null,
    ...(unread.length ? { unread } : {}),
  };
}

/** Passes one failed contact request to a person and tells the customer. Marks it escalated. */
async function escalateFailedJob(jobId: string, leadId: string, now: Date): Promise<void> {
  const [job, lead] = await Promise.all([
    prisma.agentJob.findUnique({ where: { id: jobId }, select: { status: true, result: true, lastError: true } }),
    prisma.lead.findUnique({ where: { id: leadId }, select: { id: true, email: true, name: true, fullPayload: true } }),
  ]);
  if (!job || job.status !== "failed" || wasEscalated(job.result)) return;
  const p = (lead?.fullPayload as Record<string, unknown> | null) ?? {};
  const text = String(p.message ?? "");
  const subject = String(p.topic ?? p.subject ?? "");
  if (lead?.email) {
    await liveSupportDeps().notifyFounder({ reason: "support_failed", leadId, customerEmail: lead.email, channel: "contact_form", subject, text, detail: job.lastError ?? undefined });
    const reply = composeReply({ kind: "escalated", reason: "support_failed" });
    await sendSupportEmail({ to: lead.email, subject: "Your message to V19 Support", text: finalizeReply({ body: reply.body, greetingName: lead.name, disclose: false }) });
  }
  const prior = job.result && typeof job.result === "object" && !Array.isArray(job.result) ? (job.result as Record<string, unknown>) : {};
  await prisma.agentJob.update({ where: { id: jobId }, data: { result: { ...prior, escalated: true, escalatedAt: now.toISOString(), ...(lead?.email ? {} : { note: "contact record unavailable" }) } as object } });
}

async function carryOut(r: OpsRepair, now: Date): Promise<void> {
  switch (r.action) {
    case "requeue":
      await prisma.agentJob.updateMany({ where: { id: { in: r.jobIds }, status: "running" }, data: { status: "pending", runAt: now, lastError: "Answering run was cut off; requeued by the ops watchdog" } });
      return;
    case "mark_failed":
      await prisma.agentJob.updateMany({ where: { id: { in: r.jobIds }, status: "running" }, data: { status: "failed", lastError: "Last attempt was cut off; marked failed by the ops watchdog" } });
      return;
    case "run_support_queue":
      await processContactJobs();
      return;
    case "escalate": {
      const errors: string[] = [];
      for (const j of r.jobs) {
        try { await escalateFailedJob(j.id, j.leadId, now); } catch (e) { errors.push(e instanceof Error ? e.message.slice(0, 120) : "failed"); }
      }
      if (errors.length) throw new Error(`${errors.length} of ${r.jobs.length} escalation(s) failed: ${errors[0]}`);
      return;
    }
    case "take_status_sample": {
      const sample = await takeStatusSample();
      if (!sample.recorded) throw new Error("status sample could not be saved");
      return;
    }
    case "run_customer_notices": {
      const out = await runCustomerNotices("watchdog");
      if (!out.ok) throw new Error("customer notices did not complete");
      return;
    }
  }
}

async function alertFounder(check: OpsCheck, error: string, now: Date): Promise<void> {
  const last = await prisma.auditLog.findFirst({ where: { action: OPS_ALERT_ACTION, metadata: { path: ["check"], equals: check } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  if (!shouldAlert(last?.createdAt ?? null, now)) return;
  await logAudit({ action: OPS_ALERT_ACTION, actor: "system", metadata: { check, error } });
  const to = process.env.SUPPORT_ESCALATION_EMAIL?.trim() || listAdminEmails()[0];
  if (!to) return;
  await sendSupportEmail({
    to,
    subject: `[V19 ops watchdog] ${OPS_CHECK_LABEL[check]}: repair failed`,
    text: ownerLinks(to, `The ops watchdog found a problem and could not repair it on its own.\n\nCheck: ${OPS_CHECK_LABEL[check]}\nError: ${error}\n\nIt will try again every hour; you'll get at most one email a day for this check. Open the founder console to look: https://visionxixlabs.com/founder/operations`),
  });
}

export async function runOpsWatchdog(now = new Date()): Promise<OpsWatchdogRun> {
  if (!opsWatchdogEnabled()) return { skipped: true, repairs: [] };
  const facts = await gatherOpsFacts(now);
  const plan = planOpsRepairs(facts);
  const repairs: OpsWatchdogRun["repairs"] = [];
  for (const r of plan) {
    const detail = describeRepair(r);
    try {
      await carryOut(r, now);
      await logAudit({ action: OPS_RECOVERED_ACTION, actor: "system", metadata: { check: r.check, action: r.action, detail } });
      repairs.push({ check: r.check, action: r.action, ok: true, detail });
    } catch (e) {
      const error = e instanceof Error ? e.message.slice(0, 300) : "failed";
      try { await alertFounder(r.check, error, now); } catch { /* best-effort */ }
      repairs.push({ check: r.check, action: r.action, ok: false, detail: error });
    }
  }
  let anomalies: OpsWatchdogRun["anomalies"] = [];
  try { anomalies = await checkAnomalies(now); } catch { /* best-effort: never blocks repairs */ }
  let customerHealth: OpsWatchdogRun["customerHealth"] = "failed";
  try { customerHealth = await checkCustomerHealth(now); } catch { /* best-effort */ }
  let weeklyReport: OpsWatchdogRun["weeklyReport"] = "failed";
  try { weeklyReport = await sendWeeklyReport(now); } catch { /* best-effort: retried next hour */ }
  let engine: OpsWatchdogRun["engine"] = "failed";
  try { engine = await alertEngineJobs(now); } catch { /* best-effort: retried next hour */ }
  return { repairs, ...(facts.unread?.length ? { unread: [...facts.unread] } : {}), anomalies, customerHealth, weeklyReport, engine };
}

/** Counts the last 15 days of each metric in rolling 24-hour windows. */
async function gatherMetricSeries(now: Date): Promise<Partial<Record<OpsMetric, number[]>>> {
  const since = new Date(now.getTime() - ANOMALY_WINDOWS * 86_400_000);
  const times = (rows: Array<{ createdAt: Date }>) => rollingDailyCounts(rows.map((r) => r.createdAt), now);
  const [leads, escalations, notSolved, users] = await Promise.all([
    prisma.lead.findMany({ where: { source: { in: SUPPORT_SOURCES }, createdAt: { gte: since } }, select: { createdAt: true }, take: 20_000 }),
    prisma.auditLog.findMany({ where: { action: "support_escalated", createdAt: { gte: since } }, select: { createdAt: true }, take: 20_000 }),
    prisma.auditLog.findMany({ where: { action: "support_rated", createdAt: { gte: since }, metadata: { path: ["value"], equals: "not_solved" } }, select: { createdAt: true }, take: 20_000 }),
    prisma.user.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true }, take: 20_000 }),
  ]);
  return { support_conversations: times(leads), support_escalations: times(escalations), support_not_solved: times(notSolved), signups: times(users) };
}

async function checkAnomalies(now: Date): Promise<NonNullable<OpsWatchdogRun["anomalies"]>> {
  const found = detectAnomalies(await gatherMetricSeries(now));
  const out: NonNullable<OpsWatchdogRun["anomalies"]> = [];
  for (const a of found) {
    let alerted = false;
    try { alerted = await alertAnomaly(a, now); } catch { /* best-effort */ }
    out.push({ metric: a.metric, detail: describeAnomaly(a), alerted });
  }
  return out;
}

async function alertAnomaly(a: Anomaly, now: Date): Promise<boolean> {
  const last = await prisma.auditLog.findFirst({ where: { action: OPS_ANOMALY_ACTION, metadata: { path: ["metric"], equals: a.metric } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  if (!shouldAlert(last?.createdAt ?? null, now)) return false;
  const detail = describeAnomaly(a);
  await logAudit({ action: OPS_ANOMALY_ACTION, actor: "system", metadata: { metric: a.metric, kind: a.kind, current: a.current, baselineMedian: a.baselineMedian, threshold: a.threshold } });
  const to = process.env.SUPPORT_ESCALATION_EMAIL?.trim() || listAdminEmails()[0];
  if (!to) return true;
  await sendSupportEmail({
    to,
    subject: `[V19 ops watchdog] Unusual activity: ${OPS_METRIC_LABEL[a.metric]}`,
    text: ownerLinks(to, `The ops watchdog noticed something unusual. Nothing was changed.\n\n${detail}\n\n${OPS_METRIC_HINT[a.metric]}\n\nYou'll get at most one email a day for this. Founder console: https://visionxixlabs.com/founder/support`),
  });
  return true;
}

function weekNumbers(o: SupportOverview, signups: number): WeekNumbers {
  return {
    conversations: o.conversations, resolved: o.resolved, passedToYou: o.passedToYou, selfResolvedPercent: o.selfResolvedPercent,
    ratedSolved: o.ratedSolved, ratedNotSolved: o.ratedNotSolved, solvedRatingPercent: o.solvedRatingPercent,
    firstReplyMedianSeconds: o.firstReplyMedianSeconds, firstReplyP90Seconds: o.firstReplyP90Seconds, signups,
  };
}

const sumNotices = (rows: Array<{ metadata: unknown }>) => rows.reduce((n, r) => {
  const m = r.metadata && typeof r.metadata === "object" ? (r.metadata as Record<string, unknown>) : {};
  return n + ["billingSent", "onboardingSent", "activationSent"].reduce((k, f) => k + (Number(m[f]) || 0), 0);
}, 0);

/** Emails the founder the weekly autopilot report when it is due; audited as ops_weekly_report. */
export async function sendWeeklyReport(now: Date): Promise<NonNullable<OpsWatchdogRun["weeklyReport"]>> {
  const last = await prisma.auditLog.findFirst({ where: { action: WEEKLY_REPORT_ACTION }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  if (!weeklyReportDue(last?.createdAt ?? null, now)) return "not_due";
  const to = process.env.SUPPORT_ESCALATION_EMAIL?.trim() || listAdminEmails()[0];
  if (!to) return "no_recipient";
  const week = new Date(now.getTime() - 7 * 86_400_000);
  const twoWeeks = new Date(now.getTime() - 14 * 86_400_000);
  const since = { createdAt: { gte: week } };
  const [leads, usersNow, usersBefore, current, recovered, alerts, followUps, notices, health] = await Promise.all([
    prisma.lead.findMany({ where: { source: { in: SUPPORT_SOURCES }, createdAt: { gte: twoWeeks } }, select: { id: true, name: true, email: true, source: true, createdAt: true, updatedAt: true, fullPayload: true }, take: 2_000 }),
    prisma.user.count({ where: since }),
    prisma.user.count({ where: { createdAt: { gte: twoWeeks, lt: week } } }),
    readSupportOverview(now),
    prisma.auditLog.count({ where: { action: OPS_RECOVERED_ACTION, ...since } }),
    prisma.auditLog.count({ where: { action: OPS_ALERT_ACTION, ...since } }),
    prisma.auditLog.count({ where: { action: "support_incident_followup", ...since } }),
    prisma.auditLog.findMany({ where: { action: CUSTOMER_NOTICES_HEARTBEAT, ...since }, select: { metadata: true }, take: 500 }),
    prisma.auditLog.findMany({ where: { action: HEALTH_SNAPSHOT_ACTION, ...since }, orderBy: { createdAt: "desc" }, select: { metadata: true }, take: 10 }),
  ]);
  const rows = (from: Date, to: Date) => leads.filter((r) => r.createdAt >= from && r.createdAt < to).map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() }));
  const thisWeek = supportOverview(rows(week, new Date(now.getTime() + 1)), {});
  const lastWeek = supportOverview(rows(twoWeeks, week), {});
  const report = composeWeeklyReport({
    weekEnding: now,
    thisWeek: weekNumbers(thisWeek, usersNow),
    lastWeek: weekNumbers(lastWeek, usersBefore),
    waitingOnYou: current?.waitingOnYou ?? 0,
    topTopics: thisWeek.byTopic,
    knowledgeGaps: thisWeek.knowledgeGaps,
    notSolvedNotes: thisWeek.notSolved.flatMap((c) => (c.ratingComment ? [c.ratingComment] : [])),
    ops: { repairs: recovered, failedRepairs: alerts, unusualActivity: (current?.unusualActivity ?? []).map((u) => u.detail), incidentFollowUps: followUps, customerNotices: sumNotices(notices) },
    customers: healthWeek(health),
  });
  await logAudit({ action: WEEKLY_REPORT_ACTION, actor: "system", metadata: { conversations: thisWeek.conversations, passedToYou: thisWeek.passedToYou, signups: usersNow } });
  await sendSupportEmail({ to, subject: report.subject, text: ownerLinks(to, report.text) });
  return "sent";
}

/** Latest snapshot's at-risk count and every workspace newly at risk during the week. */
function healthWeek(rows: Array<{ metadata: unknown }>): { payingAtRisk: number; newlyAtRisk: number } | null {
  if (!rows.length) return null;
  const meta = (r: { metadata: unknown }) => (r.metadata && typeof r.metadata === "object" ? (r.metadata as Record<string, unknown>) : {});
  const latest = readHealthSnapshot(rows[0].metadata) ?? {};
  const slipped = new Set(rows.flatMap((r) => (Array.isArray(meta(r).newlyAtRisk) ? (meta(r).newlyAtRisk as unknown[]).filter((x): x is string => typeof x === "string") : [])));
  return { payingAtRisk: Object.values(latest).filter((b) => b === "at_risk").length, newlyAtRisk: slipped.size };
}

/** Once a day: snapshot paying customers' health and email the founder when any slipped to "At risk". */
export async function checkCustomerHealth(now: Date): Promise<NonNullable<OpsWatchdogRun["customerHealth"]>> {
  const last = await prisma.auditLog.findFirst({ where: { action: HEALTH_SNAPSHOT_ACTION }, orderBy: { createdAt: "desc" }, select: { createdAt: true, metadata: true } });
  if (!healthWatchDue(last?.createdAt ?? null, now)) return "not_due";
  const rows = await readCustomers(now);
  if (!rows) return "unavailable";
  const changes = healthChanges(last ? readHealthSnapshot(last.metadata) : null, rows);
  const bands = snapshotOf(rows);
  await logAudit({ action: HEALTH_SNAPSHOT_ACTION, actor: "system", metadata: { bands, baseline: changes.baseline, payingAtRisk: changes.payingAtRisk, newlyAtRisk: changes.newlyAtRisk.map((w) => w.organizationId), recovered: changes.recovered.map((r) => r.organizationId) } });
  const alert = healthAlert(changes);
  const to = process.env.SUPPORT_ESCALATION_EMAIL?.trim() || listAdminEmails()[0];
  if (alert && to) await sendSupportEmail({ to, subject: alert.subject, text: ownerLinks(to, alert.text) });
  return { newlyAtRisk: changes.newlyAtRisk.length, alerted: Boolean(alert && to) };
}
