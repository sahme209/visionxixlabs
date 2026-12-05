/**
 * SCIM 2.0 Groups (RFC 7643 §4.2). Identity providers (Entra ID, Okta) push groups and their members.
 * A workspace owner maps a group to a role; members of mapped groups who already belong to the workspace
 * get that role. SCIM still never grants access: someone who isn't a member isn't added, and the owner
 * role is never given or taken. While Governance enrollment holds privilege increases, a mapping can
 * lower a role but not raise one.
 */
import { newAuditId } from "@/lib/audit/secureAudit";
import { SCIM_ERROR_SCHEMA, SCIM_LIST_SCHEMA, patchOperations, type ScimContext, type ScimResult } from "./scimService";

export const SCIM_GROUP_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Group";
export const MAPPABLE_ROLES = ["admin", "operator", "security_reviewer", "finance_viewer", "read_only"] as const;
export type MappableRole = (typeof MAPPABLE_ROLES)[number];
/** Lower is more privilege. */
const RANK: Record<string, number> = { owner: 0, admin: 1, operator: 2, security_reviewer: 3, finance_viewer: 4, read_only: 5 };
const MAX_MEMBERS = 5_000;

export interface ScimGroupRow { id: string; organizationId: string; externalId: string | null; displayName: string; memberIds: string[]; mappedRole: string | null; createdAt?: Date; updatedAt?: Date }

export interface ScimGroupDb {
  scimGroup: {
    findFirst(args: { where: Record<string, unknown> }): Promise<ScimGroupRow | null>;
    findMany(args: { where: Record<string, unknown>; orderBy?: Record<string, "asc">; skip?: number; take?: number }): Promise<ScimGroupRow[]>;
    count(args: { where: Record<string, unknown> }): Promise<number>;
    create(args: { data: Record<string, unknown> }): Promise<ScimGroupRow>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<ScimGroupRow>;
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
  scimProvisionedIdentity: { findMany(args: { where: Record<string, unknown>; select?: Record<string, true> }): Promise<Array<{ id: string; email: string; scimActive: boolean }>> };
  user: { findMany(args: { where: Record<string, unknown>; select: { id: true; email: true } }): Promise<Array<{ id: string; email: string | null }>> };
  orgMembership: {
    findMany(args: { where: Record<string, unknown>; select: { id: true; userId: true; role: true } }): Promise<Array<{ id: string; userId: string; role: string }>>;
    updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
  secureAuditRecord: { create(args: { data: Record<string, unknown> }): Promise<unknown> };
}

const err = (status: number, detail: string, scimType?: string): ScimResult =>
  ({ status, body: { schemas: [SCIM_ERROR_SCHEMA], status: String(status), ...(scimType ? { scimType } : {}), detail } });

export function toScimGroup(row: ScimGroupRow, baseUrl: string, opts: { excludeMembers?: boolean } = {}) {
  return {
    schemas: [SCIM_GROUP_SCHEMA], id: row.id, ...(row.externalId ? { externalId: row.externalId } : {}), displayName: row.displayName,
    ...(opts.excludeMembers ? {} : { members: row.memberIds.map((id) => ({ value: id, $ref: `${baseUrl}/Users/${id}` })) }),
    meta: { resourceType: "Group", location: `${baseUrl}/Groups/${row.id}` },
  };
}

function parseMembers(value: unknown): string[] | "invalid" {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  const ids: string[] = [];
  for (const m of list) {
    const id = m && typeof m === "object" ? (m as { value?: unknown }).value : undefined;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return "invalid";
    ids.push(id);
  }
  return ids;
}

function parseGroup(body: unknown): { displayName: string; externalId: string | null; members: string[] } | ScimResult {
  if (!body || typeof body !== "object") return err(400, "Body must be a SCIM Group.", "invalidSyntax");
  const b = body as Record<string, unknown>;
  const displayName = typeof b.displayName === "string" ? b.displayName.trim() : "";
  if (!displayName || displayName.length > 256) return err(400, "displayName is required.", "invalidValue");
  const externalId = typeof b.externalId === "string" && b.externalId.trim() ? b.externalId.trim().slice(0, 256) : null;
  const members = parseMembers(b.members);
  if (members === "invalid") return err(400, "members must be a list of { value: <user id> }.", "invalidValue");
  return { displayName, externalId, members };
}

async function load(db: ScimGroupDb, ctx: ScimContext, id: string) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  return db.scimGroup.findFirst({ where: { id, organizationId: ctx.organizationId } });
}

/** Only members provisioned in this workspace count; unknown ids are dropped, not trusted. */
async function knownMembers(db: ScimGroupDb, ctx: ScimContext, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)].slice(0, MAX_MEMBERS);
  if (!unique.length) return [];
  const rows = await db.scimProvisionedIdentity.findMany({ where: { organizationId: ctx.organizationId, id: { in: unique }, deletedAt: null }, select: { id: true, email: true, scimActive: true } });
  const known = new Set(rows.map((r) => r.id));
  return unique.filter((id) => known.has(id));
}

