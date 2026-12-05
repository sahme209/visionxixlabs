/**
 * SCIM 2.0 user provisioning (RFC 7643 / 7644), the subset Microsoft Entra ID and Okta use.
 *
 * Follows docs/ENTERPRISE_IDENTITY_DESIGN.md ("SCIM lifecycle boundaries"):
 * - Provisioning creates or updates a ScimProvisionedIdentity row only. It never creates an
 *   OrgMembership or grants a role; a role comes only from a later validated sign-in.
 * - Deprovisioning (DELETE, or active=false) keeps the row, sets scimActive=false and
 *   deprovisionedAt, revokes that person's live desktop sessions in this workspace and suspends
 *   their membership (never the owner's). Memberships are never deleted, so the audit trail
 *   shows the deprovision. Reactivation does not restore access; an admin re-admits the person.
 * - DELETE also sets deletedAt: SCIM then answers 404 for that user (RFC 7644 §3.6), and a later
 *   create with the same userName or externalId reuses the row instead of failing.
 * - Every change writes a secure audit record. A request that fails changes nothing.
 * Everything is scoped to the organization of the API key that called it.
 */
import { newAuditId } from "@/lib/audit/secureAudit";
import { revokeApiKeysMadeBy, type RevokeKeysDb } from "@/lib/security/revokeMemberApiKeys";

export const SCIM_USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
export const SCIM_LIST_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
export const SCIM_ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";
export const SCIM_PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp";
export const SCIM_CONTENT_TYPE = "application/scim+json";

export interface ScimRow {
  id: string; organizationId: string; externalId: string; email: string; scimActive: boolean; lastSyncedAt: Date; deprovisionedAt: Date | null;
  displayName?: string | null; givenName?: string | null; familyName?: string | null; deletedAt?: Date | null;
}

/** The database operations SCIM needs (a Prisma client or transaction satisfies it). */
export interface ScimDb {
  scimProvisionedIdentity: {
    findFirst(args: { where: Record<string, unknown> }): Promise<ScimRow | null>;
    findMany(args: { where: Record<string, unknown>; orderBy: Record<string, "asc">; skip: number; take: number }): Promise<ScimRow[]>;
    count(args: { where: Record<string, unknown> }): Promise<number>;
    create(args: { data: Record<string, unknown> }): Promise<ScimRow>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<ScimRow>;
  };
  user: { findFirst(args: { where: Record<string, unknown>; select: { id: true } }): Promise<{ id: string } | null> };
  desktopSessionRecord: { updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }> };
  orgMembership: { updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }> };
  secureAuditRecord: { create(args: { data: Record<string, unknown> }): Promise<unknown> };
  apiKey: RevokeKeysDb["apiKey"];
}
export interface ScimContext {
  organizationId: string; apiKeyId: string; baseUrl: string; now?: Date;
  /** Lifecycle events collected during the change; the route sends them as webhooks only after the transaction commits. */
  events?: ScimLifecycleEvent[];
}

/** A provisioning change a workspace's own systems may want to react to (sent as an `identity.scim_*` webhook). */
export interface ScimLifecycleEvent {
  eventKind: "identity.scim_provisioned" | "identity.scim_deprovisioned" | "identity.scim_reactivated";
  data: { identityId: string; externalId: string; userName: string; active: boolean; sessionsRevoked?: number; membershipSuspended?: boolean; keysRevoked?: number; restoredAfterDelete?: boolean };
}

const LIFECYCLE_EVENT: Record<string, ScimLifecycleEvent["eventKind"] | undefined> = {
  "identity.scim_provision": "identity.scim_provisioned",
  "identity.scim_deprovision": "identity.scim_deprovisioned",
  "identity.scim_reactivate": "identity.scim_reactivated",
};
export type ScimResult = { status: number; body: Record<string, unknown> | null };

const err = (status: number, detail: string, scimType?: string): ScimResult =>
  ({ status, body: { schemas: [SCIM_ERROR_SCHEMA], status: String(status), ...(scimType ? { scimType } : {}), detail } });

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{1,63}$/;
const EXTERNAL_ID = /^[\x21-\x7e]{1,256}$/;

