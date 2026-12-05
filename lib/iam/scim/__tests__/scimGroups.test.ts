import { describe, expect, it } from "vitest";
import { applyGroupRoles, createGroup, patchGroup, listGroups, type ScimGroupDb, type ScimGroupRow } from "../scimGroups";

function memory() {
  const identities = [
    { id: "i_ann", organizationId: "o", email: "ann@corp.test", scimActive: true },
    { id: "i_bob", organizationId: "o", email: "bob@corp.test", scimActive: true },
    { id: "i_own", organizationId: "o", email: "owner@corp.test", scimActive: true },
    { id: "i_new", organizationId: "o", email: "new@corp.test", scimActive: true },
    { id: "i_off", organizationId: "o", email: "off@corp.test", scimActive: false },
  ];
  const users = [{ id: "u_ann", email: "Ann@corp.test" }, { id: "u_bob", email: "bob@corp.test" }, { id: "u_own", email: "owner@corp.test" }, { id: "u_off", email: "off@corp.test" }];
  const memberships = [
    { id: "m_ann", organizationId: "o", userId: "u_ann", role: "read_only", acceptedAt: new Date() },
    { id: "m_bob", organizationId: "o", userId: "u_bob", role: "admin", acceptedAt: new Date() },
    { id: "m_own", organizationId: "o", userId: "u_own", role: "owner", acceptedAt: new Date() },
    { id: "m_off", organizationId: "o", userId: "u_off", role: "read_only", acceptedAt: new Date() },
  ];
  const groups: ScimGroupRow[] = [];
  const audits: Record<string, unknown>[] = [];
  let n = 0;
  const inList = (v: unknown, x: string) => (v && typeof v === "object" && "in" in (v as object) ? ((v as { in: string[] }).in.includes(x)) : v === x);
  const db: ScimGroupDb = {
    scimGroup: {
      async findFirst({ where }) { return groups.find((g) => g.organizationId === where.organizationId && (!where.id || g.id === where.id) && (!where.displayName || g.displayName === where.displayName) && (!where.NOT || g.id !== (where.NOT as { id: string }).id)) ?? null; },
      async findMany({ where }) { return groups.filter((g) => g.organizationId === where.organizationId && (!("mappedRole" in where) || g.mappedRole !== null) && (!where.memberIds || g.memberIds.some((m) => (where.memberIds as { hasSome: string[] }).hasSome.includes(m)))); },
      async count({ where }) { return groups.filter((g) => g.organizationId === where.organizationId).length; },
      async create({ data }) { const g = { id: `g${++n}`, externalId: null, mappedRole: null, memberIds: [], ...data } as unknown as ScimGroupRow; groups.push(g); return g; },
      async update({ where, data }) { const g = groups.find((x) => x.id === where.id)!; Object.assign(g, data); return g; },
      async delete({ where }) { groups.splice(groups.findIndex((g) => g.id === where.id), 1); return {}; },
    },
    scimProvisionedIdentity: { async findMany({ where }) { return identities.filter((i) => i.organizationId === where.organizationId && inList(where.id, i.id)); } },
    user: { async findMany({ where }) { const emails = (where.OR as Array<{ email: { equals: string } }>).map((o) => o.email.equals.toLowerCase()); return users.filter((u) => emails.includes(u.email.toLowerCase())); } },
    orgMembership: {
      async findMany({ where }) { return memberships.filter((m) => m.organizationId === where.organizationId && inList(where.userId, m.userId) && m.acceptedAt); },
      async updateMany({ where, data }) { const m = memberships.find((x) => x.id === where.id && x.role === where.role); if (!m) return { count: 0 }; Object.assign(m, data); return { count: 1 }; },
    },
    secureAuditRecord: { async create({ data }) { audits.push(data); return data; } },
  };
  return { db, groups, memberships, audits };
}
const ctx = { organizationId: "o", apiKeyId: "k", baseUrl: "https://visionxixlabs.com/api/scim/v2" };
const allow = { privilegeIncreaseAllowed: true };
const role = (mem: ReturnType<typeof memory>["memberships"], id: string) => mem.find((m) => m.id === id)!.role;

