import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ tenantIdentityProvider: { findMany: vi.fn() } }));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { readCompanySignInHealthFacts, samlCertEnds } from "../companySignInHealthFacts";
import { cleanup, idp, metadataXml } from "../saml/__tests__/samlFixture";

afterAll(cleanup);
beforeEach(() => { db.tenantIdentityProvider.findMany.mockReset(); });

describe("samlCertEnds", () => {
  it("reads when the metadata's signing certificate ends", () => {
    const ends = samlCertEnds(metadataXml(idp.certBody));
    expect(ends).toHaveLength(1);
    const left = ends![0].getTime() - Date.now();
    expect(left).toBeGreaterThan(86_400_000);
    expect(left).toBeLessThan(3 * 86_400_000);
  });
  it("returns null for metadata that can't be parsed and [] for a certificate it can't read", () => {
    expect(samlCertEnds("<nope/>")).toBeNull();
    expect(samlCertEnds(null)).toBeNull();
    expect(samlCertEnds(metadataXml("A".repeat(200)))).toEqual([]);
  });
});

describe("readCompanySignInHealthFacts", () => {
  it("reads the workspace's live connections and returns no metadata", async () => {
    const createdAt = new Date("2026-12-01T00:00:00Z");
    db.tenantIdentityProvider.findMany.mockResolvedValue([
      { protocol: "saml", status: "active", createdAt, managedDomains: ["acme.com"], verifiedDomains: ["acme.com"], enforceSso: true, metadataDocument: metadataXml(idp.certBody) },
      { protocol: "oidc", status: "pending", createdAt, managedDomains: [], verifiedDomains: [], enforceSso: false, metadataDocument: "{}" },
    ]);
    const f = await readCompanySignInHealthFacts("org1");
    expect(db.tenantIdentityProvider.findMany.mock.calls[0][0].where).toEqual({ organizationId: "org1", status: { not: "revoked" } });
    expect(f?.providers[0].certEnds).toHaveLength(1);
    expect(f?.providers[1].certEnds).toBeNull();
    expect(f?.providers[0]).not.toHaveProperty("metadataDocument");
  });
  it("returns null when the connections can't be read", async () => {
    db.tenantIdentityProvider.findMany.mockImplementation(async () => { throw new Error("down"); });
    expect(await readCompanySignInHealthFacts("org1")).toBeNull();
  });
});
