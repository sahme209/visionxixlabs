import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  audit: vi.fn(async (): Promise<boolean> => true),
  env: { id: "env1", name: "Production", tags: ["prod"] as string[] },
  update: vi.fn(async () => ({})),
  fetchImpl: null as unknown as typeof fetch,
}));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: vi.fn(async () => [{ id: "repo1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" }]) },
  environment: {
    findFirst: vi.fn(async () => m.env),
    findMany: vi.fn(async () => [m.env]),
    update: vi.fn(async (args: { data: { tags: string[] } }) => { m.env = { ...m.env, tags: args.data.tags }; return m.update(); }),
  },
  branchEnvironmentPolicy: { findMany: vi.fn(async () => [{ repositoryId: "repo1", branchPattern: "main", environment: { id: "env1", name: "Production", tags: m.env.tags } }]) },
} }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(async () => ({ baseUrl: "https://code.example.com", token: "tok" })) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { readTagProtection, setReleaseTagRule, syncTagProtection } from "../releaseTagRuleServer";

const R = "/api/v1/repos/acme/api";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function server(protections: Array<{ id: number; name_pattern: string; whitelist_usernames: string[]; whitelist_teams?: string[] }>) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: u.pathname, body });
    if (method === "GET" && u.pathname === "/api/v1/user") return json({ login: "v19bot" });
    if (method === "GET" && u.pathname === `${R}/tag_protections`) return json(protections);
    if (method === "POST" && u.pathname === `${R}/tag_protections`) return json({ id: 9, ...(body as object) }, 201);
    if (method === "DELETE" && u.pathname.startsWith(`${R}/tag_protections/`)) return new Response(null, { status: 204 });
    return new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

beforeEach(() => {
  m.audit.mockClear();
  m.env = { id: "env1", name: "Production", tags: ["prod"] };
});

describe("setReleaseTagRule", () => {
  it("refuses bad or too many patterns without saving", async () => {
    expect(await setReleaseTagRule({ organizationId: "org1", userId: "u1" }, "env1", ["/^v/"])).toEqual({ ok: false, error: "invalid_pattern" });
    expect(await setReleaseTagRule({ organizationId: "org1", userId: "u1" }, "env1", ["a*", "b*", "c*", "d*", "e*", "f*"])).toEqual({ ok: false, error: "too_many_patterns" });
    expect(m.env.tags).toEqual(["prod"]);
  });

  it("saves the patterns, audits before and after, and protects them on the server", async () => {
    const s = server([]);
    const original = globalThis.fetch;
    globalThis.fetch = s.fetchImpl;
    try {
      const result = await setReleaseTagRule({ organizationId: "org1", userId: "u1" }, "env1", ["v*", " v* "]);
      expect(result).toEqual({ ok: true, changed: true, sync: { added: 1, removed: 0, failed: [] } });
    } finally { globalThis.fetch = original; }
    expect(m.env.tags).toEqual(["prod", "merge:release-tags:v*"]);
    expect(s.calls.find((call) => call.method === "POST")?.body).toEqual({ name_pattern: "v*", whitelist_usernames: ["v19bot"] });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.release_tag_rule_changed", detailJson: { environment: "Production", before: [], after: ["v*"] } }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.tag_protection_added", actorUserId: "u1" }));
  });

  it("on removal deletes only V19's own rule for that pattern", async () => {
    m.env = { id: "env1", name: "Production", tags: ["merge:release-tags:v*", "merge:release-tags:rel-*"] };
    const s = server([
      { id: 1, name_pattern: "v*", whitelist_usernames: ["v19bot"] },
      { id: 2, name_pattern: "rel-*", whitelist_usernames: ["v19bot", "dana"] },
    ]);
    const original = globalThis.fetch;
    globalThis.fetch = s.fetchImpl;
    try {
      expect(await setReleaseTagRule({ organizationId: "org1", userId: "u1" }, "env1", [])).toMatchObject({ ok: true, changed: true, sync: { added: 0, removed: 1 } });
    } finally { globalThis.fetch = original; }
    expect(s.calls.filter((call) => call.method === "DELETE").map((call) => call.path)).toEqual([`${R}/tag_protections/1`]);
  });

  it("does nothing when unchanged", async () => {
    m.env = { id: "env1", name: "Production", tags: ["merge:release-tags:v*"] };
    expect(await setReleaseTagRule({ organizationId: "org1", userId: "u1" }, "env1", ["v*"])).toEqual({ ok: true, changed: false, sync: null });
    expect(m.audit).not.toHaveBeenCalled();
  });
});

describe("syncTagProtection and readTagProtection", () => {
  it("puts back a lost rule but never removes one on a plain sync", async () => {
    m.env = { id: "env1", name: "Production", tags: ["merge:release-tags:v*"] };
    const s = server([{ id: 4, name_pattern: "old-*", whitelist_usernames: ["v19bot"] }]);
    expect(await syncTagProtection("org1", { fetchImpl: s.fetchImpl })).toEqual({ added: 1, removed: 0, failed: [] });
    expect(s.calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("reports a server without tag protection as failed and reads states", async () => {
    m.env = { id: "env1", name: "Production", tags: ["merge:release-tags:v*"] };
    const none = vi.fn(async (url: URL | string) => new URL(String(url)).pathname === "/api/v1/user" ? json({ login: "v19bot" }) : new Response(null, { status: 404 })) as unknown as typeof fetch;
    expect(await syncTagProtection("org1", { fetchImpl: none })).toEqual({ added: 0, removed: 0, failed: ["acme/api"] });
    const s = server([{ id: 1, name_pattern: "v*", whitelist_usernames: ["v19bot", "dana"] }]);
    expect(await readTagProtection("org1", s.fetchImpl)).toEqual([{ repository: "acme/api", patterns: [{ pattern: "v*", state: { kind: "others_too", users: ["dana"], teams: [] } }] }]);
    expect(await readTagProtection("org1", none)).toEqual([{ repository: "acme/api", patterns: [{ pattern: "v*", state: null }] }]);
  });
});
