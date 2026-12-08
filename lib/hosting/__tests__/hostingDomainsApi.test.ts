// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { countDomains, domainsSentence, httpsErrorLine } from "@/lib/hosting/hostingApi";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ app: vi.fn(), targets: vi.fn(), envs: vi.fn(), servers: vi.fn(), auth: vi.fn(), dns: new Map<string, string[] | null>() }));
vi.mock("@/lib/db", () => ({
  prisma: {
    hostingApp: { findFirst: (a: unknown) => db.app(a) },
    hostingTarget: { findMany: (a: unknown) => db.targets(a) },
    environment: { findMany: (a: unknown) => db.envs(a) },
    hostingServer: { findMany: (a: unknown) => db.servers(a) },
  },
}));
vi.mock("node:dns/promises", () => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("@/lib/hosting/hostingApps", () => ({
  // The test's DNS: "<domain>/4" and "<domain>/6" answers; a missing entry means no record, null a lookup that didn't finish.
  lookupStrict: async (domain: string, resolve: unknown) => {
    const key = `${domain}/${resolve === (globalThis as { __r4?: unknown }).__r4 ? 4 : 6}`;
    return db.dns.has(key) ? db.dns.get(key)! : [];
  },
  routeStatusOf: (raw: unknown) => (Array.isArray(raw) ? raw : []),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: db.auth }));

const { hostingAppDomains } = await import("@/lib/hosting/hostingApiStore");
const dnsMod = await import("node:dns/promises");
(globalThis as { __r4?: unknown }).__r4 = dnsMod.resolve4;
const { GET } = await import("@/app/api/v1/hosting/apps/[app]/domains/route");

beforeEach(() => {
  db.dns.clear();
  db.app.mockResolvedValue({ id: "app1", name: "Web", slug: "web" });
  db.targets.mockResolvedValue([
    { id: "t-dev", environmentId: "env-dev", slot: "web-dev", serverId: "s1", domains: [] },
    { id: "t-prod", environmentId: "env-prod", slot: "web-prod", serverId: "s1", domains: ["acme.test", "app.acme.test"] },
  ]);
  db.envs.mockResolvedValue([{ id: "env-dev", name: "Development", slug: "development", tier: "dev" }, { id: "env-prod", name: "Production", slug: "production", tier: "prod" }]);
  db.servers.mockResolvedValue([{ id: "s1", facts: { publicIp: "203.0.113.7" }, routeStatus: [{ domain: "acme.test", ok: true, validTo: "2027-03-01T00:00:00Z" }] }]);
  db.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "k1", scopes: ["hosting:read"] });
});

describe("domain wording", () => {
  it("counts and says where the custom domains stand", () => {
    const c = countDomains(["ready", "add_record", "waiting_https"]);
    expect(c).toEqual({ total: 3, ready: 1, needsYou: 1 });
    expect(domainsSentence(c)).toBe("1 of 3 custom domains ready. 1 needs a DNS change at your provider.");
    expect(domainsSentence(countDomains(["ready", "ready"]))).toBe("All 2 custom domains are ready.");
    expect(domainsSentence(countDomains(["ready"]))).toBe("The custom domain is ready.");
    expect(domainsSentence(countDomains([]))).toContain("No custom domains yet");
  });
  it("keeps a server's HTTPS error to one short line", () => {
    expect(httpsErrorLine("  acme: \n  rate limited ")).toBe("acme: rate limited");
    expect(httpsErrorLine("x".repeat(300))!.length).toBe(200);
    expect(httpsErrorLine(null)).toBeNull();
  });
});

describe("hostingAppDomains", () => {
  it("gives each custom domain its step and exact records, production first", async () => {
    db.dns.set("acme.test/4", ["203.0.113.7"]);
    db.dns.set("app.acme.test/4", ["198.51.100.9"]);
    const r = await hostingAppDomains("o", "web");
    if (!r.ok) throw new Error("expected ok");
    expect(r.environments.map((e) => e.slug)).toEqual(["production", "development"]);
    const [bare, sub] = r.environments[0].domains;
    expect(bare).toMatchObject({ domain: "acme.test", step: "ready", https: { ok: true, validTo: "2027-03-01T00:00:00Z", error: null }, partner: "www.acme.test" });
    expect(sub).toMatchObject({ step: "fix_record", zone: "acme.test", records: [{ type: "A", name: "app", value: "203.0.113.7", action: "change", now: ["198.51.100.9"] }] });
    expect(r.environments[0].defaultAddress).toMatch(/^https:\/\/.*sslip\.io$/);
    expect(r.count).toEqual({ total: 2, ready: 1, needsYou: 1 });
    expect(r.environments[0]).not.toHaveProperty("tier");
  });
  it("says couldn't check, never no record, when a lookup doesn't finish", async () => {
    db.dns.set("acme.test/4", null);
    const r = await hostingAppDomains("o", "web");
    if (!r.ok) throw new Error("expected ok");
    expect(r.environments[0].domains[0].step).toBe("dns_unknown");
  });
  it("finds nothing outside the workspace", async () => {
    db.app.mockResolvedValue(null);
    expect(await hostingAppDomains("o", "other")).toEqual({ ok: false, error: "app_not_found" });
  });
});

describe("GET /api/v1/hosting/apps/{app}/domains", () => {
  const get = (app: string) => GET(new NextRequest(`https://visionxixlabs.com/api/v1/hosting/apps/${app}/domains`, { headers: { authorization: "Bearer k" } }), { params: Promise.resolve({ app }) });
  it("needs hosting:read and answers read-only", async () => {
    const res = await get("web");
    expect(res.status).toBe(200);
    expect(db.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "hosting:read" }));
    expect((await res.json()).data.count.total).toBe(2);
  });
  it("404s an unknown app and 503s when hosting can't be read", async () => {
    db.app.mockResolvedValueOnce(null);
    expect((await get("nope")).status).toBe(404);
    db.targets.mockRejectedValueOnce(new Error("db down"));
    expect((await get("web")).status).toBe(503);
  });
});
