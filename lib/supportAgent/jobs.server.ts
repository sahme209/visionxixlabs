/**
 * Runs pending contact-form jobs through V19 Support. Called right after a form is
 * submitted (inline, after the response) and by the every-5-minutes cron, which
 * retries anything that failed. Jobs are claimed with a compare-and-set, so two
 * runners never answer the same request twice.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { handleSupportMessage, readSupportPayload } from "./conversation.server";

const MAX_JOBS_PER_RUN = 10;
const MAX_ATTEMPTS = 3;
/**
 * Stop claiming new jobs after this long, so a run never starts a job it cannot finish
 * inside the 300 s function limit (a job cut off mid-answer waits for the ops watchdog).
 * Unclaimed jobs stay pending for the next run.
 */
export const CONTACT_JOBS_BUDGET_MS = 200_000;

/**
 * True when V19 Support already saved a reply on this contact lead at or after the job
 * was created. A job can come back after its answer went out (the "completed" write
 * failed, or the run was cut off and the ops watchdog requeued it); answering again
 * would email the customer twice. Limit: if the reply was sent but saving it on the
 * lead also failed, this cannot see it.
 */
export function alreadyAnswered(fullPayload: unknown, jobCreatedAt: Date): boolean {
  const since = jobCreatedAt.getTime();
  return readSupportPayload(fullPayload, "contact_form").messages.some(
    (m) => m.role === "v19_support" && Date.parse(m.at) >= since,
  );
}

export function unescapeFormText(s: unknown): string {
  return String(s ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

export async function processContactJobs(opts: { leadId?: string; clock?: () => number } = {}): Promise<Array<{ id: string; status: string; error?: string }>> {
  const clock = opts.clock ?? Date.now;
  const started = clock();
  const now = new Date();
  const jobs = await prisma.agentJob.findMany({
    where: { status: "pending", type: "CONTACT_RESOLUTION", attempts: { lt: MAX_ATTEMPTS }, runAt: { lte: now }, ...(opts.leadId ? { leadId: opts.leadId } : {}) },
    orderBy: { runAt: "asc" },
    take: MAX_JOBS_PER_RUN,
  });
  const results: Array<{ id: string; status: string; error?: string }> = [];
  for (const job of jobs) {
    if (clock() - started >= CONTACT_JOBS_BUDGET_MS) {
      results.push({ id: job.id, status: "deferred" });
      continue;
    }
    let claimed: { count: number };
    try {
      claimed = await prisma.agentJob.updateMany({ where: { id: job.id, status: "pending", attempts: job.attempts }, data: { status: "running", attempts: { increment: 1 }, lastError: null } });
    } catch {
      continue; // still pending; the next run claims it
    }
    if (claimed.count !== 1) continue;
    try {
      const lead = await prisma.lead.findUnique({ where: { id: job.leadId } });
      if (!lead || lead.source !== "contact") {
        await prisma.agentJob.update({ where: { id: job.id }, data: { status: "failed", lastError: "Contact record unavailable" } });
        results.push({ id: job.id, status: "failed", error: "Contact record unavailable" });
        continue;
      }
      if (alreadyAnswered(lead.fullPayload, job.createdAt)) {
        await prisma.agentJob.update({ where: { id: job.id }, data: { status: "completed", result: { status: "already_answered" } as object } });
        results.push({ id: job.id, status: "already_answered" });
        continue;
      }
      const p = (lead.fullPayload as Record<string, unknown>) || {};
      const topic = unescapeFormText(p.topic);
      const handled = await handleSupportMessage({
        channel: "contact_form",
        leadId: lead.id,
        fromEmail: lead.email,
        fromName: unescapeFormText(p.name || lead.name || "") || null,
        subject: topic && topic !== "Not specified" ? topic : "",
        text: unescapeFormText(p.message),
      });
      // The answer has gone out: never turn a failed "completed" write into a retry, which
      // would answer (and email) again. Left "running", the watchdog requeues it and the
      // already-answered check above closes it without sending.
      try {
        await prisma.agentJob.update({ where: { id: job.id }, data: { status: "completed", result: { status: handled.result.status, intent: handled.result.intent, actions: handled.result.actions, delivered: handled.delivered } as object } });
        results.push({ id: job.id, status: "completed" });
      } catch {
        results.push({ id: job.id, status: "answered_unsaved" });
      }
    } catch (e) {
      const retry = job.attempts + 1 < MAX_ATTEMPTS;
      // Bookkeeping is best-effort per job: if it fails too, the job stays "running" and
      // the ops watchdog requeues it; the other jobs in this run still go ahead.
      try {
        await prisma.agentJob.update({ where: { id: job.id }, data: { status: retry ? "pending" : "failed", runAt: new Date(Date.now() + 10 * 60_000), lastError: e instanceof Error ? e.message.slice(0, 300) : "failed" } });
      } catch { /* watchdog requeues */ }
      try { await logAudit({ leadId: job.leadId, action: "support_job_failed", actor: "system", metadata: { jobId: job.id, retry } }); } catch { /* best-effort */ }
      results.push({ id: job.id, status: retry ? "retry" : "failed", error: "Support job failed" });
    }
  }
  return results;
}
