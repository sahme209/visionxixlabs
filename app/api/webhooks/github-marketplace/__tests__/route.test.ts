import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "../route";

const SECRET = "marketplace-test-secret";
function delivery(event: string, payload: object, secret: string | null = SECRET) {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { "x-github-event": event, "content-type": "application/json" };
  if (secret) headers["x-hub-signature-256"] = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  return new NextRequest("https://visionxixlabs.com/api/webhooks/github-marketplace", { method: "POST", headers, body });
}
const purchase = { action: "purchased", marketplace_purchase: { plan: { name: "Free", monthly_price_in_cents: 0 } } };

afterEach(() => vi.unstubAllEnvs());

describe("GitHub Marketplace webhook", () => {
  it("acknowledges a signed purchase", async () => {
    vi.stubEnv("GITHUB_MARKETPLACE_WEBHOOK_SECRET", SECRET);
    const res = await POST(delivery("marketplace_purchase", purchase));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, outcome: "acknowledged" });
  });

  it("refuses a bad signature when a secret is configured", async () => {
    vi.stubEnv("GITHUB_MARKETPLACE_WEBHOOK_SECRET", SECRET);
    const res = await POST(delivery("marketplace_purchase", purchase, "wrong-secret"));
    expect(res.status).toBe(401);
  });

  it("acknowledges without writing anything when no secret is configured", async () => {
    vi.stubEnv("GITHUB_MARKETPLACE_WEBHOOK_SECRET", "");
    const res = await POST(delivery("ping", { zen: "hi" }, null));
    expect(res.status).toBe(200);
  });

  it("ignores other events", async () => {
    vi.stubEnv("GITHUB_MARKETPLACE_WEBHOOK_SECRET", SECRET);
    const res = await POST(delivery("push", {}));
    expect(await res.json()).toEqual({ ok: true, outcome: "ignored" });
  });
});
