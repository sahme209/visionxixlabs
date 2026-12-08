// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), read: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/promotionDiff/promotionDiffRead", () => ({ readPromotionDiff: m.read }));

import { GET } from "../route";

const get = (q: string) => GET(new NextRequest(`http://x/api/desktop/promotion-diff${q}`));

beforeEach(() => {
  vi.clearAllMocks();
  m.session.mockResolvedValue({ id: "s1", userId: "u1", organizationId: "o", role: "viewer", credentialKind: "desktop_session" });
});

describe("GET /api/desktop/promotion-diff", () => {
  it("needs a desktop session", async () => {
    m.session.mockResolvedValue(null);
    expect((await get("?from=a&to=b&repository=acme/web")).status).toBe(401);
  });

  it("refuses malformed input without reading", async () => {
    expect((await get("?from=../a&to=b&repository=acme/web")).status).toBe(400);
    expect((await get("?from=a&to=b")).status).toBe(400);
    expect(m.read).not.toHaveBeenCalled();
  });

  it("reads in the session's own workspace", async () => {
    m.read.mockResolvedValue({ ok: true, diff: { verdict: "ready" } });
    const res = await get("?from=stg&to=prd&repository=acme/web");
    expect(res.status).toBe(200);
    expect((await res.json()).data.diff.verdict).toBe("ready");
    expect(m.read).toHaveBeenCalledWith("o", { fromEnvironmentId: "stg", toEnvironmentId: "prd", repository: "acme/web" });
  });

  it("maps a missing environment to 404 and a read failure to 503", async () => {
    m.read.mockResolvedValue({ ok: false, error: "environment_not_found" });
    expect((await get("?from=stg&to=prd&repository=acme/web")).status).toBe(404);
    m.read.mockRejectedValue(new Error("db"));
    expect((await get("?from=stg&to=prd&repository=acme/web")).status).toBe(503);
  });
});