async function audit(db: ScimGroupDb, ctx: ScimContext, action: string, entityRef: string, detail: Record<string, unknown>, actorUserId: string | null = null) {
  await db.secureAuditRecord.create({
    data: {
      id: newAuditId(), organizationId: ctx.organizationId, actorUserId, actorKind: actorUserId ? "user" : "system", action, outcome: "success",
      entityRef, correlationId: `scim_group_${(ctx.now ?? new Date()).getTime()}`, source: "live", occurredAt: ctx.now ?? new Date(),
      detail: { ...(ctx.apiKeyId ? { apiKeyId: ctx.apiKeyId } : {}), ...detail },
    },
  });
}

/**
 * Gives each affected person the most privileged role among the mapped groups they're in. Only people
 * who already have an accepted, non-owner membership change; people in no mapped group keep their role.
 */
export async function applyGroupRoles(db: ScimGroupDb, ctx: ScimContext, identityIds: readonly string[], opts: { privilegeIncreaseAllowed: boolean }): Promise<Array<{ email: string; from: string; to: string }>> {
  const ids = [...new Set(identityIds)];
  if (!ids.length) return [];
  const identities = await db.scimProvisionedIdentity.findMany({ where: { organizationId: ctx.organizationId, id: { in: ids } }, select: { id: true, email: true, scimActive: true } });
  const groups = await db.scimGroup.findMany({ where: { organizationId: ctx.organizationId, mappedRole: { not: null }, memberIds: { hasSome: ids } } });
  const users = await db.user.findMany({ where: { OR: identities.map((i) => ({ email: { equals: i.email, mode: "insensitive" } })) }, select: { id: true, email: true } });
  const memberships = users.length ? await db.orgMembership.findMany({ where: { organizationId: ctx.organizationId, userId: { in: users.map((u) => u.id) }, acceptedAt: { not: null } }, select: { id: true, userId: true, role: true } }) : [];
  const changes: Array<{ email: string; from: string; to: string }> = [];
  for (const identity of identities) {
    if (!identity.scimActive) continue;
    const roles = groups.filter((g) => g.memberIds.includes(identity.id) && g.mappedRole && g.mappedRole in RANK).map((g) => g.mappedRole as string);
    if (!roles.length) continue;
    const target = roles.sort((a, b) => RANK[a] - RANK[b])[0];
    const user = users.find((u) => u.email?.toLowerCase() === identity.email.toLowerCase());
    const membership = user && memberships.find((m) => m.userId === user.id);
    if (!membership || membership.role === "owner" || membership.role === target) continue;
    if (RANK[target] < (RANK[membership.role] ?? -1) && !opts.privilegeIncreaseAllowed) continue;
    const r = await db.orgMembership.updateMany({ where: { id: membership.id, organizationId: ctx.organizationId, role: membership.role }, data: { role: target } });
    if (r.count === 1) changes.push({ email: identity.email, from: membership.role, to: target });
  }
  if (changes.length) await audit(db, ctx, "identity.scim_group_roles_applied", "scim_groups", { changes: changes.map((c) => `${c.email}:${c.from}->${c.to}`).join(", ").slice(0, 2000), count: changes.length });
  return changes;
}