export function toScimUser(row: ScimRow, baseUrl: string) {
  const name = row.givenName || row.familyName
    ? { ...(row.givenName ? { givenName: row.givenName } : {}), ...(row.familyName ? { familyName: row.familyName } : {}), formatted: [row.givenName, row.familyName].filter(Boolean).join(" ") }
    : undefined;
  return {
    schemas: [SCIM_USER_SCHEMA],
    id: row.id,
    externalId: row.externalId,
    userName: row.email,
    ...(name ? { name } : {}),
    ...(row.displayName ? { displayName: row.displayName } : {}),
    emails: [{ value: row.email, type: "work", primary: true }],
    active: row.scimActive,
    meta: { resourceType: "User", created: row.lastSyncedAt.toISOString(), lastModified: row.lastSyncedAt.toISOString(), location: `${baseUrl}/Users/${row.id}` },
  };
}

interface Names { displayName: string | null; givenName: string | null; familyName: string | null }
interface ParsedUser extends Names { email: string; externalId: string; active: boolean }

/** A name field: trimmed text up to 256 characters, or null when absent or blank. Anything else is invalid. */
function nameField(v: unknown): string | null | "invalid" {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return "invalid";
  const t = v.trim();
  return t ? t.slice(0, 256) : null;
}

/** Reads a SCIM User body. userName must be an email; externalId falls back to userName (Okta may omit it). */
export function parseUser(body: unknown): ParsedUser | ScimResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) return err(400, "The request body must be a SCIM User object.", "invalidSyntax");
  const b = body as Record<string, unknown>;
  const primary = Array.isArray(b.emails) ? (b.emails as Array<Record<string, unknown>>).find((e) => e && e.primary === true) ?? (b.emails as Array<Record<string, unknown>>)[0] : undefined;
  const raw = typeof b.userName === "string" && b.userName.includes("@") ? b.userName : typeof primary?.value === "string" ? primary.value : b.userName;
  if (typeof raw !== "string" || !EMAIL.test(raw.trim())) return err(400, "userName (or a primary email) must be an email address.", "invalidValue");
  const email = raw.trim().toLowerCase();
  const externalId = typeof b.externalId === "string" && b.externalId.trim() ? b.externalId.trim() : email;
  if (!EXTERNAL_ID.test(externalId)) return err(400, "externalId must be 1 to 256 printable characters.", "invalidValue");
  const active = parseActive(b.active);
  if (active === "invalid") return err(400, "active must be true or false.", "invalidValue");
  const name = b.name && typeof b.name === "object" ? (b.name as Record<string, unknown>) : {};
  const displayName = nameField(b.displayName), givenName = nameField(name.givenName), familyName = nameField(name.familyName);
  if (displayName === "invalid" || givenName === "invalid" || familyName === "invalid") return err(400, "displayName and name parts must be text.", "invalidValue");
  return { email, externalId, active: active ?? true, displayName, givenName, familyName };
}

function parseActive(v: unknown): boolean | null | "invalid" {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v;
  if (typeof v === "string" && /^(true|false)$/i.test(v)) return v.toLowerCase() === "true"; // Entra sends "False"
  return "invalid";
}

/**
 * The filters Entra and Okta send: userName, externalId or id eq "...", and active eq true|false.
 * Attribute names are case-insensitive (RFC 7643 §2.1) and may carry the core schema URN prefix.
 */
export function parseFilter(filter: string | null): { field: "email" | "externalId" | "id"; value: string } | { field: "scimActive"; value: boolean } | null | "unsupported" {
  if (!filter) return null;
  const f = filter.replace(/urn:ietf:params:scim:schemas:core:2\.0:User:/gi, "");
  const bool = /^\s*active\s+eq\s+"?(true|false)"?\s*$/i.exec(f);
  if (bool) return { field: "scimActive", value: bool[1].toLowerCase() === "true" };
  const m = /^\s*(userName|externalId|id)\s+eq\s+"((?:[^"\\]|\\.){1,320})"\s*$/i.exec(f);
  if (!m) return "unsupported";
  const value = m[2].replace(/\\(.)/g, "$1");
  const key = m[1].toLowerCase();
  return key === "username" ? { field: "email", value: value.toLowerCase() } : key === "id" ? { field: "id", value } : { field: "externalId", value };
}

