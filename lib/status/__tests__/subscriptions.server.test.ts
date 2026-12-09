import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
type Row = { id: string; email: string; source: string; fullPayload: Record<string, unknown>; createdAt: number };
const rows: Row[] = [];
let incidentComponents: string[] = [];
let n = 0;
vi.mock("@/lib/db", () => ({
  prisma: {
    lead: {
      findFirst: vi.fn(async ({ where }: { where: { email: string; source: string } }) => rows.find((r) => r.email === where.email && r.source === where.source) ?? null),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => rows.find((r) => r.id === where.id) ?? null),
      findMany: vi.fn(async ({ where }: { where: { source: string } }) => rows.filter((r) => r.source === where.source)),
      create: vi.fn(async ({ data }: { data: Omit<Row, "id" | "createdAt"> }) => { rows.push({ ...data, id: `lead_${++n}`, createdAt: n }); }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { fullPayload: Record<string, unknown> } }) => { const r = rows.find((x) => x.id === where.id)!; r.fullPayload = data.fullPayload; }),
    },
    statusIncident: {
      findUnique: vi.fn(async () => ({ id: "inc_1", title: "Slow approvals", impact: "minor", status: "investigating", components: incidentComponents, startedAt: new Date("2026-12-05T09:00:00Z"), updates: [{ status: "investigating", body: "Looking into it.", createdAt: new Date("2026-12-05T09:05:00Z") }] })),
    },
  },
}));
const audits: Array<Record<string, unknown>> = [];
vi.mock("@/lib/security/auditLog", () => ({ logAudit: vi.fn(async (e: Record<string, unknown>) => { audits.push(e); }) }));
const sent: Array<{ to: string; subject: string; text: string; headers?: Record<string, string> }> = [];
let sendOk = true;
vi.mock("@/lib/supportAgent/tools.server", () => ({
  sendSupportEmail: vi.fn(async (m: { to: string; subject: string; text: string }) => { sent.push(m); return sendOk; }),
}));

const hooks: Array<{ kind: string; data: Record<string, unknown> }> = [];
vi.mock("../statusWebhooks.server", () => ({ queueStatusWebhooks: vi.fn(async (kind: string, data: Record<string, unknown>) => { hooks.push({ kind, data }); return { workspaces: 1, queued: 1, failed: 0 }; }) }));

process.env.SUPPORT_TOKEN_SECRET = "status-server-secret-0123456789";
const s = await import("../subscriptions.server");

const tokenFrom = (text: string, key: string) => decodeURIComponent(new RegExp(`${key}=([^\\s]+)`).exec(text)![1]);

beforeEach(() => { hooks.length = 0; incidentComponents = []; rows.length = 0; audits.length = 0; sent.length = 0; sendOk = true; delete process.env.STATUS_EMAILS; });