/** True when the request's excludedAttributes asks to leave out members (Entra does, to keep lists small). */
export const excludesMembers = (excludedAttributes: string | null) => !!excludedAttributes && excludedAttributes.split(",").some((a) => a.trim().toLowerCase() === "members");

export async function listGroups(db: ScimGroupDb, ctx: ScimContext, q: { filter: string | null; startIndex: string | null; count: string | null; excludedAttributes?: string | null }): Promise<ScimResult> {
  let where: Record<string, unknown> = { organizationId: ctx.organizationId };
  if (q.filter) {
    const m = /^\s*(?:urn:ietf:params:scim:schemas:core:2\.0:Group:)?(displayName|externalId|id)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(q.filter);
    if (!m) return err(400, 'Only displayName, externalId or id eq "..." filters are supported.', "invalidFilter");
    const key = m[1].toLowerCase();
    where = { ...where, [key === "displayname" ? "displayName" : key === "id" ? "id" : "externalId"]: m[2].replace(/\\(.)/g, "$1") };
  }
  const start = Math.max(1, Number.parseInt(q.startIndex ?? "1", 10) || 1);
  const count = Math.min(100, Math.max(0, Number.parseInt(q.count ?? "100", 10) || 0));
  const [total, rows] = await Promise.all([db.scimGroup.count({ where }), count === 0 ? Promise.resolve([]) : db.scimGroup.findMany({ where, orderBy: { id: "asc" }, skip: start - 1, take: count })]);
  return { status: 200, body: { schemas: [SCIM_LIST_SCHEMA], totalResults: total, startIndex: start, itemsPerPage: rows.length, Resources: rows.map((r) => toScimGroup(r, ctx.baseUrl, { excludeMembers: excludesMembers(q.excludedAttributes ?? null) })) } };
}

export async function getGroup(db: ScimGroupDb, ctx: ScimContext, id: string, excludedAttributes: string | null = null): Promise<ScimResult> {
  const row = await load(db, ctx, id);
  return row ? { status: 200, body: toScimGroup(row, ctx.baseUrl, { excludeMembers: excludesMembers(excludedAttributes) }) } : err(404, "Group not found.");
}

export async function createGroup(db: ScimGroupDb, ctx: ScimContext, body: unknown, opts: { privilegeIncreaseAllowed: boolean }): Promise<ScimResult> {
  const p = parseGroup(body);
  if ("status" in p) return p;
  if (await db.scimGroup.findFirst({ where: { organizationId: ctx.organizationId, displayName: p.displayName } })) return err(409, "A group with this displayName already exists.", "uniqueness");
  const memberIds = await knownMembers(db, ctx, p.members);
  const row = await db.scimGroup.create({ data: { organizationId: ctx.organizationId, displayName: p.displayName, externalId: p.externalId, memberIds } });
  await audit(db, ctx, "identity.scim_group_provision", `scim_group:${row.id}`, { displayName: row.displayName, members: memberIds.length });
  await applyGroupRoles(db, ctx, memberIds, opts);
  return { status: 201, body: toScimGroup(row, ctx.baseUrl) };
}

export async function replaceGroup(db: ScimGroupDb, ctx: ScimContext, id: string, body: unknown, opts: { privilegeIncreaseAllowed: boolean }): Promise<ScimResult> {
  const row = await load(db, ctx, id);
  if (!row) return err(404, "Group not found.");
  const p = parseGroup(body);
  if ("status" in p) return p;
  if (p.displayName !== row.displayName && await db.scimGroup.findFirst({ where: { organizationId: ctx.organizationId, displayName: p.displayName, NOT: { id: row.id } } })) return err(409, "Another group already has this displayName.", "uniqueness");
  const memberIds = await knownMembers(db, ctx, p.members);
  const updated = await db.scimGroup.update({ where: { id: row.id }, data: { displayName: p.displayName, externalId: p.externalId ?? row.externalId, memberIds } });
  await audit(db, ctx, "identity.scim_group_update", `scim_group:${row.id}`, { displayName: updated.displayName, members: memberIds.length });
  await applyGroupRoles(db, ctx, [...new Set([...row.memberIds, ...memberIds])], opts);
  return { status: 200, body: toScimGroup(updated, ctx.baseUrl) };
}

