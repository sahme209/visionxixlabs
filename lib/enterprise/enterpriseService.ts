/**
 * Enterprise accounts: one admin view across several workspaces (pure over an injected store).
 *
 * Consent on both sides: an enterprise admin issues a one-time link code (stored hashed, 7 days), and
 * the OWNER of a workspace redeems it to link that workspace. Either side can unlink. A workspace
 * belongs to at most one enterprise. Enterprise admins get a read-only summary per linked workspace
 * (members, sign-in setup, provisioning, deployment counts); they gain no access to the workspace's
 * records, credentials or actions.
 */
import { createHash, randomBytes } from "node:crypto";

export const LINK_CODE_TTL_MS = 7 * 24 * 60 * 60_000;
export const MAX_WORKSPACES_PER_ENTERPRISE = 500;

export interface EnterpriseDb {
  enterpriseAccount: {
    create(a: { data: { name: string; createdByUserId: string } }): Promise<{ id: string; name: string }>;
    findUnique(a: { where: { id: string } }): Promise<{ id: string; name: string; createdAt: Date } | null>;
  };
  enterpriseAdmin: {
    create(a: { data: { enterpriseId: string; userId: string; role: string } }): Promise<unknown>;
    findUnique(a: { where: { enterpriseId_userId: { enterpriseId: string; userId: string } } }): Promise<{ role: string } | null>;
    findMany(a: { where: Record<string, unknown> }): Promise<Array<{ enterpriseId: string; userId: string; role: string }>>;
    count(a: { where: Record<string, unknown> }): Promise<number>;
    delete(a: { where: { enterpriseId_userId: { enterpriseId: string; userId: string } } }): Promise<unknown>;
  };
  enterpriseWorkspace: {
    create(a: { data: { enterpriseId: string; organizationId: string; linkedByUserId: string } }): Promise<unknown>;
    findUnique(a: { where: { organizationId: string } }): Promise<{ enterpriseId: string; organizationId: string; linkedAt: Date } | null>;
    findMany(a: { where: { enterpriseId: string }; orderBy: { linkedAt: "asc" }; take: number }): Promise<Array<{ organizationId: string; linkedAt: Date }>>;
    count(a: { where: { enterpriseId: string } }): Promise<number>;
    deleteMany(a: { where: { organizationId: string; enterpriseId?: string } }): Promise<{ count: number }>;
  };
  enterpriseLinkCode: {
    create(a: { data: { enterpriseId: string; codeHash: string; createdByUserId: string; expiresAt: Date } }): Promise<unknown>;
    findUnique(a: { where: { codeHash: string } }): Promise<{ enterpriseId: string; usedAt: Date | null; expiresAt: Date } | null>;
    updateMany(a: { where: Record<string, unknown>; data: { usedAt: Date } }): Promise<{ count: number }>;
  };
  user: { findFirst(a: { where: Record<string, unknown>; select: { id: true; email: true } }): Promise<{ id: string; email: string } | null> };
  orgMembership: {
    count(a: { where: Record<string, unknown> }): Promise<number>;
    findFirst(a: { where: Record<string, unknown>; select: { userId: true } }): Promise<{ userId: string } | null>;
  };
  secureAuditRecord: { create(a: { data: Record<string, unknown> }): Promise<unknown> };
}

export type Result<T> = { ok: true; data: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string): { ok: false; status: number; error: string } => ({ ok: false, status, error });
export const codeHash = (code: string) => createHash("sha256").update(`v19-enterprise-link:${code}`).digest("hex");

async function audit(db: EnterpriseDb, organizationId: string, userId: string, action: string, enterpriseId: string, detail: Record<string, unknown> = {}) {
  const now = new Date();
  try {
    await db.secureAuditRecord.create({ data: { id: `aud_${randomBytes(12).toString("hex")}`, organizationId, actorUserId: userId, actorKind: "user", action, outcome: "success", entityRef: `enterprise:${enterpriseId}`, correlationId: `enterprise_${now.getTime()}`, source: "live", occurredAt: now, detail } });
  } catch { /* best-effort audit; the change itself already succeeded */ }
}

async function adminRole(db: EnterpriseDb, enterpriseId: string, userId: string): Promise<"owner" | "admin" | null> {
  const a = await db.enterpriseAdmin.findUnique({ where: { enterpriseId_userId: { enterpriseId, userId } } });
  return a?.role === "owner" || a?.role === "admin" ? a.role : null;
}

