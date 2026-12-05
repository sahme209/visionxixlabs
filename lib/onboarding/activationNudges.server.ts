/** Sends the daily activation nudges planned by `activationNudges.ts` to each stalled workspace's owners. */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { finalizeReply } from "@/lib/supportAgent/kernel";
import { ACTIVATION_NUDGE_ACTION, isActivationNudgeKind, nudgeKey, planActivationNudges, reminderTiming, type ActivationNudgeKind, type WorkspaceProgress } from "./activationNudges";
import { readPendingAdminInvites } from "./firstDeployFacts.server";

const DAY = 86_400_000;
const MAX_RECIPIENTS = 3;

/**
 * Workspaces whose first owner joined in the last 60 days, with when they connected a repository
 * and first deployed. Deployed workspaces also carry their accepted owner/admin count and, when
 * they have fewer than two, the newest owner or admin invitation still waiting to be accepted.
 */
export async function readRecentWorkspaceProgress(now: Date): Promise<WorkspaceProgress[]> {
  const owners = await prisma.orgMembership.findMany({ where: { role: "owner", createdAt: { gte: new Date(now.getTime() - 60 * DAY) } }, select: { organizationId: true, createdAt: true }, take: 20_000 });
  const created = new Map<string, Date>();
  for (const o of owners) { const c = created.get(o.organizationId); if (!c || o.createdAt < c) created.set(o.organizationId, o.createdAt); }
  const orgs = [...created.keys()];
  if (orgs.length === 0) return [];
  const [repos, deploys] = await Promise.all([
    prisma.repository.groupBy({ by: ["organizationId"], where: { organizationId: { in: orgs } }, _min: { createdAt: true } }),
    prisma.deploymentExecution.groupBy({ by: ["organizationId"], where: { organizationId: { in: orgs } }, _min: { createdAt: true } }),
  ]);
  const repo = new Map(repos.map((r) => [r.organizationId, r._min.createdAt]));
  const dep = new Map(deploys.map((d) => [d.organizationId, d._min.createdAt]));
  const deployed = orgs.filter((o) => dep.get(o));
  const admins = deployed.length
    ? await prisma.orgMembership.groupBy({ by: ["organizationId"], where: { organizationId: { in: deployed }, role: { in: ["owner", "admin"] }, acceptedAt: { not: null } }, _count: { _all: true } })
    : [];
  const approvers = new Map(admins.map((a) => [a.organizationId, a._count._all]));
  const pending = new Map<string, { email: string; expiresAt: Date } | null>();
  // Invitations are read only where the approver reminder could go out today.
  for (const o of deployed.filter((o) => (approvers.get(o) ?? 0) < 2 && reminderTiming("no_approver", dep.get(o)!, now) === "due")) {
    const newest = (await readPendingAdminInvites(o, now))[0];
    pending.set(o, newest ? { email: newest.email, expiresAt: newest.expiresAt } : null);
  }
  return orgs.map((organizationId) => ({
    organizationId,
    createdAt: created.get(organizationId)!,
    firstRepoAt: repo.get(organizationId) ?? null,
    firstDeployAt: dep.get(organizationId) ?? null,
    ...(dep.get(organizationId) ? { approvers: approvers.get(organizationId) ?? 0, pendingApproverInvite: pending.get(organizationId) ?? null } : {}),
  }));
}

/** Keys (`org:kind`) of activation nudges already sent. */
export async function readSentActivationNudges(): Promise<Array<{ organizationId: string; kind: ActivationNudgeKind; at: Date }>> {
  const rows = await prisma.auditLog.findMany({ where: { action: ACTIVATION_NUDGE_ACTION }, select: { metadata: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 20_000 });
  return rows.flatMap((r) => {
    const m = (r.metadata ?? {}) as Record<string, unknown>;
    return typeof m.organizationId === "string" && isActivationNudgeKind(m.kind) ? [{ organizationId: m.organizationId, kind: m.kind, at: r.createdAt }] : [];
  });
}

export async function runActivationNudges(now = new Date()): Promise<number> {
  if (process.env.ACTIVATION_NUDGES === "off") return 0;
  const [progress, sent] = await Promise.all([readRecentWorkspaceProgress(now), readSentActivationNudges()]);
  const plan = planActivationNudges(progress, new Set(sent.map((s) => nudgeKey(s.organizationId, s.kind))), now);
  let delivered = 0;
  for (const n of plan) {
    try {
      const members = await prisma.orgMembership.findMany({ where: { organizationId: n.organizationId, role: "owner", acceptedAt: { not: null } }, select: { userId: true }, take: MAX_RECIPIENTS });
      const users = members.length ? await prisma.user.findMany({ where: { id: { in: members.map((m) => m.userId) } }, select: { email: true, name: true, emailVerifiedAt: true, passwordHash: true } }) : [];
      // Password accounts must have verified their address; OAuth accounts arrive verified by the provider.
      let recipients = 0;
      for (const u of users.filter((x) => x.emailVerifiedAt || !x.passwordHash)) {
        if (await sendSupportEmail({ to: u.email, subject: n.subject, text: finalizeReply({ body: n.body, greetingName: u.name, disclose: false }) })) recipients += 1;
      }
      if (recipients > 0) {
        delivered += 1;
        await logAudit({ action: ACTIVATION_NUDGE_ACTION, actor: "system", metadata: { organizationId: n.organizationId, kind: n.kind, recipients } });
      }
    } catch { /* retried on the next daily run */ }
  }
  return delivered;
}
