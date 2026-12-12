/**
 * Daily: emails owners, admins and finance viewers when the workspace's prepaid AI credit runs out
 * within 5 days at this month's pace, and again when it is used up (rules in creditRunwayNotice.ts).
 * Each send is an AuditLog row `credit_runway_notice_sent` { organizationId, key, recipients }, which
 * is how the next run knows it was sent. Off with CREDIT_RUNWAY_NOTICES=off, and while credit can't
 * be bought (self-service billing or credit checkout off): a warning with nothing to do about it helps nobody.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { finalizeReply } from "@/lib/supportAgent/kernel";
import { readCurrentAIAllowance } from "./currentAIAllowance";
import { creditPacksOnSale } from "./desktopStatementRead";
import { isSelfServiceBillingEnabled } from "./publicPlanCatalog";
import { creditCheckoutMode } from "./stripeHelper";
import { CREDIT_RUNWAY_ACTION, parseSentRunwayKey, planCreditRunwayNotice, type CreditRunwayKind } from "./creditRunwayNotice";

export async function runCreditRunwayNotices(now = new Date()): Promise<Array<{ organizationId: string; kind: CreditRunwayKind; sent: boolean }>> {
  if (process.env.CREDIT_RUNWAY_NOTICES === "off") return [];
  if (!isSelfServiceBillingEnabled() || creditCheckoutMode() === null) return [];
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const active = await prisma.usageEvent.groupBy({ by: ["organizationId"], where: { eventKind: "ai_invocation", billedCents: { gt: 0 }, createdAt: { gte: start } }, _count: { _all: true } });
  if (active.length === 0) return [];
  const rows = await prisma.auditLog.findMany({ where: { action: CREDIT_RUNWAY_ACTION, createdAt: { gte: start } }, select: { metadata: true } });
  const sentByOrg = new Map<string, Set<string>>();
  for (const r of rows) {
    const s = parseSentRunwayKey(r.metadata);
    if (s) sentByOrg.set(s.organizationId, (sentByOrg.get(s.organizationId) ?? new Set()).add(s.key));
  }
  const packs = creditPacksOnSale();
  const results: Array<{ organizationId: string; kind: CreditRunwayKind; sent: boolean }> = [];
  for (const { organizationId } of active) {
    const allowance = await readCurrentAIAllowance(prisma, organizationId, now);
    // An unreadable balance sends nothing: never warn on a guess.
    if (!allowance.available || allowance.poolCents <= 0) continue;
    const notice = planCreditRunwayNotice({ usedCents: allowance.usedCents, leftCents: allowance.includedRemainingCents, packs, now }, sentByOrg.get(organizationId) ?? new Set());
    if (!notice) continue;
    const members = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin", "finance_viewer"] } }, select: { userId: true } });
    const users = members.length ? await prisma.user.findMany({ where: { id: { in: members.map((m) => m.userId) } }, select: { email: true, name: true } }) : [];
    let delivered = 0;
    for (const u of users) {
      try {
        if (await sendSupportEmail({ to: u.email, subject: notice.subject, text: finalizeReply({ body: notice.body, greetingName: u.name, disclose: false }) })) delivered += 1;
      } catch { /* one failed address never blocks the others */ }
    }
    // Recorded only when someone got it, so a mail outage is retried next run.
    if (delivered > 0) await logAudit({ action: CREDIT_RUNWAY_ACTION, actor: "system", metadata: { organizationId, kind: notice.kind, key: notice.key, recipients: delivered } });
    results.push({ organizationId, kind: notice.kind, sent: delivered > 0 });
  }
  return results;
}
