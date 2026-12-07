/**
 * Keeps V19's scheduled jobs running without a person. Called from the hourly ops watchdog:
 *   1. A job whose last run failed, never finished or didn't happen is re-run by the watchdog itself,
 *      if it is safe to repeat (RECOVERY_SAFE), with backoff: at once, then after 1 h, then 2 h.
 *      Each re-run is recorded before it starts (audit ops_engine_recovery) and its outcome after.
 *   2. Only when re-running is used up, or the job isn't safe to repeat, does the founder get an email:
 *      one email a run, at most one a day per job, saying what was already tried.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { listAdminEmails, isPlatformAdmin } from "@/lib/auth/platformAdmin";
import { withBackOfficeLinks } from "@/lib/backOffice/backOfficeKernel";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { loadAppEnv } from "@/lib/config/env";
import { shouldAlert } from "@/lib/ops/opsWatchdog";
import { readEngineOverview, type EngineOverview } from "./engineOverview.server";
import { composeEngineAlert, engineAlertJobs } from "./engineStatus";
import { ENGINE_RECOVERY_ACTION, ENGINE_RECOVERY_RESULT_ACTION, RECOVERY_SAFE, planEngineRecovery, recoveryNote, rerunConfigured } from "./engineRecovery";

export { ENGINE_RECOVERY_ACTION, ENGINE_RECOVERY_RESULT_ACTION };

export const ENGINE_ALERT_ACTION = "ops_engine_alert";
const ENGINE_URL = "https://visionxixlabs.com/founder/engine";
/** A re-run gets this long to answer; routes stop at 300 s but most finish in seconds. */
const RERUN_TIMEOUT_MS = 100_000;

export type EngineAlertResult =
  | { retried: Array<{ job: string; outcome: string }>; waiting: number; alerted: number; needYou: number }
  | "unavailable";

export interface EngineAlertDeps {
  readOverview: (now: Date) => Promise<EngineOverview>;
  lastAlertAt: (job: string) => Promise<Date | null>;
  record: (job: string, state: string) => Promise<void>;
  recipient: () => string | null;
  send: (to: string, subject: string, text: string) => Promise<void>;
  /** Past re-run times by job, from the last day. */
  recoveryAttempts: (since: Date) => Promise<Map<string, Date[]>>;
  /** Written before a re-run starts; a failure here means the re-run doesn't start. */
  recordAttempt: (job: string, attempt: number, state: string) => Promise<void>;
  recordResult: (job: string, attempt: number, outcome: string) => Promise<void>;
  /** Null when this server can't call its own jobs (no cron secret or app address). */
  rerun: ((path: string) => Promise<string>) | null;
}

function liveRerun(): EngineAlertDeps["rerun"] {
  const secret = process.env.CRON_SECRET?.trim();
  const base = loadAppEnv().appUrl.trim().replace(/\/+$/, "");
  if (!secret || !rerunConfigured(secret, base)) return null;
  return async (path) => {
    try {
      const res = await fetch(`${base}${path}`, {
        method: "GET",
        headers: { authorization: `Bearer ${secret}`, "user-agent": "v19-ops-watchdog" },
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(RERUN_TIMEOUT_MS),
      });
      return res.ok ? "ok" : `http_${res.status}`;
    } catch (e) {
      return e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "timeout" : "unreachable";
    }
  };
}

const liveDeps = (): EngineAlertDeps => ({
  readOverview: (now) => readEngineOverview(now),
  lastAlertAt: async (job) => (await prisma.auditLog.findFirst({ where: { action: ENGINE_ALERT_ACTION, metadata: { path: ["job"], equals: job } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }))?.createdAt ?? null,
  record: (job, state) => logAudit({ action: ENGINE_ALERT_ACTION, actor: "system", metadata: { job, state } }).then(() => undefined),
  recipient: () => process.env.SUPPORT_ESCALATION_EMAIL?.trim() || listAdminEmails()[0] || null,
  send: async (to, subject, text) => { await sendSupportEmail({ to, subject, text: isPlatformAdmin(to) ? withBackOfficeLinks(text, process.env) : text }); },
  recoveryAttempts: async (since) => {
    const rows = await prisma.auditLog.findMany({ where: { action: ENGINE_RECOVERY_ACTION, createdAt: { gte: since } }, select: { createdAt: true, metadata: true }, take: 500 });
    const out = new Map<string, Date[]>();
    for (const r of rows) {
      const job = (r.metadata as { job?: unknown } | null)?.job;
      if (typeof job === "string") out.set(job, [...(out.get(job) ?? []), r.createdAt]);
    }
    return out;
  },
  // Written straight to the audit table (logAudit swallows errors): an attempt that can't be counted
  // must not run, or the backoff could be skipped.
  recordAttempt: async (job, attempt, state) => {
    await prisma.auditLog.create({ data: { action: ENGINE_RECOVERY_ACTION, actor: "system", metadata: { job, attempt, state } } });
  },
  recordResult: (job, attempt, outcome) => logAudit({ action: ENGINE_RECOVERY_RESULT_ACTION, actor: "system", metadata: { job, attempt, outcome } }).then(() => undefined),
  rerun: liveRerun(),
});

export async function alertEngineJobs(now: Date, deps: EngineAlertDeps = liveDeps()): Promise<EngineAlertResult> {
  const overview = await deps.readOverview(now);
  if (!overview.recorded) return "unavailable";

  // 1. Recover what can be recovered.
  const canRerun = deps.rerun !== null;
  const attempts = canRerun ? await deps.recoveryAttempts(new Date(now.getTime() - 24 * 60 * 60_000)) : new Map<string, Date[]>();
  const plan = planEngineRecovery(overview.jobs, attempts, now, canRerun ? RECOVERY_SAFE : new Set());
  const retries = plan.filter((d) => d.action === "retry");
  const retried = await Promise.all(retries.map(async (d) => {
    const attempt = d.tries + 1;
    try { await deps.recordAttempt(d.job.path, attempt, d.job.state); } catch { return { job: d.job.path, outcome: "not_started" }; }
    const outcome = await deps.rerun!(d.job.path);
    try { await deps.recordResult(d.job.path, attempt, outcome); } catch { /* best-effort: the run itself is in the engine records */ }
    return { job: d.job.path, outcome };
  }));

  // 2. Tell a person only about what recovery can't fix.
  const handOff = new Map(plan.filter((d) => d.action === "gave_up" || d.action === "not_safe").map((d) => [d.job.path, d]));
  const needYou = engineAlertJobs(overview.jobs).filter((j) => handOff.has(j.path));
  const fresh = [];
  for (const j of needYou) {
    if (shouldAlert(await deps.lastAlertAt(j.path), now)) fresh.push(j);
  }
  const waiting = plan.filter((d) => d.action === "wait").length;
  const to = deps.recipient();
  if (!fresh.length || !to) return { retried, waiting, alerted: 0, needYou: needYou.length };
  const notes = new Map(fresh.map((j) => [j.path, recoveryNote(handOff.get(j.path)!, canRerun)]));
  const { subject, text } = composeEngineAlert(fresh, ENGINE_URL, notes);
  await deps.send(to, subject, text);
  for (const j of fresh) {
    try { await deps.record(j.path, j.state); } catch { /* best-effort: worst case one extra email tomorrow */ }
  }
  return { retried, waiting, alerted: fresh.length, needYou: needYou.length };
}
