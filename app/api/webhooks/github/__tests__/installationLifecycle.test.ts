import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ updateMany: vi.fn(), dispatch: vi.fn(), purge: vi.fn() }));
vi.mock("@/lib/connectors/github/githubAppAuth", () => ({ purgeInstallationTokenCache: m.purge }));
vi.mock("@/lib/db", () => ({ prisma: { gitHubInstallation: { updateMany: m.updateMany } } }));
vi.mock("@/lib/releaseops/githubWebhookResponder", async (original) => ({
  ...(await original<typeof import("@/lib/releaseops/githubWebhookResponder")>()),
  dispatchGitHubWebhook: m.dispatch,
}));

const SECRET = "test-webhook-secret";
function delivery(event: string, payload: object) {
  const body = JSON.stringify(payload);
  const signature = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
  return new NextRequest("https://visionxixlabs.com/api/webhooks/github", {
    method: "POST",
    headers: { "x-github-event": event, "x-github-delivery": "d-1", "x-hub-signature-256": signature, "content-type": "application/json" },
    body,
  });
}

beforeEach(() => {
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", SECRET);
  m.updateMany.mockResolvedValue({ count: 1 });
  m.dispatch.mockResolvedValue({ status: 200, body: { ok: true } });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("GitHub App installation lifecycle", () => {
  it("revokes the workspace connection when the App is uninstalled", async () => {
    const { POST } = await import("../route");
    const res = await POST(delivery("installation", { action: "deleted", installation: { id: 187527918 } }));
    expect(res.status).toBe(200);
    expect(m.updateMany).toHaveBeenCalledWith({
      where: { githubInstallationId: "187527918", revokedAt: null },
      data: { status: "revoked", revokedAt: expect.any(Date) },
    });
  });

  it("tracks suspend and unsuspend", async () => {
    const { POST } = await import("../route");
    await POST(delivery("installation", { action: "suspend", installation: { id: 7 } }));
    await POST(delivery("installation", { action: "unsuspend", installation: { id: 7 } }));
    expect(m.updateMany.mock.calls.map(([arg]) => arg.data.status)).toEqual(["suspended", "active"]);
  });

  it("drops cached tokens when the owner accepts new permissions, so the next status write uses them", async () => {
    const { POST } = await import("../route");
    await POST(delivery("installation", { action: "new_permissions_accepted", installation: { id: 168503711 } }));
    expect(m.purge).toHaveBeenCalledWith(168503711);
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("ignores other events, unknown actions and unsigned deliveries", async () => {
    const { POST } = await import("../route");
    await POST(delivery("installation", { action: "created", installation: { id: 7 } }));
    await POST(delivery("push", { action: "deleted", installation: { id: 7 } }));
    const forged = delivery("installation", { action: "deleted", installation: { id: 7 } });
    forged.headers.set("x-hub-signature-256", "sha256=" + "0".repeat(64));
    expect((await POST(forged)).status).toBe(401);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
});
