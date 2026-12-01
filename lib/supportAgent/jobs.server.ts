/**
 * Runs pending contact-form jobs through V19 Support. Called right after a form is
 * submitted (inline, after the response) and by the every-5-minutes cron, which
 * retries anything that failed. Jobs are claimed with a compare-and-set, so two
 * runners never answer the same request twice.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { handleSupportMessage } from "./conversation.server";

const MAX_JOBS_PER_RUN = 10;
const MAX_ATTEMPTS = 3;

export function unescapeFormText(s: unknown): string {
  return String(s ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

export async function processContactJobs(opts: { leadId?: string } = {}): Promise<Array<{ id: string; status: string; error?: string }>> {
  const now = new Date();
  const jobs = await prisma.agentJob.findMany({
    where: { status: "pending", type: "CONTACT_RESOLUTION", attempts: { lt: MAX_ATTEMPTS }, runAt: { lte: now }, ...(opts.leadId ? { leadId: opts.leadId } : {}) },
    orderBy: { runAt: "asc" },
    take: MAX_JOBS_PER_RUN,
  });
  const results: Array<{ id: string; status: string; error?: string }> = [];
  for (const job of jobs) {
    const claimed = await prisma.agentJob.updateMany({ where: { id: job.id, status: "pending", attempts: job.attempts }, data: { status: "running", attempts: { increment: 1 }, lastError: null } });
    if (claimed.count !== 1) continue;
    try {
      const lead = await prisma.lead.findUnique({ where: { id: job.leadId } });
      if (!lead || lead.source !== "contact") {
        await prisma.agentJob.update({ where: { id: job.id }, data: { status: "failed", lastError: "Contact record unavailable" } });
        results.push({ id: job.id, status: "failed", error: "Contact record unavailable" });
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
      await prisma.agentJob.update({ where: { id: job.id }, data: { status: "completed", result: { status: handled.result.status, intent: handled.result.intent, actions: handled.result.actions, delivered: handled.delivered } as object } });
      results.push({ id: job.id, status: "completed" });
    } catch (e) {
      const retry = job.attempts + 1 < MAX_ATTEMPTS;
      await prisma.agentJob.update({ where: { id: job.id }, data: { status: retry ? "pending" : "failed", runAt: new Date(Date.now() + 10 * 60_000), lastError: e instanceof Error ? e.message.slice(0, 300) : "failed" } });
      await logAudit({ leadId: job.leadId, action: "support_job_failed", actor: "system", metadata: { jobId: job.id, retry } });
      results.push({ id: job.id, status: retry ? "retry" : "failed", error: "Support job failed" });
    }
  }
  return results;
}
