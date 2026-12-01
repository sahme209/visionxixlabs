/** Sends the daily onboarding nudges planned by `onboardingNudges.ts`. */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { finalizeReply } from "@/lib/supportAgent/kernel";
import { ONBOARDING_NUDGE_ACTION, planOnboardingNudges } from "./onboardingNudges";

const DAY = 86_400_000;

export async function runOnboardingNudges(now = new Date()): Promise<number> {
  if (process.env.ONBOARDING_NUDGES === "off") return 0;
  const users = await prisma.user.findMany({
    where: { createdAt: { gte: new Date(now.getTime() - 14 * DAY), lte: new Date(now.getTime() - 2 * DAY) } },
    select: { id: true, email: true, name: true, createdAt: true, emailVerifiedAt: true, passwordHash: true },
    take: 500,
  });
  // Password accounts must have verified their address; OAuth accounts arrive verified by the provider.
  const eligible = users.filter((u) => u.emailVerifiedAt || !u.passwordHash);
  if (eligible.length === 0) return 0;
  const ids = eligible.map((u) => u.id);
  const [memberships, nudged] = await Promise.all([
    prisma.orgMembership.findMany({ where: { userId: { in: ids }, acceptedAt: { not: null } }, select: { userId: true } }),
    prisma.auditLog.findMany({ where: { action: ONBOARDING_NUDGE_ACTION, createdAt: { gte: new Date(now.getTime() - 30 * DAY) } }, select: { metadata: true } }),
  ]);
  const withWorkspace = new Set(memberships.map((m) => m.userId));
  const done = new Set(nudged.map((n) => (n.metadata as { userId?: unknown } | null)?.userId).filter((x): x is string => typeof x === "string"));
  const plan = planOnboardingNudges(eligible.map((u) => ({ userId: u.id, createdAt: u.createdAt, hasWorkspace: withWorkspace.has(u.id) })), done, now);
  let sent = 0;
  for (const n of plan) {
    const u = eligible.find((x) => x.id === n.userId);
    if (!u) continue;
    try {
      if (await sendSupportEmail({ to: u.email, subject: n.subject, text: finalizeReply({ body: n.body, greetingName: u.name, disclose: false }) })) {
        sent += 1;
        await logAudit({ action: ONBOARDING_NUDGE_ACTION, actor: "system", metadata: { userId: n.userId, kind: n.kind } });
      }
    } catch { /* retried on the next daily run */ }
  }
  return sent;
}
