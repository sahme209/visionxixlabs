import "server-only";
/**
 * The V19 side of sign in with V19 for protected addresses: checks the person and the address, then hands back a
 * 2-minute token the app's server turns into its own cookie. Rules in hostingMemberAccess.ts.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { cleanFacts } from "@/lib/hosting/hostingKernel";
import { defaultHost } from "@/lib/hosting/hostingPlatform";
import { HANDOFF_SECONDS, accessDecision, memberAccessKey, memberAccessSecret, memberSignInOf, signAccess, type AccessRefusal, type AccessRequest } from "@/lib/hosting/hostingMemberAccess";

/** Every address the slot answers on: its default address on each server it runs on plus the domains it was given. */
async function slotHosts(organizationId: string, appId: string, slot: string): Promise<Set<string>> {
  const rollouts = await prisma.hostingRollout.findMany({ where: { organizationId, appId, slot, status: { not: "removed" } }, orderBy: { createdAt: "desc" }, take: 20, select: { serverId: true, domains: true } });
  const serverIds = [...new Set(rollouts.map((r) => r.serverId))];
  const servers = serverIds.length ? await prisma.hostingServer.findMany({ where: { organizationId, id: { in: serverIds } }, select: { id: true, facts: true } }) : [];
  const hosts = new Set<string>();
  for (const r of rollouts) for (const d of r.domains) hosts.add(d.toLowerCase());
  for (const s of servers) { const h = defaultHost(slot, cleanFacts(s.facts).publicIp); if (h) hosts.add(h); }
  return hosts;
}

export async function grantMemberAccess(person: { organizationId: string; userId: string }, req: AccessRequest, now = new Date()): Promise<{ ok: true; location: string } | { ok: false; refusal: AccessRefusal }> {
  const app = await prisma.hostingApp.findUnique({ where: { id: req.appId }, select: { id: true, name: true, organizationId: true, routing: true } });
  const sameWorkspace = Boolean(app && app.organizationId === person.organizationId);
  const member = app && sameWorkspace ? memberSignInOf(app.routing) : null;
  const hostBelongs = app && member ? (await slotHosts(app.organizationId, app.id, req.slot)).has(req.host) : false;
  const secret = memberAccessSecret();
  const decision = accessDecision({ appFound: Boolean(app), sameWorkspace, memberSignInOn: Boolean(member), hostBelongs, secretSet: Boolean(secret) });
  if (!decision.ok) return decision;
  const key = memberAccessKey(secret as string, app!.id, member!.version);
  const token = signAccess(key, { t: "h", a: app!.id, s: req.slot, h: req.host, v: member!.version, e: Math.floor(now.getTime() / 1000) + HANDOFF_SECONDS });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: app!.organizationId, kind: "hosting.member_access_granted", subjectKind: "hosting_app", subjectId: app!.id, actorUserId: person.userId,
    summary: `Opened ${req.host} (${app!.name}) signed in with V19`, detailJson: { host: req.host, slot: req.slot },
  }).catch(() => undefined);
  return { ok: true, location: `https://${req.host}/.v19/access?t=${encodeURIComponent(token)}&next=${encodeURIComponent(req.next)}` };
}