/** The workspace owner creates an enterprise; their workspace is its first member and they its owner. */
export async function createEnterprise(db: EnterpriseDb, input: { userId: string; organizationId: string; workspaceRole: string | null; name: unknown }): Promise<Result<{ id: string; name: string }>> {
  if (input.workspaceRole !== "owner") return fail(403, "workspace_owner_required");
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 120 || /[\x00-\x1f]/.test(name)) return fail(422, "name_invalid");
  if (await db.enterpriseWorkspace.findUnique({ where: { organizationId: input.organizationId } })) return fail(409, "workspace_already_in_enterprise");
  const ent = await db.enterpriseAccount.create({ data: { name, createdByUserId: input.userId } });
  await db.enterpriseAdmin.create({ data: { enterpriseId: ent.id, userId: input.userId, role: "owner" } });
  await db.enterpriseWorkspace.create({ data: { enterpriseId: ent.id, organizationId: input.organizationId, linkedByUserId: input.userId } });
  await audit(db, input.organizationId, input.userId, "enterprise.created", ent.id, { name });
  return { ok: true, data: ent };
}

export async function issueLinkCode(db: EnterpriseDb, input: { userId: string; organizationId: string; enterpriseId: string; now?: Date }): Promise<Result<{ code: string; expiresAt: string }>> {
  if (!(await adminRole(db, input.enterpriseId, input.userId))) return fail(403, "enterprise_admin_required");
  if ((await db.enterpriseWorkspace.count({ where: { enterpriseId: input.enterpriseId } })) >= MAX_WORKSPACES_PER_ENTERPRISE) return fail(409, "workspace_limit_reached");
  const code = `ent_${randomBytes(24).toString("base64url")}`;
  const expiresAt = new Date((input.now ?? new Date()).getTime() + LINK_CODE_TTL_MS);
  await db.enterpriseLinkCode.create({ data: { enterpriseId: input.enterpriseId, codeHash: codeHash(code), createdByUserId: input.userId, expiresAt } });
  await audit(db, input.organizationId, input.userId, "enterprise.link_code_issued", input.enterpriseId);
  return { ok: true, data: { code, expiresAt: expiresAt.toISOString() } };
}

