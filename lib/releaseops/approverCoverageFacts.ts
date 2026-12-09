import "server-only";

import { prisma } from "@/lib/db";
import type { AcFacts } from "./approverCoverage";

/**
 * Facts for approver coverage (lib/releaseops/approverCoverage.ts). Never throws: null when environments,
 * rules, groups or members can't be read (the panel is then hidden, never shown as clear). Last-use times are
 * read on their own; when they fail, quiet approvers are simply not judged and the panel says so.
 */
export async function readApproverCoverageFacts(organizationId: string): Promise<AcFacts | null> {
  try {
    const [environments, groups, members] = await Promise.all([
      prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, tier: true, approvalPolicyId: true, approverGroupId: true }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 200 }),
      prisma.approverGroup.findMany({ where: { organizationId }, select: { id: true, slug: true, name: true, memberUserIds: true }, take: 50 }),
      prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, select: { userId: true, role: true }, take: 2000 }),
    ]);
    const policyIds = environments.flatMap((e) => (e.approvalPolicyId ? [e.approvalPolicyId] : []));
    const policies = policyIds.length ? await prisma.axiomApprovalPolicy.findMany({ where: { organizationId, id: { in: policyIds } }, select: { id: true, requiredApprovals: true, enabled: true } }) : [];
    const required = (id: string | null) => { const p = id ? policies.find((x) => x.id === id) : undefined; return p?.enabled ? p.requiredApprovals : 0; };

    let activityRead = true;
    const lastActive = new Map<string, Date | null>();
    try {
      const rows = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, select: { userId: true, lastActiveAt: true }, take: 2000 });
      for (const r of rows) lastActive.set(r.userId, r.lastActiveAt ?? null);
    } catch { activityRead = false; }

    const ids = [...new Set([...members.map((m) => m.userId), ...groups.flatMap((g) => g.memberUserIds)])];
    const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
    const labels: Record<string, string> = {};
    for (const u of users) labels[u.id] = u.name || u.email || "A member";

    return {
      environments: environments.map((e) => ({ id: e.id, name: e.name, tier: String(e.tier), required: required(e.approvalPolicyId ?? null), approverGroupId: e.approverGroupId ?? null })),
      groups: groups.map((g) => ({ id: g.id, slug: g.slug, name: g.name, memberUserIds: g.memberUserIds })),
      members: members.map((m) => ({ userId: m.userId, role: m.role, lastActiveAt: lastActive.get(m.userId) ?? null })),
      labels,
      activityRead,
    };
  } catch {
    return null;
  }
}