describe("status subscriptions (server)", () => {
  it("subscribe → confirm → notify → unsubscribe, with no email before confirm", async () => {
    expect(await s.requestSubscription("Dana@Acme.Test")).toBe("check_email");
    expect(sent).toHaveLength(1);
    expect(await s.notifyStatusSubscribers("inc_1", "opened")).toEqual({ sent: 0, failed: 0, skipped: 0 });

    expect(await s.confirmSubscription(tokenFrom(sent[0].text, "confirm"))).toBe("done");
    expect(audits.map((a) => a.action)).toContain("status_subscription_confirmed");

    expect(await s.notifyStatusSubscribers("inc_1", "opened")).toEqual({ sent: 1, failed: 0, skipped: 0 });
    const mail = sent[1];
    expect(mail.to).toBe("dana@acme.test");
    expect(mail.subject).toBe("[V19 status] New incident: Slow approvals");
    expect(mail.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(audits.find((a) => a.action === "status_subscribers_notified")?.metadata).toMatchObject({ incidentId: "inc_1", sent: 1 });

    expect(mail.text).toContain("/status/subscription?manage=");
    expect(await s.unsubscribe(tokenFrom(mail.text, "manage"))).toBe("done");
    expect(await s.notifyStatusSubscribers("inc_1", "updated")).toEqual({ sent: 0, failed: 0, skipped: 0 });
  });

  it("gives the same answer for a subscribed address and never re-sends inside the window", async () => {
    await s.requestSubscription("dana@acme.test");
    expect(await s.requestSubscription("dana@acme.test")).toBe("check_email");
    expect(sent).toHaveLength(1);
    await s.confirmSubscription(tokenFrom(sent[0].text, "confirm"));
    expect(await s.requestSubscription("dana@acme.test")).toBe("check_email");
    expect(sent).toHaveLength(1);
  });

  it("refuses bad input and forged tokens", async () => {
    expect(await s.requestSubscription("nope")).toBe("invalid_email");
    expect(await s.confirmSubscription("forged.token")).toBe("invalid");
    expect(await s.unsubscribe(undefined)).toBe("invalid");
  });

  it("does not record a confirm-email as sent when sending fails", async () => {
    sendOk = false;
    expect(await s.requestSubscription("dana@acme.test")).toBe("unavailable");
    expect(rows).toHaveLength(0);
  });

  it("still answers check_email when the email went out but saving the resend window failed", async () => {
    const { prisma } = await import("@/lib/db");
    vi.mocked(prisma.lead.create).mockRejectedValueOnce(new Error("db down"));
    expect(await s.requestSubscription("dana@acme.test")).toBe("check_email");
    expect(sent).toHaveLength(1);
    expect(await s.confirmSubscription(tokenFrom(sent[0].text, "confirm"))).toBe("done");
  });

  it("counts failed sends, honours STATUS_EMAILS=off and the time budget", async () => {
    await s.requestSubscription("dana@acme.test");
    await s.confirmSubscription(tokenFrom(sent[0].text, "confirm"));
    sendOk = false;
    expect(await s.notifyStatusSubscribers("inc_1", "updated")).toEqual({ sent: 0, failed: 1, skipped: 0 });
    expect(await s.notifyStatusSubscribers("inc_1", "updated", new Date(), -1)).toEqual({ sent: 0, failed: 0, skipped: 1 });
    process.env.STATUS_EMAILS = "off";
    expect(await s.notifyStatusSubscribers("inc_1", "updated")).toEqual({ sent: 0, failed: 0, skipped: 0 });
  });

  it("lets a subscriber choose components, and only sends matching incidents", async () => {
    await s.requestSubscription("dana@acme.test");
    await s.confirmSubscription(tokenFrom(sent[0].text, "confirm"));
    await s.notifyStatusSubscribers("inc_1", "opened");
    const manage = tokenFrom(sent[1].text, "manage");

    expect(await s.readPreferences(manage)).toEqual({ ok: true, subscribed: true, components: null });
    expect(await s.savePreferences(manage, ["billing_plane", "made_up"])).toBe("done");
    expect(await s.readPreferences(manage)).toEqual({ ok: true, subscribed: true, components: ["billing_plane"] });
    expect(audits.find((a) => a.action === "status_subscription_preferences")?.metadata).toMatchObject({ components: ["billing_plane"] });

    incidentComponents = ["ai_provider"];
    expect(await s.notifyStatusSubscribers("inc_1", "updated")).toEqual({ sent: 0, failed: 0, skipped: 0 });
    incidentComponents = ["billing_plane"];
    expect(await s.notifyStatusSubscribers("inc_1", "updated")).toEqual({ sent: 1, failed: 0, skipped: 0 });
    incidentComponents = [];
    expect(await s.notifyStatusSubscribers("inc_1", "updated")).toEqual({ sent: 1, failed: 0, skipped: 0 });
  });

  it("refuses preferences for forged links and for addresses that left", async () => {
    expect(await s.readPreferences("forged.token")).toEqual({ ok: false, error: "invalid" });
    await s.requestSubscription("dana@acme.test");
    await s.confirmSubscription(tokenFrom(sent[0].text, "confirm"));
    await s.notifyStatusSubscribers("inc_1", "opened");
    const manage = tokenFrom(sent[1].text, "manage");
    await s.unsubscribe(manage);
    expect(await s.savePreferences(manage, ["billing_plane"])).toBe("invalid");
    expect(await s.readPreferences(manage)).toEqual({ ok: true, subscribed: false, components: null });
  });

  it("queues the status webhook for every incident notice, even with emails paused", async () => {
    process.env.STATUS_EMAILS = "off";
    incidentComponents = ["billing_plane"];
    expect(await s.notifyStatusSubscribers("inc_1", "resolved")).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(hooks).toHaveLength(1);
    expect(hooks[0]).toMatchObject({ kind: "status.incident_updated", data: { incidentId: "inc_1", notice: "resolved", components: ["billing_plane"] } });
    process.env.STATUS_WEBHOOKS = "off";
    await s.notifyStatusSubscribers("inc_1", "resolved");
    expect(hooks).toHaveLength(1);
    delete process.env.STATUS_WEBHOOKS;
  });
});