/** The OWNER of the current workspace links it, using a code from an enterprise admin. One use only. */
export async function redeemLinkCode(db: EnterpriseDb, input: { userId: string; organizationId: string; workspaceRole: string | null; code: unknown; now?: Date }): Promise<Result<{ enterpriseId: string; name: string }>> {
  if (input.workspaceRole !== "owner") return fail(403, "workspace_owner_required");
  if (typeof input.code !== "string" || !/^ent_[A-Za-z0-9_-]{32}$/.test(input.code.trim())) return fail(422, "code_invalid");
  const now = input.now ?? new Date();
  const hash = codeHash(input.code.trim());
  const row = await db.enterpriseLinkCode.findUnique({ where: { codeHash: hash } });
  if (!row || row.usedAt || row.expiresAt <= now) return fail(410, "code_expired_or_used");
  if (await db.enterpriseWorkspace.findUnique({ where: { organizationId: input.organizationId } })) return fail(409, "workspace_already_in_enterprise");
  const won = await db.enterpriseLinkCode.updateMany({ where: { codeHash: hash, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
  if (won.count !== 1) return fail(410, "code_expired_or_used");
  const ent = await db.enterpriseAccount.findUnique({ where: { id: row.enterpriseId } });
  if (!ent) return fail(410, "code_expired_or_used");
  await db.enterpriseWorkspace.create({ data: { enterpriseId: ent.id, organizationId: input.organizationId, linkedByUserId: input.userId } });
  await audit(db, input.organizationId, input.userId, "enterprise.workspace_linked", ent.id);
  return { ok: true, data: { enterpriseId: ent.id, name: ent.name } };
}

/** The workspace owner can leave; an enterprise admin can remove a workspace. */
export async function unlinkWorkspace(db: EnterpriseDb, input: { userId: string; organizationId: string; workspaceRole: string | null; targetOrganizationId: string }): Promise<Result<{ unlinked: true }>> {
  const link = await db.enterpriseWorkspace.findUnique({ where: { organizationId: input.targetOrganizationId } });
  if (!link) return fail(404, "workspace_not_in_enterprise");
  const ownLeave = input.targetOrganizationId === input.organizationId && input.workspaceRole === "owner";
  if (!ownLeave && !(await adminRole(db, link.enterpriseId, input.userId))) return fail(403, "not_allowed");
  await db.enterpriseWorkspace.deleteMany({ where: { organizationId: input.targetOrganizationId, enterpriseId: link.enterpriseId } });
  await audit(db, input.targetOrganizationId, input.userId, "enterprise.workspace_unlinked", link.enterpriseId, { by: ownLeave ? "workspace_owner" : "enterprise_admin" });
  return { ok: true, data: { unlinked: true } };
}

/** The enterprise owner adds an admin by email; the person must already be an accepted member of a linked workspace. */
export async function addAdmin(db: EnterpriseDb, input: { userId: string; organizationId: string; enterpriseId: string; email: unknown }): Promise<Result<{ userId: string }>> {
  if ((await adminRole(db, input.enterpriseId, input.userId)) !== "owner") return fail(403, "enterprise_owner_required");
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!/^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/.test(email)) return fail(422, "email_invalid");
  const user = await db.user.findFirst({ where: { email }, select: { id: true, email: true } });
  const linked = (await db.enterpriseWorkspace.findMany({ where: { enterpriseId: input.enterpriseId }, orderBy: { linkedAt: "asc" }, take: MAX_WORKSPACES_PER_ENTERPRISE })).map((w) => w.organizationId);
  const member = user ? await db.orgMembership.findFirst({ where: { userId: user.id, organizationId: { in: linked }, acceptedAt: { not: null } }, select: { userId: true } }) : null;
  if (!user || !member) return fail(404, "not_a_member_of_a_linked_workspace");
  if (await adminRole(db, input.enterpriseId, user.id)) return fail(409, "already_admin");
  await db.enterpriseAdmin.create({ data: { enterpriseId: input.enterpriseId, userId: user.id, role: "admin" } });
  await audit(db, input.organizationId, input.userId, "enterprise.admin_added", input.enterpriseId, { adminUserId: user.id });
  return { ok: true, data: { userId: user.id } };
}

export interface WorkspaceSummary {
  organizationId: string; linkedAt: string; ownerEmail: string | null; members: number;
  sso: Array<{ protocol: string; status: string }>; scimDeprovisioned: number; scimActive: number;
  deployments30d: number; failedDeployments30d: number; lastDeploymentAt: string | null;
}
export interface OverviewReaders {
  ownerEmail(organizationId: string): Promise<string | null>;
  members(organizationId: string): Promise<number>;
  sso(organizationId: string): Promise<Array<{ protocol: string; status: string }>>;
  scim(organizationId: string): Promise<{ active: number; deprovisioned: number }>;
  deployments(organizationId: string, since: Date): Promise<{ total: number; failed: number; last: Date | null }>;
}

/** Read-only summary across every linked workspace, for enterprise admins only. */
export async function enterpriseOverview(db: EnterpriseDb, readers: OverviewReaders, input: { userId: string; enterpriseId: string; now?: Date }): Promise<Result<{ id: string; name: string; role: "owner" | "admin"; workspaces: WorkspaceSummary[] }>> {
  const role = await adminRole(db, input.enterpriseId, input.userId);
  if (!role) return fail(403, "enterprise_admin_required");
  const ent = await db.enterpriseAccount.findUnique({ where: { id: input.enterpriseId } });
  if (!ent) return fail(404, "enterprise_not_found");
  const since = new Date((input.now ?? new Date()).getTime() - 30 * 24 * 60 * 60_000);
  const links = await db.enterpriseWorkspace.findMany({ where: { enterpriseId: ent.id }, orderBy: { linkedAt: "asc" }, take: MAX_WORKSPACES_PER_ENTERPRISE });
  const workspaces = await Promise.all(links.map(async (l): Promise<WorkspaceSummary> => {
    const [ownerEmail, members, sso, scim, dep] = await Promise.all([readers.ownerEmail(l.organizationId), readers.members(l.organizationId), readers.sso(l.organizationId), readers.scim(l.organizationId), readers.deployments(l.organizationId, since)]);
    return { organizationId: l.organizationId, linkedAt: l.linkedAt.toISOString(), ownerEmail, members, sso, scimActive: scim.active, scimDeprovisioned: scim.deprovisioned, deployments30d: dep.total, failedDeployments30d: dep.failed, lastDeploymentAt: dep.last?.toISOString() ?? null };
  }));
  return { ok: true, data: { id: ent.id, name: ent.name, role, workspaces } };
}

/** Enterprises this person administers, plus the one the current workspace belongs to. */
export async function myEnterprises(db: EnterpriseDb, input: { userId: string; organizationId: string }) {
  const [admin, current] = await Promise.all([
    db.enterpriseAdmin.findMany({ where: { userId: input.userId } }),
    db.enterpriseWorkspace.findUnique({ where: { organizationId: input.organizationId } }),
  ]);
  const ids = [...new Set([...admin.map((a) => a.enterpriseId), ...(current ? [current.enterpriseId] : [])])];
  const rows = (await Promise.all(ids.map((id) => db.enterpriseAccount.findUnique({ where: { id } })))).filter((r): r is NonNullable<typeof r> => !!r);
  return rows.map((r) => ({ id: r.id, name: r.name, role: admin.find((a) => a.enterpriseId === r.id)?.role ?? null, currentWorkspaceLinked: current?.enterpriseId === r.id }));
}
