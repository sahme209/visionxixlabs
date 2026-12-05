/**
 * Sends the daily automatic billing notices planned by `billingNotices.ts` to each workspace's
 * owners, admins and finance viewers, and records every send as an AuditLog row
 * (`billing_notice_sent`, metadata { organizationId, kind, key, recipients }). Workspaces emailed about
 * a failed payment in the last 60 days are read too, so a recovered payment gets its confirmation.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { finalizeReply } from "@/lib/supportAgent/kernel";
import { BILLING_NOTICE_ACTION, parseSentNotice, planBillingNotices, type PlannedNotice } from "./billingNotices";

const HISTORY_DAYS = 60;

export async function runBillingNotices(now = new Date()): Promise<Array<{ organizationId: string; kind: PlannedNotice["kind"]; sent: boolean }>> {
  if (process.env.BILLING_NOTICES === "off") return [];
  const rows = await prisma.auditLog.findMany({ where: { action: BILLING_NOTICE_ACTION, createdAt: { gte: new Date(now.getTime() - HISTORY_DAYS * 86_400_000) } }, select: { metadata: true, createdAt: true } });
  const sent = rows.map((r) => parseSentNotice(r.metadata, r.createdAt)).filter((s): s is NonNullable<typeof s> => s !== null);
  // Workspaces we emailed about a failed payment may be active again; they get one "it went through".
  const dunned = [...new Set(sent.filter((s) => s.kind === "payment_failed").map((s) => s.organizationId))];
  const plans = await prisma.tenantBillingPlan.findMany({
    where: { OR: [{ status: "trialing" }, { status: "past_due" }, { cancelAtPeriodEnd: true }, ...(dunned.length ? [{ organizationId: { in: dunned } }] : [])] },
    select: { organizationId: true, tier: true, status: true, trialEndsAt: true, currentPeriodEndsAt: true, cancelAtPeriodEnd: true },
  });
  if (plans.length === 0) return [];
  const notices = planBillingNotices(plans, sent, now);
  const results: Array<{ organizationId: string; kind: PlannedNotice["kind"]; sent: boolean }> = [];
  for (const n of notices) {
    const members = await prisma.orgMembership.findMany({ where: { organizationId: n.organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin", "finance_viewer"] } }, select: { userId: true } });
    const users = members.length ? await prisma.user.findMany({ where: { id: { in: members.map((m) => m.userId) } }, select: { email: true, name: true } }) : [];
    let delivered = 0;
    for (const u of users) {
      try {
        if (await sendSupportEmail({ to: u.email, subject: n.subject, text: finalizeReply({ body: n.body, greetingName: u.name, disclose: false }) })) delivered += 1;
      } catch { /* one failed address never blocks the others */ }
    }
    // Recorded only when at least one person got it, so a mail outage is retried next run.
    if (delivered > 0) await logAudit({ action: BILLING_NOTICE_ACTION, actor: "system", metadata: { organizationId: n.organizationId, kind: n.kind, key: n.key, recipients: delivered } });
    results.push({ organizationId: n.organizationId, kind: n.kind, sent: delivered > 0 });
  }
  return results;
}