const CORE_USER_PREFIX = /^urn:ietf:params:scim:schemas:core:2\.0:user:/i;
/** A PATCH path or value key, lowercased, without the core User schema URN (RFC 7644 §3.10 allows either form). */
export function normalizeUserPath(path: string): string {
  return path.trim().replace(CORE_USER_PREFIX, "").toLowerCase();
}
/**
 * Paths V19 accepts and ignores: profile data it doesn't store, any schema extension, and manager.
 * roles, entitlements, groups and password are refused, so an identity provider never believes it set access or a password here.
 */
function ignoredUserPath(k: string): boolean {
  return ["name.formatted", "name.middlename", "name.honorificprefix", "name.honorificsuffix", "title", "department", "externalid", "nickname", "preferredlanguage", "locale", "timezone", "phonenumbers", "addresses", "usertype", "manager", "x509certificates", "ims", "photos", "profileurl"].includes(k)
    || k.startsWith("urn:ietf:params:scim:schemas:extension:")
    || /^(phonenumbers|addresses|ims|photos)\[/.test(k);
}
/** emails[type eq "work"].value, emails[primary eq true].value, or both joined with "and" (Entra sends each). */
const EMAIL_FILTER_PATH = /^emails\[\s*(type eq "work"|primary eq true)(\s+and\s+(type eq "work"|primary eq true))?\s*\]\.value$/;

/** The PatchOp operations list. SCIM attribute names are case-insensitive, so "operations" counts too. */
export function patchOperations(body: unknown): unknown[] | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const entry = Object.entries(body as Record<string, unknown>).find(([k]) => k.toLowerCase() === "operations");
  return entry && Array.isArray(entry[1]) ? entry[1] : null;
}

/**
 * RFC 7644 §3.4.2.5 attributes / excludedAttributes. schemas and id are always returned. A sub-attribute in
 * attributes (name.familyName) returns its parent; in excludedAttributes it drops just that sub-attribute.
 */
export function projectResource(resource: Record<string, unknown>, attributes: string | null | undefined, excluded: string | null | undefined): Record<string, unknown> {
  const names = (v: string | null | undefined) => (v ?? "").split(",").map((a) => normalizeUserPath(a.replace(/^urn:ietf:params:scim:schemas:core:2\.0:group:/i, ""))).filter(Boolean);
  const keep = names(attributes), drop = names(excluded);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(resource)) {
    const k = key.toLowerCase();
    if (k !== "schemas" && k !== "id" && keep.length && !keep.some((a) => a === k || a.startsWith(`${k}.`))) continue;
    if (k === "schemas" || k === "id") { out[key] = value; continue; }
    if (drop.includes(k)) continue;
    const subDrops = drop.filter((a) => a.startsWith(`${k}.`)).map((a) => a.slice(k.length + 1));
    if (subDrops.length && value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([sk]) => !subDrops.includes(sk.toLowerCase())));
    } else out[key] = value;
  }
  return out;
}

async function audit(db: ScimDb, ctx: ScimContext, action: string, row: ScimRow, detail: Record<string, unknown>) {
  await db.secureAuditRecord.create({
    data: {
      id: newAuditId(), organizationId: ctx.organizationId, actorUserId: null, actorKind: "system", action, outcome: "success",
      entityRef: `scim_identity:${row.id}`, correlationId: `scim_${row.id}_${(ctx.now ?? new Date()).getTime()}`, source: "live",
      occurredAt: ctx.now ?? new Date(), detail: { apiKeyId: ctx.apiKeyId, externalId: row.externalId, ...detail },
    },
  });
  const eventKind = LIFECYCLE_EVENT[action];
  if (eventKind && ctx.events) {
    const pick = (k: string) => (k in detail ? { [k]: detail[k] } : {});
    ctx.events.push({
      eventKind,
      data: {
        identityId: row.id, externalId: row.externalId, userName: row.email, active: row.scimActive,
        ...pick("sessionsRevoked"), ...pick("membershipSuspended"), ...pick("keysRevoked"), ...pick("restoredAfterDelete"),
      } as ScimLifecycleEvent["data"],
    });
  }
}

