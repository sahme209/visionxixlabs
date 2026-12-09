import "server-only";
/**
 * Saving an app's routing rules (redirects, headers, password protection). Servers pick them up on their next
 * check-in and apply them without a redeploy. The password is stored only as a bcrypt hash; the server receives
 * that hash, never the password.
 */
import { hash } from "bcryptjs";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { describeRouting, routingOf, validateRouting, type RoutingRules } from "@/lib/hosting/hostingRouting";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
type Ctx = { organizationId: string; userId: string };

export interface RoutingView extends RoutingRules { passwordSet: boolean }

export function routingView(app: { routing: unknown; previewPasswordHash: string | null }): RoutingView {
  return { ...routingOf(app.routing), passwordSet: Boolean(app.previewPasswordHash) };
}

export async function saveRouting(ctx: Ctx, appId: string, raw: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, previewPasswordHash: true, routing: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const checked = validateRouting(raw);
  if (!checked.ok) return checked;
  const passwordHash = checked.password === undefined ? app.previewPasswordHash : checked.password === null ? null : await hash(checked.password, 10);
  const rules = checked.rules;
  if (rules.domainRedirects.length) {
    // Both ends must be this app's own custom domains, so a redirect never captures someone else's address.
    const targets = await prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId: ctx.organizationId }, select: { domains: true } });
    const own = new Set(targets.flatMap((t) => t.domains));
    if (rules.domainRedirects.some((r) => !own.has(r.from) || !own.has(r.to))) return { ok: false, error: "domain_redirect_not_app_domain" };
  }
  if (rules.maintenance.environmentIds.length) {
    // Only environments this app is deployed to can be put in maintenance.
    const targets = await prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId: ctx.organizationId }, select: { environmentId: true } });
    const own = new Set(targets.map((t) => t.environmentId));
    if (rules.maintenance.environmentIds.some((id) => !own.has(id))) return { ok: false, error: "maintenance_not_app_environment" };
  }
  const before = routingOf(app.routing).maintenance.environmentIds;
  const maintenance = { environmentIds: [...rules.maintenance.environmentIds], message: rules.maintenance.message, allowIps: [...rules.maintenance.allowIps] };
  await prisma.hostingApp.update({ where: { id: app.id }, data: { routing: { redirects: rules.redirects.map((r) => ({ ...r })), rewrites: rules.rewrites.map((r) => ({ ...r })), domainRedirects: rules.domainRedirects.map((r) => ({ ...r })), headers: rules.headers.map((h) => ({ ...h })), protect: rules.protect, firewall: { blockIps: [...rules.firewall.blockIps], allowIps: [...rules.firewall.allowIps] }, maintenance }, previewPasswordHash: passwordHash } });
  const turnedOn = maintenance.environmentIds.filter((id) => !before.includes(id));
  const turnedOff = before.filter((id) => !maintenance.environmentIds.includes(id));
  if (turnedOn.length || turnedOff.length) {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId, kind: "hosting.maintenance_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
      summary: `Maintenance mode for ${app.name}: ${[turnedOn.length ? `on in ${turnedOn.length} environment${turnedOn.length === 1 ? "" : "s"}` : "", turnedOff.length ? `off in ${turnedOff.length} environment${turnedOff.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ")}`,
      detailJson: { turnedOn, turnedOff, allowedIps: maintenance.allowIps.length },
    }).catch(() => undefined);
  }
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.routing_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `Routing for ${app.name}: ${describeRouting(rules, Boolean(passwordHash))}`,
    detailJson: { redirects: rules.redirects.length, rewrites: rules.rewrites.length, domainRedirects: rules.domainRedirects.length, headers: rules.headers.length, protect: rules.protect, blockedIps: rules.firewall.blockIps.length, allowedIps: rules.firewall.allowIps.length, passwordSet: Boolean(passwordHash), passwordChanged: checked.password !== undefined, maintenanceEnvironments: maintenance.environmentIds.length },
  }).catch(() => undefined);
  return { ok: true };
}
