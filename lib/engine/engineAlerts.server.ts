/**
 * Emails the founder when scheduled jobs keep failing or stop running on time.
 * Called from the hourly ops watchdog. At most one email a day per job; nothing is changed.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { listAdminEmails, isPlatformAdmin } from "@/lib/auth/platformAdmin";
import { withBackOfficeLinks } from "@/lib/backOffice/backOfficeKernel";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { shouldAlert } from "@/lib/ops/opsWatchdog";
import { readEngineOverview, type EngineOverview } from "./engineOverview.server";
import { composeEngineAlert, engineAlertJobs } from "./engineStatus";

export const ENGINE_ALERT_ACTION = "ops_engine_alert";
const ENGINE_URL = "https://visionxixlabs.com/founder/engine";

export type EngineAlertResult = { alerted: number; needYou: number } | "unavailable";

export interface EngineAlertDeps {
  readOverview: (now: Date) => Promise<EngineOverview>;
  lastAlertAt: (job: string) => Promise<Date | null>;
  record: (job: string, state: string) => Promise<void>;
  recipient: () => string | null;
  send: (to: string, subject: string, text: string) => Promise<void>;
}

const liveDeps: EngineAlertDeps = {
  readOverview: (now) => readEngineOverview(now),
  lastAlertAt: async (job) => (await prisma.auditLog.findFirst({ where: { action: ENGINE_ALERT_ACTION, metadata: { path: ["job"], equals: job } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }))?.createdAt ?? null,
  record: (job, state) => logAudit({ action: ENGINE_ALERT_ACTION, actor: "system", metadata: { job, state } }).then(() => undefined),
  recipient: () => process.env.SUPPORT_ESCALATION_EMAIL?.trim() || listAdminEmails()[0] || null,
  send: async (to, subject, text) => { await sendSupportEmail({ to, subject, text: isPlatformAdmin(to) ? withBackOfficeLinks(text, process.env) : text }); },
};

export async function alertEngineJobs(now: Date, deps: EngineAlertDeps = liveDeps): Promise<EngineAlertResult> {
  const overview = await deps.readOverview(now);
  if (!overview.recorded) return "unavailable";
  const needYou = engineAlertJobs(overview.jobs);
  const fresh = [];
  for (const j of needYou) {
    if (shouldAlert(await deps.lastAlertAt(j.path), now)) fresh.push(j);
  }
  const to = deps.recipient();
  if (!fresh.length || !to) return { alerted: 0, needYou: needYou.length };
  const { subject, text } = composeEngineAlert(fresh, ENGINE_URL);
  await deps.send(to, subject, text);
  for (const j of fresh) {
    try { await deps.record(j.path, j.state); } catch { /* best-effort: worst case one extra email tomorrow */ }
  }
  return { alerted: fresh.length, needYou: needYou.length };
}