/**
 * Cuts the person off in this workspace: revokes their live desktop sessions and suspends their
 * membership (acceptedAt cleared), which every desktop request rechecks. The row is kept, never
 * deleted. The workspace owner is never suspended by SCIM, so a directory mistake cannot lock the
 * workspace out. Reactivating in the identity provider does not restore access by itself: an
 * admin re-admits the person, because SCIM never grants access.
 */
async function cutOff(db: ScimDb, ctx: ScimContext, email: string): Promise<{ sessionsRevoked: number; membershipSuspended: boolean; keysRevoked: number }> {
  const user = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
  if (!user) return { sessionsRevoked: 0, membershipSuspended: false, keysRevoked: 0 };
  const now = ctx.now ?? new Date();
  const m = await db.orgMembership.updateMany({
    where: { userId: user.id, organizationId: ctx.organizationId, acceptedAt: { not: null }, role: { not: "owner" } },
    data: { acceptedAt: null },
  });
  const r = await db.desktopSessionRecord.updateMany({
    where: { userId: user.id, organizationId: ctx.organizationId, revokedAt: null, expiresAt: { gt: now } },
    data: { revokedAt: now, revokeReason: "Deprovisioned by the organization's identity provider (SCIM)." },
  });
  // Keys the person made stop working too; a key must not outlive its maker's access.
  const keysRevoked = await revokeApiKeysMadeBy(db, { organizationId: ctx.organizationId, email, reason: "The person who made this key was deprovisioned by the organization's identity provider (SCIM).", now });
  return { sessionsRevoked: r.count, membershipSuspended: m.count > 0, keysRevoked };
}

async function setActive(db: ScimDb, ctx: ScimContext, row: ScimRow, active: boolean, email = row.email, externalId = row.externalId, names?: Names, deleted = false): Promise<ScimRow> {
  const now = ctx.now ?? new Date();
  const wasActive = row.scimActive, deactivating = wasActive && !active, previousEmail = row.email, previousDeprovisionedAt = row.deprovisionedAt;
  const updated = await db.scimProvisionedIdentity.update({
    where: { id: row.id },
    data: { email, externalId, scimActive: active, lastSyncedAt: now, deprovisionedAt: active ? null : previousDeprovisionedAt ?? now, ...(names ?? {}), ...(deleted ? { deletedAt: now } : {}) },
  });
  if (deactivating) {
    await audit(db, ctx, "identity.scim_deprovision", updated, await cutOff(db, ctx, previousEmail));
  } else {
    await audit(db, ctx, active && !wasActive ? "identity.scim_reactivate" : "identity.scim_update", updated, {});
  }
  return updated;
}

async function load(db: ScimDb, ctx: ScimContext, id: string) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  return db.scimProvisionedIdentity.findFirst({ where: { id, organizationId: ctx.organizationId, deletedAt: null } });
}

export interface ScimProjection { attributes?: string | null; excludedAttributes?: string | null }

