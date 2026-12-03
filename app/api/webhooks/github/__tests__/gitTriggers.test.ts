import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ dispatch: vi.fn(), fire: vi.fn(), after: vi.fn() }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: m.after }));
vi.mock("@/lib/db", () => ({ prisma: { gitHubInstallation: { updateMany: vi.fn() } } }));
vi.mock("@/lib/releaseops/githubWebhookResponder", async (original) => ({
  ...(await original<typeof import("@/lib/releaseops/githubWebhookResponder")>()),
  dispatchGitHubWebhook: m.dispatch,
}));
vi.mock("@/lib/releaseops/gitDeployTriggersServer", () => ({ fireGitDeployTriggersForDelivery: m.fire }));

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
const accepted = (idempotent = false, outcome = "accepted") => ({ status: 200, body: { ok: true, data: { deliveryId: "d-1", idempotent, outcome, summary: "s" } } });
const push = { ref: "refs/heads/main", after: "a".repeat(40), repository: { full_name: "acme/api" }, installation: { id: 7 } };

beforeEach(() => {
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", SECRET);
  m.after.mockImplementation((cb: () => unknown) => { void cb(); });
  m.fire.mockResolvedValue([]);
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("GitHub webhook fires Git triggers", () => {
  it("fires after a first accepted push delivery", async () => {
    m.dispatch.mockResolvedValue(accepted());
    const { POST } = await import("../route");
    const res = await POST(delivery("push", push));
    expect(res.status).toBe(200);
    expect(m.after).toHaveBeenCalledTimes(1);
    expect(m.fire).toHaveBeenCalledWith("push", push);
  });

  it("fires for a completed workflow run", async () => {
    m.dispatch.mockResolvedValue(accepted());
    const { POST } = await import("../route");
    await POST(delivery("workflow_run", { action: "completed" }));
    expect(m.fire).toHaveBeenCalledWith("workflow_run", { action: "completed" });
  });

  it("does not fire on a redelivery, an ignored delivery or another event", async () => {
    const { POST } = await import("../route");
    m.dispatch.mockResolvedValue(accepted(true));
    await POST(delivery("push", push));
    m.dispatch.mockResolvedValue(accepted(false, "ignored"));
    await POST(delivery("push", push));
    m.dispatch.mockResolvedValue(accepted());
    await POST(delivery("pull_request", { action: "opened" }));
    expect(m.fire).not.toHaveBeenCalled();
  });

  it("still answers GitHub when scheduling fails", async () => {
    m.dispatch.mockResolvedValue(accepted());
    m.after.mockImplementation(() => { throw new Error("outside request scope"); });
    const { POST } = await import("../route");
    const res = await POST(delivery("push", push));
    expect(res.status).toBe(200);
  });
});
