import { describe, expect, it } from "vitest";
import { createUser, deleteUser, getUser, listUsers, parseFilter, patchUser, replaceUser, type ScimContext, type ScimDb, type ScimRow } from "../scimService";

/** In-memory stand-in for the four tables SCIM touches; matches the Prisma where shapes the service uses. */
function memoryDb() {
  const rows: ScimRow[] = [];
  const sessions = [
    { id: "s1", userId: "u_alex", organizationId: "org_a", revokedAt: null as Date | null, expiresAt: new Date("2099-01-01") },
    { id: "s2", userId: "u_alex", organizationId: "org_b", revokedAt: null as Date | null, expiresAt: new Date("2099-01-01") },
  ];
  const audits: Array<Record<string, unknown>> = [];
  const memberships = [
    { userId: "u_alex", organizationId: "org_a", role: "operator", acceptedAt: new Date("2026-01-01") as Date | null },
    { userId: "u_alex", organizationId: "org_b", role: "operator", acceptedAt: new Date("2026-01-01") as Date | null },
  ];
  let n = 0;
  const match = (r: ScimRow, w: Record<string, unknown>): boolean => Object.entries(w).every(([k, v]) => {
    if (k === "OR") return (v as Record<string, unknown>[]).some((o) => match(r, o));
    if (k === "NOT") return !match(r, v as Record<string, unknown>);
    const value = (r as unknown as Record<string, unknown>)[k] ?? null;
    if (v && typeof v === "object" && !(v instanceof Date) && "not" in v) return value !== (v as { not: unknown }).not;
    return value === v;
  });
  const keys: { organizationId: string; createdBy: string; revokedAt: Date | null; revokedReason?: string }[] = [
    { organizationId: "org_a", createdBy: "ALEX@example.com", revokedAt: null },
    { organizationId: "org_b", createdBy: "alex@example.com", revokedAt: null },
    { organizationId: "org_a", createdBy: "owner@example.com", revokedAt: null },
  ];
  const db: ScimDb = {
    scimProvisionedIdentity: {
      async findFirst({ where }) { return rows.find((r) => match(r, where)) ?? null; },
      async findMany({ where, skip, take }) { return rows.filter((r) => match(r, where)).slice(skip, skip + take); },
      async count({ where }) { return rows.filter((r) => match(r, where)).length; },
      async create({ data }) { const r = { id: `scim_${++n}`, ...data } as unknown as ScimRow; rows.push(r); return r; },
      async update({ where, data }) { const r = rows.find((x) => x.id === where.id)!; Object.assign(r, data); return r; },
    },
    user: { async findFirst({ where }) { return (where.email as { equals: string }).equals.toLowerCase() === "alex@example.com" ? { id: "u_alex" } : null; } },
    desktopSessionRecord: {
      async updateMany({ where, data }) {
        const hit = sessions.filter((s) => s.userId === where.userId && s.organizationId === where.organizationId && s.revokedAt === null);
        hit.forEach((s) => Object.assign(s, data));
        return { count: hit.length };
      },
    },
    orgMembership: {
      async updateMany({ where, data }) {
        const hit = memberships.filter((m) => m.userId === where.userId && m.organizationId === where.organizationId && m.acceptedAt !== null && m.role !== (where.role as { not: string }).not);
        hit.forEach((m) => Object.assign(m, data));
        return { count: hit.length };
      },
    },
    secureAuditRecord: { async create({ data }) { audits.push(data); return data; } },
    apiKey: {
      async updateMany({ where, data }) {
        const hit = keys.filter((k) => k.organizationId === where.organizationId && k.revokedAt === null && k.createdBy.toLowerCase() === (where.createdBy as { equals: string }).equals.toLowerCase());
        hit.forEach((k) => Object.assign(k, data));
        return { count: hit.length };
      },
    },
  };
  return { db, rows, sessions, audits, memberships, keys };
}

