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
