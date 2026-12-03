import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), build: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/audit/workspaceAuditExport", async (orig) => ({ ...(await orig<typeof import("@/lib/audit/workspaceAuditExport")>()), buildWorkspaceAuditExport: m.build }));
const req = (q: string) => new NextRequest(`https://app.test/api/desktop/audit/export${q}`);

describe("GET /api/desktop/audit/export", () => {
  beforeEach(() => { vi.clearAllMocks(); m.resolve.mockResolvedValue({ userId: "u", organizationId: "org-1", role: "admin", capabilities: [] }); });
  it("is for audit readers only and validates the query", async () => {
    const { GET } = await import("../route");
    m.resolve.mockResolvedValueOnce(undefined);
    expect((await GET(req("?days=30&format=csv"))).status).toBe(403);
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false }));
    for (const role of ["operator", "finance_viewer"]) {
      m.resolve.mockResolvedValueOnce({ userId: "u", organizationId: "org-1", role, capabilities: [] });
      expect((await GET(req("?days=30&format=csv"))).status).toBe(403);
    }
    expect((await GET(req("?days=5&format=csv"))).status).toBe(400);
    expect((await GET(req("?days=30&format=xml"))).status).toBe(400);
    expect(m.build).not.toHaveBeenCalled();
  });
  it("lets the Auditor and Approver templates export", async () => {
    const { GET } = await import("../route");
    m.build.mockResolvedValue({ ok: true, body: "", contentType: "text/csv", filename: "f.csv", truncated: false });
    for (const role of ["read_only", "security_reviewer"]) {
      m.resolve.mockResolvedValueOnce({ userId: "u", organizationId: "org-1", role, capabilities: [] });
      expect((await GET(req("?days=30&format=csv"))).status).toBe(200);
    }
  });
  it("returns the same export the cockpit builds, as JSON the app can save", async () => {
    const { GET } = await import("../route");
    m.build.mockResolvedValue({ ok: true, body: "{}\n", contentType: "application/x-ndjson; charset=utf-8", filename: "v19-audit-7d-2026-12-03.ndjson", truncated: false });
    const res = await GET(req("?days=7&format=ndjson"));
    expect(m.build).toHaveBeenCalledWith("org-1", "u", 7, "ndjson", "desktop");
    expect(await res.json()).toEqual({ ok: true, data: { filename: "v19-audit-7d-2026-12-03.ndjson", contentType: "application/x-ndjson; charset=utf-8", truncated: false, body: "{}\n" } });
  });
});