export async function listUsers(db: ScimDb, ctx: ScimContext, q: { filter: string | null; startIndex: string | null; count: string | null } & ScimProjection): Promise<ScimResult> {
  const f = parseFilter(q.filter);
  if (f === "unsupported") return err(400, 'Supported filters: userName, externalId or id eq "...", and active eq true or false.', "invalidFilter");
  if (f && f.field === "id" && !/^[A-Za-z0-9_-]{1,64}$/.test(f.value)) return { status: 200, body: { schemas: [SCIM_LIST_SCHEMA], totalResults: 0, startIndex: 1, itemsPerPage: 0, Resources: [] } };
  const start = Math.max(1, Number.parseInt(q.startIndex ?? "1", 10) || 1);
  const count = Math.min(100, Math.max(0, Number.parseInt(q.count ?? "100", 10) || 0));
  const where: Record<string, unknown> = { organizationId: ctx.organizationId, deletedAt: null, ...(f ? { [f.field]: f.value } : {}) };
  const [total, rows] = await Promise.all([
    db.scimProvisionedIdentity.count({ where }),
    count === 0 ? Promise.resolve([] as ScimRow[]) : db.scimProvisionedIdentity.findMany({ where, orderBy: { id: "asc" }, skip: start - 1, take: count }),
  ]);
  return { status: 200, body: { schemas: [SCIM_LIST_SCHEMA], totalResults: total, startIndex: start, itemsPerPage: rows.length, Resources: rows.map((r) => projectResource(toScimUser(r, ctx.baseUrl), q.attributes, q.excludedAttributes)) } };
}

export async function getUser(db: ScimDb, ctx: ScimContext, id: string, q: ScimProjection = {}): Promise<ScimResult> {
  const row = await load(db, ctx, id);
  return row ? { status: 200, body: projectResource(toScimUser(row, ctx.baseUrl), q.attributes, q.excludedAttributes) } : err(404, "User not found.");
}

export async function createUser(db: ScimDb, ctx: ScimContext, body: unknown): Promise<ScimResult> {
  const p = parseUser(body);
  if ("status" in p) return p;
  const names: Names = { displayName: p.displayName, givenName: p.givenName, familyName: p.familyName };
  const clash = await db.scimProvisionedIdentity.findFirst({ where: { organizationId: ctx.organizationId, deletedAt: null, OR: [{ externalId: p.externalId }, { email: p.email }] } });
  if (clash) return err(409, "A user with this userName or externalId is already provisioned.", "uniqueness");
  const now = ctx.now ?? new Date();
  // A user deleted earlier comes back on the same row, so the audit trail stays in one place.
  const deleted = await db.scimProvisionedIdentity.findFirst({ where: { organizationId: ctx.organizationId, deletedAt: { not: null }, OR: [{ externalId: p.externalId }, { email: p.email }] } });
  if (deleted) {
    const others = await db.scimProvisionedIdentity.findFirst({ where: { organizationId: ctx.organizationId, NOT: { id: deleted.id }, OR: [{ externalId: p.externalId }, { email: p.email }] } });
    if (others) return err(409, "A user with this userName or externalId is already provisioned.", "uniqueness");
    const row = await db.scimProvisionedIdentity.update({
      where: { id: deleted.id },
      data: { externalId: p.externalId, email: p.email, scimActive: p.active, lastSyncedAt: now, deprovisionedAt: p.active ? null : deleted.deprovisionedAt ?? now, deletedAt: null, ...names },
    });
    await audit(db, ctx, "identity.scim_provision", row, { active: p.active, restoredAfterDelete: true });
    return { status: 201, body: toScimUser(row, ctx.baseUrl) };
  }
  const row = await db.scimProvisionedIdentity.create({
    data: { organizationId: ctx.organizationId, externalId: p.externalId, email: p.email, scimActive: p.active, lastSyncedAt: now, deprovisionedAt: p.active ? null : now, ...names },
  });
  await audit(db, ctx, "identity.scim_provision", row, { active: p.active });
  return { status: 201, body: toScimUser(row, ctx.baseUrl) };
}

export async function replaceUser(db: ScimDb, ctx: ScimContext, id: string, body: unknown): Promise<ScimResult> {
  const row = await load(db, ctx, id);
  if (!row) return err(404, "User not found.");
  const p = parseUser(body);
  if ("status" in p) return p;
  const clash = await db.scimProvisionedIdentity.findFirst({ where: { organizationId: ctx.organizationId, NOT: { id: row.id }, OR: [{ externalId: p.externalId }, { email: p.email }] } });
  if (clash) return err(409, "Another provisioned user already has this userName or externalId.", "uniqueness");
  return { status: 200, body: toScimUser(await setActive(db, ctx, row, p.active, p.email, p.externalId, { displayName: p.displayName, givenName: p.givenName, familyName: p.familyName }), ctx.baseUrl) };
}

