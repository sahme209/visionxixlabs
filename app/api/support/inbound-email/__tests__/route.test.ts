import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const handleSupportMessage = vi.fn(async () => ({ leadId: "lead1", result: { status: "resolved" }, delivered: true }));
vi.mock("@/lib/supportAgent/conversation.server", () => ({ handleSupportMessage }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit: vi.fn(async () => {}) }));

const SECRET_BYTES = Buffer.from("test-secret-bytes-0123456789");
const SECRET = `whsec_${SECRET_BYTES.toString("base64")}`;

function signed(body: string, opts: { badSig?: boolean } = {}) {
  const id = "msg_1";
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", SECRET_BYTES).update(`${id}.${ts}.${body}`).digest("base64");
  return new Request("https://visionxixlabs.com/api/support/inbound-email", {
    method: "POST",
    headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${opts.badSig ? "AAAA" : sig}`, "content-type": "application/json" },
    body,
  });
}

describe("POST /api/support/inbound-email", () => {
  beforeEach(() => {
    vi.stubEnv("RESEND_INBOUND_WEBHOOK_SECRET", SECRET);
    vi.stubEnv("RESEND_API_KEY", "re_test");
    handleSupportMessage.mockClear();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("refuses when not configured", async () => {
    vi.stubEnv("RESEND_INBOUND_WEBHOOK_SECRET", "");
    const { POST } = await import("../route");
    const res = await POST(signed("{}") as never);
    expect(res.status).toBe(503);
  });

  it("rejects a bad signature", async () => {
    const { POST } = await import("../route");
    const res = await POST(signed(JSON.stringify({ type: "email.received", data: { email_id: "e1" } }), { badSig: true }) as never);
    expect(res.status).toBe(401);
    expect(handleSupportMessage).not.toHaveBeenCalled();
  });

  it("hands the newest part of a real customer email to V19 Support", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      from: "Dana <dana@acme.test>", subject: "Download", message_id: "<m1@acme.test>",
      text: "Where do I download the Mac app?\n\nOn Mon, V19 Support wrote:\n> old reply", headers: {},
    }), { status: 200 })));
    const { POST } = await import("../route");
    const res = await POST(signed(JSON.stringify({ type: "email.received", data: { email_id: "e1" } })) as never);
    expect(res.status).toBe(200);
    expect(handleSupportMessage).toHaveBeenCalledWith(expect.objectContaining({ channel: "email", fromEmail: "dana@acme.test", messageId: "<m1@acme.test>" }));
    const call = handleSupportMessage.mock.calls[0] as unknown as [{ text: string }];
    expect(call[0].text).not.toContain("old reply");
  });

  it("skips automated senders", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ from: "noreply@vendor.test", subject: "Receipt", text: "hi", headers: { "auto-submitted": "auto-generated" } }), { status: 200 })));
    const { POST } = await import("../route");
    const res = await POST(signed(JSON.stringify({ type: "email.received", data: { email_id: "e2" } })) as never);
    expect((await res.json()).skipped).toBe(true);
    expect(handleSupportMessage).not.toHaveBeenCalled();
  });
});
