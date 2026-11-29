import { describe, expect, it } from "vitest";
import { addAdmin, createEnterprise, enterpriseOverview, issueLinkCode, myEnterprises, redeemLinkCode, unlinkWorkspace, type EnterpriseDb, type OverviewReaders } from "../enterpriseService";

/* eslint-disable @typescript-eslint/no-explicit-any */
function memory() {
  const accounts: any[] = [], admins: any[] = [], links: any[] = [], codes: any[] = [], audits: any[] = [];
  const users = [{ id: "u_owner", email: "owner@a.com" }, { id: "u_b", email: "b@b.com" }, { id: "u_stranger", email: "x@x.com" }];
  const memberships = [{ userId: "u_owner", organizationId: "ws_a", acceptedAt: new Date() }, { userId: "u_b", organizationId: "ws_b", acceptedAt: new Date() }];
  let n = 0;
  const db: EnterpriseDb = {
    enterpriseAccount: { async create({ data }) { const r = { id: `ent_${++n}`, createdAt: new Date(), ...data }; accounts.push(r); return r; }, async findUnique({ where }) { return accounts.find((a) => a.id === where.id) ?? null; } },
    enterpriseAdmin: {
      async create({ data }) { admins.push(data); return data; },
      async findUnique({ where }) { return admins.find((a) => a.enterpriseId === where.enterpriseId_userId.enterpriseId && a.userId === where.enterpriseId_userId.userId) ?? null; },
      async findMany({ where }) { return admins.filter((a) => a.userId === where.userId); },
      async count() { return admins.length; }, async delete() { return null; },
    },
    enterpriseWorkspace: {
      async create({ data }) { if (links.some((l) => l.organizationId === data.organizationId)) throw Object.assign(new Error("dup"), { code: "P2002" }); links.push({ ...data, linkedAt: new Date() }); return data; },
      async findUnique({ where }) { return links.find((l) => l.organizationId === where.organizationId) ?? null; },
      async findMany({ where }) { return links.filter((l) => l.enterpriseId === where.enterpriseId); },
      async count({ where }) { return links.filter((l) => l.enterpriseId === where.enterpriseId).length; },
      async deleteMany({ where }) { const i = links.findIndex((l) => l.organizationId === where.organizationId); if (i < 0) return { count: 0 }; links.splice(i, 1); return { count: 1 }; },
    },
    enterpriseLinkCode: {
      async create({ data }) { codes.push({ ...data, usedAt: null }); return data; },
      async findUnique({ where }) { return codes.find((c) => c.codeHash === where.codeHash) ?? null; },
      async updateMany({ where, data }) { const c = codes.find((x) => x.codeHash === where.codeHash && x.usedAt === null && x.expiresAt > (where.expiresAt as any).gt); if (!c) return { count: 0 }; c.usedAt = data.usedAt; return { count: 1 }; },
    },
    user: { async findFirst({ where }) { return users.find((u) => u.email === where.email) ?? null; } },
    orgMembership: {
      async count({ where }) { return memberships.filter((m) => m.organizationId === where.organizationId).length; },
      async findFirst({ where }) { return memberships.find((m) => m.userId === where.userId && (where.organizationId as any).in.includes(m.organizationId)) ?? null; },
    },
    secureAuditRecord: { async create({ data }) { audits.push(data); return data; } },
  };
  return { db, links, codes, audits };
}
const readers: OverviewReaders = { ownerEmail: async (o) => `${o}@owner`, members: async () => 3, sso: async () => [{ protocol: "oidc", status: "active" }], scim: async () => ({ active: 5, deprovisioned: 1 }), deployments: async () => ({ total: 12, failed: 2, last: new Date("2026-11-28T00:00:00Z") }) };