/** PATCH: supports the active flag (the operation identity providers use to deprovision) and userName/email changes. */
export async function patchUser(db: ScimDb, ctx: ScimContext, id: string, body: unknown): Promise<ScimResult> {
  const row = await load(db, ctx, id);
  if (!row) return err(404, "User not found.");
  const ops = patchOperations(body);
  if (!ops || ops.length === 0 || ops.length > 20) return err(400, "Operations must be a non-empty list.", "invalidSyntax");
  let active = row.scimActive, email = row.email;
  const names: Names = { displayName: row.displayName ?? null, givenName: row.givenName ?? null, familyName: row.familyName ?? null };
  for (const raw of ops) {
    const op = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const kind = typeof op.op === "string" ? op.op.toLowerCase() : "";
    const path = typeof op.path === "string" ? op.path.trim() : "";
    if (kind === "remove") {
      // Entra and Okta clear optional attributes with remove. Only name and profile fields can be removed.
      const k = normalizeUserPath(path);
      if (k === "displayname") names.displayName = null;
      else if (k === "name.givenname") names.givenName = null;
      else if (k === "name.familyname") names.familyName = null;
      else if (k === "name") { names.givenName = null; names.familyName = null; }
      else if (!k || k === "externalid" || !ignoredUserPath(k)) {
        return err(400, `Removing "${path || "(none)"}" is not supported.`, "noTarget");
      }
      continue;
    }
    if (kind !== "replace" && kind !== "add") return err(400, `Unsupported PATCH operation "${String(op.op)}".`, "invalidSyntax");
    const flat: Array<[string, unknown]> = [];
    for (const [key, value] of path ? [[path, op.value] as [string, unknown]] : op.value && typeof op.value === "object" ? Object.entries(op.value as Record<string, unknown>) : []) {
      // A value object may nest name parts: { name: { givenName } }.
      if (normalizeUserPath(key) === "name" && value && typeof value === "object" && !Array.isArray(value)) for (const [k2, v2] of Object.entries(value as Record<string, unknown>)) flat.push([`name.${k2}`, v2]);
      else flat.push([key, value]);
    }
    const values = flat;
    if (values.length === 0) return err(400, "Each operation needs a path or a value object.", "invalidSyntax");
    for (const [key, value] of values) {
      const k = normalizeUserPath(key);
      if (k === "displayname" || k === "name.givenname" || k === "name.familyname") {
        const v = nameField(value);
        if (v === "invalid") return err(400, `${key} must be text.`, "invalidValue");
        if (k === "displayname") names.displayName = v; else if (k === "name.givenname") names.givenName = v; else names.familyName = v;
      } else if (k === "active") {
        const a = parseActive(value);
        if (a === null || a === "invalid") return err(400, "active must be true or false.", "invalidValue");
        active = a;
      } else if (k === "username" || EMAIL_FILTER_PATH.test(k)) {
        if (typeof value !== "string" || !EMAIL.test(value.trim())) return err(400, "userName must be an email address.", "invalidValue");
        email = value.trim().toLowerCase();
      } else if (k === "emails" && Array.isArray(value)) {
        const list = value as Array<Record<string, unknown>>;
        const pick = list.find((e) => e && e.primary === true) ?? list.find((e) => e && e.type === "work") ?? list[0];
        if (pick && typeof pick.value === "string") {
          if (!EMAIL.test(pick.value.trim())) return err(400, "emails must hold an email address.", "invalidValue");
          email = pick.value.trim().toLowerCase();
        }
      } else if (ignoredUserPath(k)) {
        // Accepted and ignored: V19 stores only the email and status. externalId stays the id the user was created with.
      } else {
        return err(400, `Unsupported attribute "${key}".`, "invalidPath");
      }
    }
  }
  if (email !== row.email) {
    const clash = await db.scimProvisionedIdentity.findFirst({ where: { organizationId: ctx.organizationId, NOT: { id: row.id }, email } });
    if (clash) return err(409, "Another provisioned user already has this userName.", "uniqueness");
  }
  return { status: 200, body: toScimUser(await setActive(db, ctx, row, active, email, row.externalId, names), ctx.baseUrl) };
}

