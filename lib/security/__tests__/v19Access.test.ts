import { beforeEach, describe, expect, it, vi } from "vitest";

const record = vi.fn();
const findFirst = vi.fn();
vi.mock("@/lib/audit/secureAudit", () => ({ record: (...a: unknown[]) => record(...a) }));
vi.mock("@/lib/db", () => ({ prisma: { secureAuditRecord: { findFirst: (...a: unknown[]) => findFirst(...a) } } }));

import { recordV19Access, v19AccessLabel, v19AccessRows, v19AccessWho } from "../v19Access";

beforeEach(() => { record.mockReset(); findFirst.mockReset(); });

describe("V19 access transparency", () => {
  it("writes a page view into the customer's own log once per person per day", async () => {
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "x" });
    const now = new Date("2026-12-08T10:00:00Z");
    await recordV19Access({ organizationId: "org_1", by: "Samir@visionxixlabs.com", surface: "workspace_profile", now });
    await recordV19Access({ organizationId: "org_1", by: "samir@visionxixlabs.com", surface: "workspace_profile", now });
    expect(record).toHaveBeenCalledTimes(1);
    const arg = record.mock.calls[0][0];
    expect(arg).toMatchObject({ organizationId: "org_1", actorKind: "external", action: "v19_access.workspace_viewed", detail: { surface: "workspace_profile" } });
    expect(arg.correlationId).toBe("v19_access_workspace_profile_2026-12-08_samir@visionxixlabs.com");
  });

  it("always records changes, without the once-a-day check", async () => {
    await recordV19Access({ organizationId: "org_1", by: "a@visionxixlabs.com", surface: "api_key_minted", entityRef: "api_key:k1" });
    await recordV19Access({ organizationId: "org_1", by: "a@visionxixlabs.com", surface: "webhook_endpoint_revoked" });
    expect(findFirst).not.toHaveBeenCalled();
    expect(record.mock.calls.map((c) => c[0].action)).toEqual(["v19_access.api_key_minted", "v19_access.webhook_endpoint_changed"]);
  });

  it("never throws into the back-office action", async () => {
    findFirst.mockRejectedValue(new Error("db down"));
    await expect(recordV19Access({ organizationId: "o", by: "a@visionxixlabs.com", surface: "workspace_profile" })).resolves.toBeUndefined();
    record.mockRejectedValue(new Error("db down"));
    await expect(recordV19Access({ organizationId: "o", by: "a@visionxixlabs.com", surface: "api_key_minted" })).resolves.toBeUndefined();
  });

  it("names only V19 addresses and labels in plain words", () => {
    expect(v19AccessWho("Ops@VisionXIXLabs.com")).toBe("ops@visionxixlabs.com");
    expect(v19AccessWho("someone@gmail.com")).toBe("V19 staff");
    expect(v19AccessWho(undefined)).toBe("V19 staff");
    expect(v19AccessLabel("webhook_endpoint_created")).toBe("Added a webhook endpoint");
    expect(v19AccessLabel("other")).toMatch(/back office/);
    const at = new Date("2026-12-08T00:00:00Z");
    expect(v19AccessRows([{ createdAt: at, detail: null, entityRef: null }])).toEqual([{ at, who: "V19 staff", what: expect.any(String), ref: null }]);
  });
});
