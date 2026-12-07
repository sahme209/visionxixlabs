/**
 * Reads the facts behind the Locks summary. Each fact is read on its own; one that can't be read is
 * null and shows as "couldn't read", never as closed. Read-only.
 */
import "server-only";

import { prisma } from "@/lib/db";
import type { LockFacts } from "./locks";
import type { ProvisioningStatus } from "@/lib/iam/scim/provisioningStatus";

interface Connection { status: string; enforceSso: boolean }

async function safe<T>(read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch { return null; }
}

/** Company sign-in from the connections the page already loaded (null = the table couldn't be read). */
export function ssoFact(connections: Connection[] | null): LockFacts["sso"] {
  if (connections === null) return null;
  const live = connections.filter((c) => c.status === "active");
  if (live.some((c) => c.enforceSso)) return "enforced";
  return live.length ? "connected" : "none";
}

export function scimFact(provisioning: ProvisioningStatus | null): LockFacts["scim"] {
  if (!provisioning) return null;
  return provisioning.health.level === "off" ? "none" : provisioning.health.level;
}

export async function readLockFacts(organizationId: string, connections: Connection[] | null, provisioning: ProvisioningStatus | null): Promise<LockFacts> {
  const [session, alerts, network, domains, privileged, reviews, streams] = await Promise.all([
    safe(() => prisma.workspaceSessionPolicy.findUnique({ where: { organizationId }, select: { maxSessionHours: true, idleMinutes: true, requireMfa: true } }).then((r) => r ?? { maxSessionHours: null, idleMinutes: null, requireMfa: false })),
    safe(() => prisma.securityAlertSetting.findUnique({ where: { organizationId }, select: { emailEnabled: true } }).then((r) => r ?? { emailEnabled: true })),
    safe(() => prisma.workspaceNetworkPolicy.findUnique({ where: { organizationId }, select: { mode: true } }).then((r) => r ?? { mode: "off" })),
    safe(() => prisma.workspaceEmailDomainPolicy.findUnique({ where: { organizationId }, select: { domains: true } }).then((r) => r ?? { domains: [] as string[] })),
    safe(() => prisma.privilegedAccessPolicy.findUnique({ where: { organizationId }, select: { enabled: true } }).then((r) => r ?? { enabled: false })),
    safe(() => prisma.accessReviewSchedule.findUnique({ where: { organizationId }, select: { enabled: true } }).then((r) => r ?? { enabled: false })),
    safe(() => prisma.auditStream.count({ where: { organizationId, enabled: true } })),
  ]);
  return {
    sso: ssoFact(connections),
    scim: scimFact(provisioning),
    requireTwoStep: session === null ? null : session.requireMfa,
    sessionLimit: session === null ? null : !!(session.maxSessionHours || session.idleMinutes),
    network: network === null ? null : (["off", "monitor", "enforce"].includes(network.mode) ? network.mode as "off" | "monitor" | "enforce" : "off"),
    alertEmails: alerts === null ? null : alerts.emailEnabled,
    emailDomains: domains === null ? null : domains.domains.length > 0,
    timeLimitedAccess: privileged === null ? null : privileged.enabled,
    accessReviews: reviews === null ? null : reviews.enabled,
    auditCopy: streams === null ? null : streams > 0,
  };
}