/** DELETE deprovisions and hides the user from SCIM (later requests get 404); the record stays for the audit trail. */
export async function deleteUser(db: ScimDb, ctx: ScimContext, id: string): Promise<ScimResult> {
  const row = await load(db, ctx, id);
  if (!row) return err(404, "User not found.");
  await setActive(db, ctx, row, false, row.email, row.externalId, undefined, true);
  return { status: 204, body: null };
}

export function serviceProviderConfig(baseUrl: string) {
  return {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
    documentationUri: "https://visionxixlabs.com/docs/members#scim",
    patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
    filter: { supported: true, maxResults: 100 }, changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false },
    authenticationSchemes: [{ type: "oauthbearertoken", name: "API key", description: "A V19 API key with the scim:provision scope, sent as a bearer token.", primary: true }],
    meta: { resourceType: "ServiceProviderConfig", location: `${baseUrl}/ServiceProviderConfig` },
  };
}

export function resourceTypes(baseUrl: string) {
  return {
    schemas: [SCIM_LIST_SCHEMA], totalResults: 2, startIndex: 1, itemsPerPage: 2,
    Resources: [
      { schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], id: "User", name: "User", endpoint: "/Users", schema: SCIM_USER_SCHEMA, meta: { resourceType: "ResourceType", location: `${baseUrl}/ResourceTypes/User` } },
      { schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], id: "Group", name: "Group", endpoint: "/Groups", schema: "urn:ietf:params:scim:schemas:core:2.0:Group", meta: { resourceType: "ResourceType", location: `${baseUrl}/ResourceTypes/Group` } },
    ],
  };
}

const attr = (name: string, o: { type?: string; required?: boolean; multiValued?: boolean; mutability?: string; uniqueness?: string; subAttributes?: unknown[] } = {}) => ({
  name, type: o.type ?? "string", multiValued: o.multiValued ?? false, required: o.required ?? false, caseExact: false,
  mutability: o.mutability ?? "readWrite", returned: "default", uniqueness: o.uniqueness ?? "none", ...(o.subAttributes ? { subAttributes: o.subAttributes } : {}),
});

/** GET /Schemas (RFC 7643 §7): the User and Group attributes V19 stores and returns. */
export function schemas(baseUrl: string) {
  const user = {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:Schema"], id: SCIM_USER_SCHEMA, name: "User", description: "A person your identity provider provisions. V19 stores the email, names and status; provisioning grants no access by itself.",
    attributes: [
      attr("userName", { required: true, uniqueness: "server" }),
      attr("name", { type: "complex", subAttributes: [attr("givenName"), attr("familyName"), attr("formatted", { mutability: "readOnly" })] }),
      attr("displayName"),
      attr("emails", { type: "complex", multiValued: true, subAttributes: [attr("value"), attr("type"), attr("primary", { type: "boolean" })] }),
      attr("active", { type: "boolean" }),
      attr("externalId"),
    ],
    meta: { resourceType: "Schema", location: `${baseUrl}/Schemas/${SCIM_USER_SCHEMA}` },
  };
  const group = {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:Schema"], id: "urn:ietf:params:scim:schemas:core:2.0:Group", name: "Group", description: "A group your identity provider pushes. It grants nothing until a workspace owner maps it to a role.",
    attributes: [
      attr("displayName", { required: true, uniqueness: "server" }),
      attr("members", { type: "complex", multiValued: true, subAttributes: [attr("value", { mutability: "immutable" }), attr("$ref", { type: "reference", mutability: "immutable" })] }),
      attr("externalId"),
    ],
    meta: { resourceType: "Schema", location: `${baseUrl}/Schemas/urn:ietf:params:scim:schemas:core:2.0:Group` },
  };
  return { schemas: [SCIM_LIST_SCHEMA], totalResults: 2, startIndex: 1, itemsPerPage: 2, Resources: [user, group] };
}