describe("SCIM groups to roles (FedRAMP AC-2)", () => {
  it("creates a group from the identity provider, keeping only members provisioned here, and grants nothing unmapped", async () => {
    const { db, groups, memberships } = memory();
    const r = await createGroup(db, ctx, { schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"], displayName: "V19 Operators", members: [{ value: "i_ann" }, { value: "i_stranger" }] }, allow);
    expect(r.status).toBe(201);
    expect(groups[0].memberIds).toEqual(["i_ann"]);
    expect(role(memberships, "m_ann")).toBe("read_only");
    expect((await listGroups(db, ctx, { filter: 'displayName eq "V19 Operators"', startIndex: null, count: null })).body).toMatchObject({ totalResults: 1 });
    const slim = (await listGroups(db, ctx, { filter: null, startIndex: null, count: null, excludedAttributes: "members" })).body as { Resources: Array<Record<string, unknown>> };
    expect(slim.Resources[0]).not.toHaveProperty("members");
    expect(slim.Resources[0]).toMatchObject({ displayName: "V19 Operators" });
  });
  it("gives mapped-group members the highest mapped role, never the owner, never adds anyone", async () => {
    const { db, groups, memberships } = memory();
    await createGroup(db, ctx, { displayName: "Ops", members: [{ value: "i_ann" }, { value: "i_own" }, { value: "i_new" }, { value: "i_off" }] }, allow);
    await createGroup(db, ctx, { displayName: "Readers", members: [{ value: "i_ann" }, { value: "i_bob" }] }, allow);
    groups[0].mappedRole = "operator"; groups[1].mappedRole = "read_only";
    const changes = await applyGroupRoles(db, ctx, ["i_ann", "i_bob", "i_own", "i_new", "i_off"], allow);
    expect(role(memberships, "m_ann")).toBe("operator");
    expect(role(memberships, "m_bob")).toBe("read_only");
    expect(role(memberships, "m_own")).toBe("owner");
    expect(role(memberships, "m_off")).toBe("read_only");
    expect(changes).toHaveLength(2);
  });
  it("can lower but not raise roles while Governance holds privilege increases", async () => {
    const { db, groups, memberships } = memory();
    await createGroup(db, ctx, { displayName: "Ops", members: [{ value: "i_ann" }, { value: "i_bob" }] }, allow);
    groups[0].mappedRole = "operator";
    await applyGroupRoles(db, ctx, ["i_ann", "i_bob"], { privilegeIncreaseAllowed: false });
    expect(role(memberships, "m_ann")).toBe("read_only");
    expect(role(memberships, "m_bob")).toBe("operator");
  });
  it("applies Entra-style PATCH member adds and filtered removes", async () => {
    const { db, groups, memberships } = memory();
    await createGroup(db, ctx, { displayName: "Admins" }, allow);
    groups[0].mappedRole = "admin";
    await patchGroup(db, ctx, groups[0].id, { Operations: [{ op: "Add", path: "members", value: [{ value: "i_ann" }] }] }, allow);
    expect(role(memberships, "m_ann")).toBe("admin");
    const r = await patchGroup(db, ctx, groups[0].id, { Operations: [{ op: "Remove", path: 'members[value eq "i_ann"]' }] }, allow);
    expect(r.body).toMatchObject({ members: [] });
  });
});

describe("SCIM group requests as Okta and Entra send them", () => {
  it("Okta: create empty group, look up by displayName, rename with a path-less { id, displayName }, add/remove members in one request", async () => {
    const { db, groups } = memory();
    const g = await createGroup(db, ctx, { schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"], displayName: "Test SCIMv2", members: [] }, allow);
    expect(g.body).toMatchObject({ displayName: "Test SCIMv2", members: [] });
    const id = (g.body as { id: string }).id;
    expect((await listGroups(db, ctx, { filter: 'displayName eq "Test SCIMv2"', startIndex: "1", count: "100" })).body).toMatchObject({ totalResults: 1 });
    const renamed = await patchGroup(db, ctx, id, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", value: { id, displayName: "Platform team" } }] }, allow);
    expect(renamed.status).toBe(200);
    expect(groups[0].displayName).toBe("Platform team");
    await patchGroup(db, ctx, id, { Operations: [{ op: "add", path: "members", value: [{ value: "i_ann", display: "ann@corp.test" }, { value: "i_bob" }] }] }, allow);
    const r = await patchGroup(db, ctx, id, { Operations: [
      { op: "remove", path: 'members[value eq "i_ann"]' },
      { op: "add", path: "members", value: [{ value: "i_new", display: "new@corp.test" }] },
    ] }, allow);
    expect(r.status).toBe(200);
    expect(groups[0].memberIds.sort()).toEqual(["i_bob", "i_new"]);
    await patchGroup(db, ctx, id, { Operations: [{ op: "replace", path: "members", value: [{ value: "i_ann" }] }] }, allow);
    expect(groups[0].memberIds).toEqual(["i_ann"]);
  });

  it("Entra: capitalized ops, lowercase operations key, Entra group extension, remove by value array, id filter", async () => {
    const { db, groups } = memory();
    const g = await createGroup(db, ctx, { schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group", "urn:ietf:params:scim:schemas:extension:Microsoft:Entra:2.0:Group"], displayName: "Test SCIM Group", "urn:ietf:params:scim:schemas:extension:Microsoft:Entra:2.0:Group": { mailEnabled: false, securityEnabled: true } }, allow);
    const id = (g.body as { id: string }).id;
    await patchGroup(db, ctx, id, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "Add", path: "members", value: [{ value: "i_ann" }, { value: "i_bob" }] }] }, allow);
    await patchGroup(db, ctx, id, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], operations: [{ op: "replace", path: "displayName", value: "SCIM Testing Group Edited" }] }, allow);
    await patchGroup(db, ctx, id, { Operations: [{ op: "replace", path: "urn:ietf:params:scim:schemas:extension:Microsoft:Entra:2.0:Group:description", value: "Finance group" }] }, allow);
    await patchGroup(db, ctx, id, { Operations: [{ op: "Remove", path: "members", value: [{ value: "i_ann" }] }] }, allow);
    expect(groups[0]).toMatchObject({ displayName: "SCIM Testing Group Edited", memberIds: ["i_bob"] });
    const found = await listGroups(db, ctx, { filter: `id eq "${id}"`, startIndex: null, count: null, excludedAttributes: "members" });
    expect(found.status).toBe(200);
  });
});
