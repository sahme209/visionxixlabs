import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createDesktopSessionResolverCore } from "../desktopSessionResolverCore";

const log = { info: vi.fn(), error: vi.fn() };
const resolver = (issuedHoursAgo: number, policyHours: number | null) => createDesktopSessionResolverCore({
  tokenCodec: { verifyDesktopToken: () => ({ sessionId: "s1" }) } as never,
  sessions: { resolveActiveSession: async () => ({ id: "s1", userId: "u1", organizationId: "o1", issuedAt: new Date(Date.now() - issuedHoursAgo * 3_600_000).toISOString() }), touchDesktopSession: async () => undefined } as never,
  readActiveWorkspaceRole: async () => "admin",
  selfHealPersonalWorkspaceMembership: null,
  readDesktopCommercialAccess: async () => ({ allowed: true }),
  readSessionPolicyHours: async () => policyHours,
}, null, log);
const req = { headers: new Headers({ authorization: "Bearer desktop-token" }) };

describe("customer round 18: the workspace session limit applies to the desktop app", () => {
  it("refuses a desktop session older than the limit and accepts a newer one", async () => {
    expect(await resolver(9, 8)(req, { requiredScope: "pipeline:read", route: "t" })).toBeUndefined();
    expect(await resolver(7, 8)(req, { requiredScope: "pipeline:read", route: "t" })).toMatchObject({ id: "s1", role: "admin" });
    expect(await resolver(500, null)(req, { requiredScope: "pipeline:read", route: "t" })).toMatchObject({ id: "s1" });
  });
});

describe("the workspace network allow list applies to the desktop app", () => {
  const withNetwork = (allowed: boolean, seen: unknown[]) => createDesktopSessionResolverCore({
    tokenCodec: { verifyDesktopToken: () => ({ sessionId: "s1" }) } as never,
    sessions: { resolveActiveSession: async () => ({ id: "s1", userId: "u1", organizationId: "o1", issuedAt: new Date().toISOString() }), touchDesktopSession: async () => undefined } as never,
    readActiveWorkspaceRole: async () => "admin",
    selfHealPersonalWorkspaceMembership: null,
    readDesktopCommercialAccess: async () => ({ allowed: true }),
    checkNetworkAccess: async (...args) => { seen.push(args); return allowed; },
  }, null, log);
  it("refuses a desktop request from outside the list and passes the caller's address", async () => {
    const seen: unknown[] = [];
    const r = { headers: new Headers({ authorization: "Bearer desktop-token", "x-real-ip": "198.51.100.7", "x-forwarded-for": "198.51.100.7" }) };
    expect(await withNetwork(false, seen)(r, { requiredScope: "pipeline:read", route: "t" })).toBeUndefined();
    expect(seen[0]).toEqual(["o1", "u1", "198.51.100.7"]);
    expect(await withNetwork(true, [])(r, { requiredScope: "pipeline:read", route: "t" })).toMatchObject({ id: "s1" });
  });
});
