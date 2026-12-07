import "server-only";

/** Allowed email domains for invitations, read and saved against the database. */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { domainChangeSummary, emailAllowed, parseEmailDomains } from "./emailDomainPolicy";

/** The workspace's list (empty = any address). Throws when it can't be read, so callers refuse rather than guess. */
export async function readEmailDomains(organizationId: string): Promise<string[]> {
  const row = await prisma.workspaceEmailDomainPolicy.findUnique({ where: { organizationId }, select: { domains: true } });
  return row?.domains ?? [];
}

export type InviteDomainCheck = { ok: true } | { ok: false; error: "email_domain_not_allowed" | "email_domain_policy_unavailable" };

/** Whether this address may be invited to (or join) this workspace. */
export async function checkInviteDomain(organizationId: string, email: string): Promise<InviteDomainCheck> {
  let domains: string[];
  try { domains = await readEmailDomains(organizationId); } catch { return { ok: false, error: "email_domain_policy_unavailable" }; }
  return emailAllowed(email, domains) ? { ok: true } : { ok: false, error: "email_domain_not_allowed" };
}

export type SaveDomainsResult =
  | { ok: true; domains: string[]; changed: boolean }
  | { ok: false; error: "domain_invalid"; entry: string }
  | { ok: false; error: "too_many_domains" | "own_domain_missing" };

/**
 * Save the list. The saver's own address must stay allowed, so an owner can't write a list that
 * would refuse their own invitation link; the change is audited with what it replaced.
 */
export async function saveEmailDomains(input: { organizationId: string; raw: unknown; actorUserId: string; actorEmail: string }): Promise<SaveDomainsResult> {
  const parsed = parseEmailDomains(input.raw);
  if (!parsed.ok) return parsed;
  if (!emailAllowed(input.actorEmail, parsed.domains)) return { ok: false, error: "own_domain_missing" };
  const before = await readEmailDomains(input.organizationId);
  const changed = before.join(",") !== parsed.domains.join(",");
  if (!changed) return { ok: true, domains: parsed.domains, changed: false };
  await prisma.workspaceEmailDomainPolicy.upsert({
    where: { organizationId: input.organizationId },
    create: { organizationId: input.organizationId, domains: parsed.domains, updatedBy: input.actorUserId },
    update: { domains: parsed.domains, updatedBy: input.actorUserId },
  });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId, kind: "workspace.email_domains_changed", subjectKind: "workspace", subjectId: input.organizationId,
    summary: domainChangeSummary(before, parsed.domains), actorUserId: input.actorUserId, detailJson: { before, after: parsed.domains },
  }).catch(() => false);
  return { ok: true, domains: parsed.domains, changed: true };
}