/** PATCH: add/remove/replace members (Entra and Okta both use these), and replace displayName. */
export async function patchGroup(db: ScimGroupDb, ctx: ScimContext, id: string, body: unknown, opts: { privilegeIncreaseAllowed: boolean }): Promise<ScimResult> {
  const row = await load(db, ctx, id);
  if (!row) return err(404, "Group not found.");
  const ops = patchOperations(body);
  if (!ops || ops.length === 0 || ops.length > 100) return err(400, "Operations must be a non-empty list.", "invalidSyntax");
  let members = [...row.memberIds];
  let displayName = row.displayName;
  // A path-less op carries a value object; split it into one step per attribute (Okta's rename sends { id, displayName }).
  const steps: Array<Record<string, unknown>> = [];
  for (const raw of ops) {
    const op = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    if (typeof op.path === "string" && op.path.trim()) { steps.push(op); continue; }
    if (!op.value || typeof op.value !== "object" || Array.isArray(op.value)) { steps.push(op); continue; }
    for (const [key, value] of Object.entries(op.value as Record<string, unknown>)) {
      if (key.toLowerCase() === "id" || key.toLowerCase() === "schemas") continue; // the id can't change; Okta echoes it
      steps.push({ op: op.op, path: key, value });
    }
  }
  for (const op of steps) {
    const kind = typeof op.op === "string" ? op.op.toLowerCase() : "";
    const path = typeof op.path === "string" ? op.path.trim().replace(/^urn:ietf:params:scim:schemas:core:2\.0:Group:/i, "") : "";
    const filtered = /^members\[value eq "([A-Za-z0-9_-]{1,64})"\]$/i.exec(path);
    if (kind === "remove" && filtered) { members = members.filter((m) => m !== filtered[1]); continue; }
    if (path.toLowerCase() === "members") {
      const value = op.value;
      const ids = parseMembers(value);
      if (ids === "invalid") return err(400, "members must be a list of { value: <user id> }.", "invalidValue");
      if (kind === "add") members = [...members, ...ids];
      else if (kind === "remove") members = value === undefined ? [] : members.filter((m) => !ids.includes(m));
      else if (kind === "replace") members = ids;
      else return err(400, `Unsupported PATCH operation "${String(op.op)}".`, "invalidSyntax");
      continue;
    }
    if ((kind === "replace" || kind === "add") && path.toLowerCase() === "displayname") {
      const v = op.value;
      if (typeof v !== "string" || !v.trim() || v.trim().length > 256) return err(400, "displayName must be text.", "invalidValue");
      displayName = v.trim();
      continue;
    }
    if (path.toLowerCase() === "externalid" || path.toLowerCase().startsWith("urn:ietf:params:scim:schemas:extension:")) continue;
    return err(400, `Unsupported PATCH path "${path || "(none)"}".`, "invalidPath");
  }
  if (displayName !== row.displayName && await db.scimGroup.findFirst({ where: { organizationId: ctx.organizationId, displayName, NOT: { id: row.id } } })) return err(409, "Another group already has this displayName.", "uniqueness");
  const memberIds = await knownMembers(db, ctx, members);
  const updated = await db.scimGroup.update({ where: { id: row.id }, data: { displayName, memberIds } });
  await audit(db, ctx, "identity.scim_group_update", `scim_group:${row.id}`, { displayName, members: memberIds.length });
  await applyGroupRoles(db, ctx, [...new Set([...row.memberIds, ...memberIds])], opts);
  return { status: 200, body: toScimGroup(updated, ctx.baseUrl) };
}

/** DELETE removes the group. Its members keep their current roles; removing a group never grants anything. */
export async function deleteGroup(db: ScimGroupDb, ctx: ScimContext, id: string): Promise<ScimResult> {
  const row = await load(db, ctx, id);
  if (!row) return err(404, "Group not found.");
  await db.scimGroup.delete({ where: { id: row.id } });
  await audit(db, ctx, "identity.scim_group_delete", `scim_group:${row.id}`, { displayName: row.displayName, mappedRole: row.mappedRole });
  return { status: 204, body: null };
}
