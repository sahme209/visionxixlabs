import "server-only";
/**
 * Makes a share link for one protected address of an app (rules in hostingShareLinks.ts). Members who may deploy;
 * audited as hosting.share_link_created with the address and how long, never the link itself.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { cleanFacts } from "@/lib/hosting/hostingKernel";
import { defaultHost } from "@/lib/hosting/hostingPlatform";
import { routingOf } from "@/lib/hosting/hostingRouting";
import { memberAccessKey, memberAccessSecret, memberSignInOf, safeNext, signAccess } from "@/lib/hosting/hostingMemberAccess";
import { shareDecision, shareHoursLabel, shareHoursOf, shareableSlot, type ShareRefusal } from "@/lib/hosting/hostingShareLinks";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export type ShareLinkResult = { ok: true; url: string; endsAt: string } | { ok: false; error: ShareRefusal | "app_not_found" };

export async function createShareLink(ctx: { organizationId: string; userId: string }, appId: string, body: { rolloutId?: unknown; hours?: unknown; path?: unknown }, now = new Date()): Promise<ShareLinkResult> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const hours = shareHoursOf(body.hours);
  const rollout = typeof body.rolloutId === "string" && ID_RE.test(body.rolloutId)
    ? await prisma.hostingRollout.findFirst({ where: { id: body.rolloutId, appId: app.id, organizationId: ctx.organizationId, removedAt: null }, select: { slot: true, kind: true, serverId: true, environmentId: true, domains: true } })
    : null;
  const [server, env] = rollout ? await Promise.all([
    prisma.hostingServer.findFirst({ where: { id: rollout.serverId, organizationId: ctx.organizationId }, select: { facts: true } }),
    rollout.environmentId ? prisma.environment.findFirst({ where: { id: rollout.environmentId, organizationId: ctx.organizationId }, select: { tier: true } }) : Promise.resolve(null),
  ]) : [null, null];
  const host = rollout ? (rollout.domains[0]?.toLowerCase() ?? (server ? defaultHost(rollout.slot, cleanFacts(server.facts).publicIp) : null)) : null;
  const member = memberSignInOf(app.routing);
  const secret = memberAccessSecret();
  const decision = shareDecision({
    hours, slotFound: Boolean(rollout), host,
    protectedSlot: rollout ? shareableSlot({ kind: rollout.kind, protect: routingOf(app.routing).protect, tier: env?.tier ?? null }) : false,
    memberSignInOn: Boolean(member), secretSet: Boolean(secret),
  });
  if (!decision.ok) return decision;
  const e = Math.floor(now.getTime() / 1000) + hours! * 3600;
  const token = signAccess(memberAccessKey(secret!, app.id, member!.version), { t: "s", a: app.id, s: rollout!.slot, h: host!, v: member!.version, e });
  const next = safeNext(body.path);
  const endsAt = new Date(e * 1000).toISOString();
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.share_link_created", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `Made a share link to ${host} (${app.name}) for ${shareHoursLabel(hours!)}`, detailJson: { host, slot: rollout!.slot, hours, endsAt },
  }).catch(() => undefined);
  return { ok: true, url: `https://${host}/.v19/access?t=${encodeURIComponent(token)}&next=${encodeURIComponent(next)}`, endsAt };
}