const ctx = { organizationId: "org_a", apiKeyId: "key_1", baseUrl: "https://visionxixlabs.com/api/scim/v2", now: new Date("2026-11-28T12:00:00Z") };
const entraUser = { schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], externalId: "e-123", userName: "Alex@Example.com", active: true, emails: [{ primary: true, type: "work", value: "Alex@Example.com" }], displayName: "Alex" };

describe("SCIM provisioning", () => {
  it("creates a provisioned identity only, returns a SCIM user and audits it", async () => {
    const { db, rows, audits } = memoryDb();
    const r = await createUser(db, ctx, entraUser);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ id: "scim_1", userName: "alex@example.com", externalId: "e-123", active: true, meta: { location: `${ctx.baseUrl}/Users/scim_1` } });
    expect(rows[0]).toMatchObject({ organizationId: "org_a", email: "alex@example.com", scimActive: true });
    expect(audits.map((a) => a.action)).toEqual(["identity.scim_provision"]);
  });

  it("refuses duplicates by externalId or userName with a SCIM uniqueness error", async () => {
    const { db } = memoryDb();
    await createUser(db, ctx, entraUser);
    expect((await createUser(db, ctx, { ...entraUser, externalId: "other" })).body).toMatchObject({ status: "409", scimType: "uniqueness" });
    expect((await createUser(db, ctx, { ...entraUser, userName: "b@example.com", emails: [] })).status).toBe(409);
  });

  it("filters the way Entra and Okta match users, and rejects other filters", async () => {
    const { db } = memoryDb();
    await createUser(db, ctx, entraUser);
    const hit = await listUsers(db, ctx, { filter: 'userName eq "ALEX@example.com"', startIndex: null, count: null });
    expect(hit.body).toMatchObject({ totalResults: 1, Resources: [{ externalId: "e-123" }] });
    expect((await listUsers(db, ctx, { filter: 'externalId eq "nope"', startIndex: null, count: null })).body).toMatchObject({ totalResults: 0, Resources: [] });
    expect((await listUsers(db, ctx, { filter: 'displayName co "a"', startIndex: null, count: null })).body).toMatchObject({ status: "400", scimType: "invalidFilter" });
    expect(parseFilter('userName eq "a\\"b@x.io"')).toEqual({ field: "email", value: 'a"b@x.io' });
  });

  it("never reads or changes another workspace's users", async () => {
    const { db } = memoryDb();
    const created = await createUser(db, ctx, entraUser);
    const id = (created.body as { id: string }).id;
    const other = { ...ctx, organizationId: "org_b" };
    expect((await getUser(db, other, id)).status).toBe(404);
    expect((await patchUser(db, other, id, { Operations: [{ op: "replace", path: "active", value: false }] })).status).toBe(404);
    expect((await deleteUser(db, other, id)).status).toBe(404);
    expect((await listUsers(db, other, { filter: null, startIndex: null, count: null })).body).toMatchObject({ totalResults: 0 });
  });

  it("deprovisions on Entra's PATCH active False: keeps the record, revokes only this workspace's sessions, audits", async () => {
    const { db, rows, sessions, audits, memberships, keys } = memoryDb();
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    const r = await patchUser(db, ctx, id, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "Replace", path: "active", value: "False" }] });
    expect(r.body).toMatchObject({ active: false });
    expect(rows[0]).toMatchObject({ scimActive: false, deprovisionedAt: ctx.now });
    expect(sessions.find((s) => s.id === "s1")?.revokedAt).toEqual(ctx.now);
    expect(sessions.find((s) => s.id === "s2")?.revokedAt).toBeNull();
    expect(memberships.map((m) => m.acceptedAt === null)).toEqual([true, false]);
    expect(audits.at(-1)).toMatchObject({ action: "identity.scim_deprovision", detail: { sessionsRevoked: 1, membershipSuspended: true, keysRevoked: 1, apiKeyId: "key_1" } });
    // Round 18: the API keys Alex made in this workspace stop working too; other workspaces' and other people's keys don't.
    expect(keys.map((k) => k.revokedAt)).toEqual([ctx.now, null, null]);
  });

  it("accepts Okta's value-object PATCH and reactivation", async () => {
    const { db, audits } = memoryDb();
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    await patchUser(db, ctx, id, { Operations: [{ op: "replace", value: { active: false } }] });
    const back = await patchUser(db, ctx, id, { Operations: [{ op: "replace", value: { active: true, displayName: "Alex R" } }] });
    expect(back.body).toMatchObject({ active: true });
    expect(audits.map((a) => a.action)).toEqual(["identity.scim_provision", "identity.scim_deprovision", "identity.scim_reactivate"]);
  });

  it("never suspends the workspace owner, and reactivation does not restore access by itself", async () => {
    const { db, memberships, audits } = memoryDb();
    memberships[0].role = "owner";
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    await deleteUser(db, ctx, id);
    expect(memberships[0].acceptedAt).not.toBeNull();
    expect(audits.at(-1)).toMatchObject({ detail: { membershipSuspended: false, sessionsRevoked: 1 } });
    memberships[0].role = "operator"; memberships[0].acceptedAt = null;
    await patchUser(db, ctx, id, { Operations: [{ op: "replace", path: "active", value: true }] });
    expect(memberships[0].acceptedAt).toBeNull();
  });

  it("DELETE deprovisions once, then the user is gone from SCIM (404) while the record stays", async () => {
    const { db, rows, audits } = memoryDb();
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    expect((await deleteUser(db, ctx, id)).status).toBe(204);
    expect((await getUser(db, ctx, id)).status).toBe(404);
    expect((await deleteUser(db, ctx, id)).status).toBe(404);
    expect((await listUsers(db, ctx, { filter: 'userName eq "alex@example.com"', startIndex: null, count: null })).body).toMatchObject({ totalResults: 0 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ scimActive: false, deletedAt: ctx.now });
    expect(audits.filter((a) => a.action === "identity.scim_deprovision")).toHaveLength(1);
  });

  it("re-creating a deleted user reuses the same record and does not restore access by itself", async () => {
    const { db, rows, audits, memberships } = memoryDb();
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    await deleteUser(db, ctx, id);
    const again = await createUser(db, ctx, entraUser);
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ id, active: true });
    expect(rows).toHaveLength(1);
    expect(rows[0].deletedAt).toBeNull();
    expect(memberships.find((m) => m.organizationId === "org_a")?.acceptedAt).toBeNull();
    expect(audits.at(-1)).toMatchObject({ action: "identity.scim_provision", detail: { restoredAfterDelete: true } });
  });

  it("keeps and returns the names identity providers send, and clears them with remove", async () => {
    const { db } = memoryDb();
    const created = await createUser(db, ctx, { ...entraUser, displayName: "Alex Rivera", name: { givenName: "Alex", familyName: "Rivera" } });
    expect(created.body).toMatchObject({ displayName: "Alex Rivera", name: { givenName: "Alex", familyName: "Rivera", formatted: "Alex Rivera" } });
    const id = (created.body as { id: string }).id;
    // Entra: path-based replace; Okta: value object with nested name.
    expect((await patchUser(db, ctx, id, { Operations: [{ op: "Replace", path: "name.givenName", value: "Alexandra" }] })).body).toMatchObject({ name: { givenName: "Alexandra" } });
    expect((await patchUser(db, ctx, id, { Operations: [{ op: "replace", value: { name: { familyName: "Rivers" }, displayName: "Alexandra Rivers" } }] })).body).toMatchObject({ displayName: "Alexandra Rivers", name: { familyName: "Rivers" } });
    const cleared = await patchUser(db, ctx, id, { Operations: [{ op: "Remove", path: "displayName" }, { op: "Remove", path: "title" }, { op: "Remove", path: "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:manager" }] });
    expect(cleared.status).toBe(200);
    expect(cleared.body).not.toHaveProperty("displayName");
    expect((await patchUser(db, ctx, id, { Operations: [{ op: "Add", path: "emails", value: [{ type: "work", value: "Alex.R@Example.com", primary: true }] }] })).body).toMatchObject({ userName: "alex.r@example.com" });
  });

  it("rejects bad input without changing anything", async () => {
    const { db, rows } = memoryDb();
    expect((await createUser(db, ctx, { userName: "not-an-email" })).status).toBe(400);
    expect((await createUser(db, ctx, { userName: "a@b.io", active: "maybe" })).status).toBe(400);
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    expect((await patchUser(db, ctx, id, { Operations: [{ op: "remove", path: "active" }] })).status).toBe(400);
    expect((await patchUser(db, ctx, id, { Operations: [{ op: "remove", path: "userName" }] })).body).toMatchObject({ scimType: "noTarget" });
    expect((await patchUser(db, ctx, id, { Operations: [{ op: "replace", path: "roles", value: "admin" }] })).body).toMatchObject({ scimType: "invalidPath" });
    expect((await patchUser(db, ctx, id, { Operations: [] })).status).toBe(400);
    expect(rows[0]).toMatchObject({ scimActive: true, email: "alex@example.com" });
  });

  it("PUT replaces email and status and refuses a clash with another user", async () => {
    const { db } = memoryDb();
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    await createUser(db, ctx, { userName: "sam@example.com", externalId: "e-9" });
    expect((await replaceUser(db, ctx, id, { userName: "sam@example.com", externalId: "e-123" })).status).toBe(409);
    expect((await replaceUser(db, ctx, id, { userName: "alex.r@example.com", externalId: "e-123", active: true })).body).toMatchObject({ userName: "alex.r@example.com" });
  });
});

