/**
 * Ops watchdog: gathers the facts, lets the pure kernel plan repairs, carries them out
 * and records each one. Runs hourly from /api/cron/ops-watchdog. Turn off with
 * OPS_WATCHDOG=off. A repair that fails emails the founder at most once a day per check.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { listAdminEmails } from "@/lib/auth/platformAdmin";
import { processContactJobs } from "@/lib/supportAgent/jobs.server";
import { liveSupportDeps, sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { composeReply } from "@/lib/supportAgent/replies";
import { finalizeReply } from "@/lib/supportAgent/kernel";
import { takeStatusSample } from "@/lib/status/statusSample.server";
import { CUSTOMER_NOTICES_HEARTBEAT, runCustomerNotices } from "./customerNotices.server";
<<<<<<< HEAD
import { ANOMALY_WINDOWS, OPS_METRIC_HINT, OPS_METRIC_LABEL, describeAnomaly, detectAnomalies, rollingDailyCounts, type Anomaly, type OpsMetric } from "./anomaly";
=======
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c
import { OPS_CHECK_LABEL, OPS_WATCHDOG_LIMITS, describeRepair, planOpsRepairs, shouldAlert, wasEscalated, type OpsCheck, type OpsFacts, type OpsRepair } from "./opsWatchdog";

export const OPS_RECOVERED_ACTION = "ops_watchdog_recovered";
export const OPS_ALERT_ACTION = "ops_watchdog_alert";
<<<<<<< HEAD
export const OPS_ANOMALY_ACTION = "ops_anomaly_alert";
const SUPPORT_SOURCES = ["support_email", "support_chat", "contact"];

export interface OpsWatchdogRun {
  skipped?: true;
  repairs: Array<{ check: OpsCheck; action: OpsRepair["action"]; ok: boolean; detail: string }>;
  /** Unusual activity found this run (alerted at most once a day per metric). */
  anomalies?: Array<{ metric: OpsMetric; detail: string; alerted: boolean }>;
}
=======

export interface OpsWatchdogRun { skipped?: true; repairs: Array<{ check: OpsCheck; action: OpsRepair["action"]; ok: boolean; detail: string }> }
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c

export function opsWatchdogEnabled(): boolean {
  return (process.env.OPS_WATCHDOG ?? "").trim().toLowerCase() !== "off";
}

async function gatherFacts(now: Date): Promise<OpsFacts> {
  const since = new Date(now.getTime() - OPS_WATCHDOG_LIMITS.failedLookbackDays * 86_400_000);
  const [running, oldestDue, failed, lastSample, lastNotices] = await Promise.all([
    prisma.agentJob.findMany({ where: { status: "running", type: "CONTACT_RESOLUTION" }, select: { id: true, attempts: true, updatedAt: true }, take: 200 }),
    prisma.agentJob.findFirst({ where: { status: "pending", type: "CONTACT_RESOLUTION", attempts: { lt: OPS_WATCHDOG_LIMITS.supportMaxAttempts }, runAt: { lte: now } }, orderBy: { runAt: "asc" }, select: { runAt: true } }),
    prisma.agentJob.findMany({ where: { status: "failed", type: "CONTACT_RESOLUTION", updatedAt: { gte: since } }, select: { id: true, leadId: true, updatedAt: true, result: true }, take: 50 }),
    prisma.statusSample.findFirst({ orderBy: { takenAt: "desc" }, select: { takenAt: true } }),
    prisma.auditLog.findFirst({ where: { action: CUSTOMER_NOTICES_HEARTBEAT }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  return {
    now,
    runningSupportJobs: running,
    oldestDueSupportJobAt: oldestDue?.runAt ?? null,
    failedSupportJobs: failed.map((j) => ({ id: j.id, leadId: j.leadId, updatedAt: j.updatedAt, escalated: wasEscalated(j.result) })),
    lastStatusSampleAt: lastSample?.takenAt ?? null,
    lastCustomerNoticesRunAt: lastNotices?.createdAt ?? null,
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
    case "take_status_sample":
      await takeStatusSample();
      return;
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
    text: `The ops watchdog found a problem and could not repair it on its own.\n\nCheck: ${OPS_CHECK_LABEL[check]}\nError: ${error}\n\nIt will try again every hour; you'll get at most one email a day for this check. Open the founder console to look: https://visionxixlabs.com/founder/operations`,
  });
}

export async function runOpsWatchdog(now = new Date()): Promise<OpsWatchdogRun> {
  if (!opsWatchdogEnabled()) return { skipped: true, repairs: [] };
  const plan = planOpsRepairs(await gatherFacts(now));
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
<<<<<<< HEAD
  let anomalies: OpsWatchdogRun["anomalies"] = [];
  try { anomalies = await checkAnomalies(now); } catch { /* best-effort: never blocks repairs */ }
  return { repairs, anomalies };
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
    text: `The ops watchdog noticed something unusual. Nothing was changed.\n\n${detail}\n\n${OPS_METRIC_HINT[a.metric]}\n\nYou'll get at most one email a day for this. Founder console: https://visionxixlabs.com/founder/support`,
  });
  return true;
=======
  return { repairs };
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c
}