describe("enterprise accounts", () => {
  it("a workspace owner creates one and becomes its owner; admins of other roles cannot", async () => {
    const { db, links, audits } = memory();
    expect((await createEnterprise(db, { userId: "u_owner", organizationId: "ws_a", workspaceRole: "admin", name: "Acme" }))).toMatchObject({ ok: false, error: "workspace_owner_required" });
    const r = await createEnterprise(db, { userId: "u_owner", organizationId: "ws_a", workspaceRole: "owner", name: "Acme Health" });
    expect(r).toMatchObject({ ok: true, data: { name: "Acme Health" } });
    expect(links).toEqual([expect.objectContaining({ organizationId: "ws_a" })]);
    expect(audits.at(-1)).toMatchObject({ action: "enterprise.created", organizationId: "ws_a" });
    expect(await createEnterprise(db, { userId: "u_owner", organizationId: "ws_a", workspaceRole: "owner", name: "Again" })).toMatchObject({ ok: false, error: "workspace_already_in_enterprise" });
  });

  it("linking needs both sides: an admin's one-time code redeemed by the other workspace's owner", async () => {
    const { db } = memory();
    const ent = await createEnterprise(db, { userId: "u_owner", organizationId: "ws_a", workspaceRole: "owner", name: "Acme" });
    const id = (ent as any).data.id;
    expect(await issueLinkCode(db, { userId: "u_stranger", organizationId: "ws_x", enterpriseId: id })).toMatchObject({ ok: false, error: "enterprise_admin_required" });
    const code = ((await issueLinkCode(db, { userId: "u_owner", organizationId: "ws_a", enterpriseId: id })) as any).data.code;
    expect(await redeemLinkCode(db, { userId: "u_b", organizationId: "ws_b", workspaceRole: "admin", code })).toMatchObject({ ok: false, error: "workspace_owner_required" });
    expect(await redeemLinkCode(db, { userId: "u_b", organizationId: "ws_b", workspaceRole: "owner", code })).toMatchObject({ ok: true, data: { enterpriseId: id } });
    expect(await redeemLinkCode(db, { userId: "u_c", organizationId: "ws_c", workspaceRole: "owner", code })).toMatchObject({ ok: false, error: "code_expired_or_used" });
    const late = ((await issueLinkCode(db, { userId: "u_owner", organizationId: "ws_a", enterpriseId: id, now: new Date("2020-01-01") })) as any).data.code;
    expect(await redeemLinkCode(db, { userId: "u_c", organizationId: "ws_c", workspaceRole: "owner", code: late })).toMatchObject({ ok: false, error: "code_expired_or_used" });
    expect(await redeemLinkCode(db, { userId: "u_c", organizationId: "ws_c", workspaceRole: "owner", code: "ent_short" })).toMatchObject({ ok: false, error: "code_invalid" });
  });

  it("gives admins a read-only summary across workspaces; nobody else", async () => {
    const { db } = memory();
    const id = ((await createEnterprise(db, { userId: "u_owner", organizationId: "ws_a", workspaceRole: "owner", name: "Acme" })) as any).data.id;
    const code = ((await issueLinkCode(db, { userId: "u_owner", organizationId: "ws_a", enterpriseId: id })) as any).data.code;
    await redeemLinkCode(db, { userId: "u_b", organizationId: "ws_b", workspaceRole: "owner", code });
    const o = await enterpriseOverview(db, readers, { userId: "u_owner", enterpriseId: id });
    expect(o).toMatchObject({ ok: true, data: { role: "owner", workspaces: [{ organizationId: "ws_a", members: 3, failedDeployments30d: 2, scimDeprovisioned: 1 }, { organizationId: "ws_b" }] } });
    expect(await enterpriseOverview(db, readers, { userId: "u_b", enterpriseId: id })).toMatchObject({ ok: false, error: "enterprise_admin_required" });
    expect(await myEnterprises(db, { userId: "u_b", organizationId: "ws_b" })).toEqual([{ id, name: "Acme", role: null, currentWorkspaceLinked: true }]);
  });

  it("the owner adds admins only from linked workspaces; either side can unlink", async () => {
    const { db, links } = memory();
    const id = ((await createEnterprise(db, { userId: "u_owner", organizationId: "ws_a", workspaceRole: "owner", name: "Acme" })) as any).data.id;
    expect(await addAdmin(db, { userId: "u_owner", organizationId: "ws_a", enterpriseId: id, email: "b@b.com" })).toMatchObject({ ok: false, error: "not_a_member_of_a_linked_workspace" });
    const code = ((await issueLinkCode(db, { userId: "u_owner", organizationId: "ws_a", enterpriseId: id })) as any).data.code;
    await redeemLinkCode(db, { userId: "u_b", organizationId: "ws_b", workspaceRole: "owner", code });
    expect(await addAdmin(db, { userId: "u_owner", organizationId: "ws_a", enterpriseId: id, email: "B@b.com" })).toMatchObject({ ok: true, data: { userId: "u_b" } });
    expect(await addAdmin(db, { userId: "u_b", organizationId: "ws_b", enterpriseId: id, email: "x@x.com" })).toMatchObject({ ok: false, error: "enterprise_owner_required" });
    expect(await unlinkWorkspace(db, { userId: "u_stranger", organizationId: "ws_x", workspaceRole: "owner", targetOrganizationId: "ws_b" })).toMatchObject({ ok: false, error: "not_allowed" });
    expect(await unlinkWorkspace(db, { userId: "u_b", organizationId: "ws_b", workspaceRole: "owner", targetOrganizationId: "ws_b" })).toMatchObject({ ok: true });
    expect(links.map((l) => l.organizationId)).toEqual(["ws_a"]);
  });
});