describe("SCIM /Schemas", () => {
  it("describes the User and Group attributes V19 keeps", async () => {
    const { schemas } = await import("../scimService");
    const body = schemas("https://visionxixlabs.com/api/scim/v2");
    expect(body.totalResults).toBe(2);
    const user = body.Resources[0];
    expect(user.attributes.map((a: { name: string }) => a.name)).toEqual(["userName", "name", "displayName", "emails", "active", "externalId"]);
    expect(body.Resources[1].meta.location).toBe("https://visionxixlabs.com/api/scim/v2/Schemas/urn:ietf:params:scim:schemas:core:2.0:Group");
  });
});

/**
 * Requests as Okta and Microsoft Entra ID send them (Okta SCIM 2.0 guide; Entra SCIM API reference;
 * WorkOS's comparison of both). Each must succeed against V19 without special configuration.
 */
describe("SCIM user requests as Okta and Entra send them", () => {
  const oktaCreate = {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], userName: "alex@example.com", name: { givenName: "Alex", familyName: "Rivera" },
    emails: [{ primary: true, value: "alex@example.com", type: "work" }], displayName: "Alex Rivera", locale: "en-US", externalId: "00u1abcd", groups: [], password: "placeholder-not-stored", active: true,
  };

  it("Okta: startup page, existence check, create, deactivate by path-less PATCH, then an empty match", async () => {
    const { db, rows, memberships } = memoryDb();
    expect((await listUsers(db, ctx, { filter: null, startIndex: "1", count: "2" })).body).toMatchObject({ totalResults: 0, startIndex: 1, itemsPerPage: 0, Resources: [] });
    expect((await listUsers(db, ctx, { filter: 'userName eq "alex@example.com"', startIndex: "1", count: "100" })).body).toMatchObject({ totalResults: 0 });
    const created = await createUser(db, ctx, oktaCreate);
    expect(created.status).toBe(201);
    expect(rows[0]).not.toHaveProperty("password");
    const id = (created.body as { id: string }).id;
    const off = await patchUser(db, ctx, id, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", value: { active: false } }] });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ active: false });
    expect(memberships.find((m) => m.organizationId === "org_a")!.acceptedAt).toBeNull();
    const list = (await listUsers(db, ctx, { filter: null, startIndex: "1", count: "100" })).body as { totalResults: number; startIndex: number; itemsPerPage: number };
    expect([typeof list.totalResults, typeof list.startIndex, typeof list.itemsPerPage]).toEqual(["number", "number", "number"]);
  });

  it("Okta: profile update by PUT with the full user object", async () => {
    const { db } = memoryDb();
    const id = ((await createUser(db, ctx, oktaCreate)).body as { id: string }).id;
    const r = await replaceUser(db, ctx, id, { ...oktaCreate, id, name: { givenName: "Alexandra", familyName: "Rivera" } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: { givenName: "Alexandra" } });
  });

  it("Entra: capitalized ops, \"False\" string, emails filter paths, URN-prefixed core paths and extensions", async () => {
    const { db } = memoryDb();
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    const ops = (Operations: unknown[]) => patchUser(db, ctx, id, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations });
    expect((await ops([{ op: "Replace", path: "displayName", value: "Alex R" }])).status).toBe(200);
    expect((await ops([{ op: "Add", path: 'emails[type eq "work"].value', value: "alex.r@example.com" }])).body).toMatchObject({ userName: "alex.r@example.com" });
    expect((await ops([{ op: "replace", path: 'emails[type eq "work" and primary eq true].value', value: "alex@example.com" }])).body).toMatchObject({ userName: "alex@example.com" });
    expect((await ops([{ op: "replace", path: "urn:ietf:params:scim:schemas:core:2.0:User:name", value: { familyName: "Rivera", givenName: "Alex" } }])).body).toMatchObject({ name: { givenName: "Alex", familyName: "Rivera" } });
    expect((await ops([{ op: "replace", path: "urn:ietf:params:scim:schemas:core:2.0:User:addresses", value: [{ type: "work", locality: "Atlanta" }] }])).status).toBe(200);
    expect((await ops([{ op: "replace", path: "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:manager", value: { value: "mgr-1" } }])).status).toBe(200);
    expect((await ops([{ op: "Add", path: "manager", value: [{ $ref: null, value: "mgr-1" }] }])).status).toBe(200);
    expect((await ops([{ op: "add", path: "urn:ietf:params:scim:schemas:extension:Microsoft:Entra:2.0:CustomSecurityAttributes:Project.ProjectName", value: "Hub" }])).status).toBe(200);
    expect((await ops([{ op: "Remove", path: "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:manager" }])).status).toBe(200);
    const off = await ops([{ op: "Replace", path: "active", value: "False" }]);
    expect(off.body).toMatchObject({ active: false });
  });

  it("Entra: one path-less replace with dotted and URN keys (the aadOptscim062020 flag)", async () => {
    const { db } = memoryDb();
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    const r = await patchUser(db, ctx, id, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", value: {
      displayName: "Alex Rivera", "name.givenName": "Alex", "name.familyName": "Rivera", "urn:ietf:params:scim:schemas:core:2.0:User:title": "Engineer",
      "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department": "Platform", active: false,
    } }] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ displayName: "Alex Rivera", name: { givenName: "Alex", familyName: "Rivera" }, active: false });
  });

  it("accepts the lowercase \"operations\" key (SCIM attribute names are case-insensitive)", async () => {
    const { db } = memoryDb();
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    expect((await patchUser(db, ctx, id, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], operations: [{ op: "replace", path: "displayName", value: "Alex" }] })).status).toBe(200);
  });

  it("still refuses what V19 cannot honor: removing userName or externalId, unknown attributes, a remove with no path", async () => {
    const { db } = memoryDb();
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    const ops = (Operations: unknown[]) => patchUser(db, ctx, id, { Operations });
    expect((await ops([{ op: "remove", path: "userName" }])).status).toBe(400);
    expect((await ops([{ op: "remove", path: "externalId" }])).status).toBe(400);
    expect((await ops([{ op: "remove" }])).body).toMatchObject({ scimType: "noTarget" });
    expect((await ops([{ op: "replace", path: "favoriteColor", value: "blue" }])).body).toMatchObject({ scimType: "invalidPath" });
    expect((await ops([{ op: "replace", path: "active", value: "maybe" }])).body).toMatchObject({ scimType: "invalidValue" });
  });

  it("Entra lookups: id eq, active eq, and attributes / excludedAttributes projection", async () => {
    const { db } = memoryDb();
    const id = ((await createUser(db, ctx, { ...entraUser, name: { givenName: "Alex", familyName: "Rivera" } })).body as { id: string }).id;
    await createUser(db, ctx, { ...entraUser, externalId: "e-2", userName: "sam@example.com", emails: undefined, active: false });
    expect((await listUsers(db, ctx, { filter: `id eq "${id}"`, startIndex: null, count: null })).body).toMatchObject({ totalResults: 1 });
    expect((await listUsers(db, ctx, { filter: 'id eq "not/valid"', startIndex: null, count: null })).body).toMatchObject({ totalResults: 0 });
    expect((await listUsers(db, ctx, { filter: "active eq true", startIndex: null, count: null })).body).toMatchObject({ totalResults: 1 });
    expect((await listUsers(db, ctx, { filter: "active eq false", startIndex: null, count: null })).body).toMatchObject({ totalResults: 1 });
    const only = (await getUser(db, ctx, id, { attributes: "displayName,userName" })).body!;
    expect(Object.keys(only).sort()).toEqual(["displayName", "id", "schemas", "userName"]);
    const withName = (await listUsers(db, ctx, { filter: `id eq "${id}"`, startIndex: null, count: null, attributes: "name.familyName,displayName" })).body as { Resources: Array<Record<string, unknown>> };
    expect(withName.Resources[0]).toHaveProperty("name");
    expect(withName.Resources[0]).not.toHaveProperty("emails");
    const without = (await getUser(db, ctx, id, { excludedAttributes: "name.familyName,displayName" })).body!;
    expect(without).not.toHaveProperty("displayName");
    expect(without.name).toEqual({ givenName: "Alex", formatted: "Alex Rivera" });
    expect(without).toHaveProperty("userName");
  });

  it("returns 404 with the SCIM error schema for an unknown or deleted user", async () => {
    const { db } = memoryDb();
    const id = ((await createUser(db, ctx, entraUser)).body as { id: string }).id;
    await deleteUser(db, ctx, id);
    expect(await getUser(db, ctx, id)).toEqual({ status: 404, body: { schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"], status: "404", detail: "User not found." } });
  });
  it("collects one lifecycle event per provision, deprovision and reactivation for the webhooks", async () => {
    const { db } = memoryDb();
    const c: ScimContext = { ...ctx, events: [] };
    const id = ((await createUser(db, c, entraUser)).body as { id: string }).id;
    await patchUser(db, c, id, { Operations: [{ op: "replace", path: "displayName", value: "Alex R" }] });
    await patchUser(db, c, id, { Operations: [{ op: "replace", path: "active", value: false }] });
    await patchUser(db, c, id, { Operations: [{ op: "replace", path: "active", value: true }] });
    expect(c.events!.map((e) => e.eventKind)).toEqual(["identity.scim_provisioned", "identity.scim_deprovisioned", "identity.scim_reactivated"]);
    expect(c.events![0].data).toEqual({ identityId: id, externalId: "e-123", userName: "alex@example.com", active: true });
    expect(c.events![1].data).toEqual({ identityId: id, externalId: "e-123", userName: "alex@example.com", active: false, sessionsRevoked: 1, membershipSuspended: true, keysRevoked: 1 });
    // A context without an events list (reads, cron, tests) collects nothing and never fails.
    expect(ctx).not.toHaveProperty("events");
  });
});
