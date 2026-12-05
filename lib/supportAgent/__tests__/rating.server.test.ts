import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const leads = new Map<string, Record<string, unknown>>();
vi.mock("@/lib/db", () => ({
  prisma: {
    lead: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (leads.has(where.id) ? { ...leads.get(where.id) } : null)),
      findMany: vi.fn(async () => [...leads.values()]),
      findFirst: vi.fn(async () => null),
      create: vi.fn(),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { leads.set(where.id, { ...leads.get(where.id), ...data }); }),
    },
  },
}));
const audits: Array<Record<string, unknown>> = [];
vi.mock("@/lib/security/auditLog", () => ({ logAudit: vi.fn(async (e: Record<string, unknown>) => { audits.push(e); }) }));
const sent: Array<{ to: string; subject: string; text: string }> = [];
vi.mock("../tools.server", () => ({
  sendSupportEmail: vi.fn(async (m: { to: string; subject: string; text: string }) => { sent.push(m); return true; }),
  liveSupportDeps: () => { throw new Error("tests pass their own deps"); },
}));

process.env.SUPPORT_TOKEN_SECRET = "rating-test-secret-0123456789";
const { rateConversation, describeRatingToken, ratingUrl } = await import("../conversation.server");
const { runIncidentFollowUps } = await import("../incidentFollowUp.server");

const deps = () => ({
  now: () => new Date(),
  findAccount: vi.fn(async () => null),
  sendPasswordReset: vi.fn(), resendVerification: vi.fn(), refundCandidate: vi.fn(), issueRefundConfirmation: vi.fn(),
  statusProblems: vi.fn(async () => ({ overall: "operational", problems: [] })),
  docsAnswer: vi.fn(() => ({ answered: false, answer: "", sources: [] })),
  recordBug: vi.fn(async () => {}), sendDataExport: vi.fn(),
  notifyFounder: vi.fn(async () => {}),
}) as never as import("../agent").SupportDeps & { notifyFounder: ReturnType<typeof vi.fn> };

function seed(id: string, support: Record<string, unknown>) {
  leads.set(id, { id, email: "dana@acme.test", name: "Dana", source: "support_email", status: "support_resolved", fullPayload: { support: { channel: "email", status: "resolved", intent: "how_to", messages: [{ role: "customer", text: "How do I X?", at: "2026-12-05T09:00:00Z" }, { role: "v19_support", text: "Do Y.", at: "2026-12-05T09:00:05Z" }], ...support } } });
}
const tokenFor = (id: string, reply = 1) => decodeURIComponent(new URL(ratingUrl(id, reply)!).searchParams.get("t")!);
const support = (id: string) => (leads.get(id)!.fullPayload as { support: Record<string, unknown> }).support;

beforeEach(() => { leads.clear(); audits.length = 0; sent.length = 0; });

describe("rateConversation", () => {
  it("records solved without emailing", async () => {
    seed("l1", {});
    expect(await describeRatingToken(tokenFor("l1"))).toEqual({ ok: true, alreadyRated: null });
    expect(await rateConversation({ token: tokenFor("l1"), value: "solved" }, deps())).toEqual({ kind: "thanks" });
    expect(support("l1").ratings).toMatchObject([{ reply: 1, value: "solved" }]);
    expect(sent).toHaveLength(0);
    expect(audits.map((a) => a.action)).toEqual(["support_rated"]);
    expect(await describeRatingToken(tokenFor("l1"))).toEqual({ ok: true, alreadyRated: "solved" });
  });

  it("refuses bad tokens, unknown values, ratings of replies that don't exist, and missing notes", async () => {
    seed("l1", {});
    expect(await rateConversation({ token: "x.y", value: "solved" }, deps())).toEqual({ kind: "invalid" });
    expect(await rateConversation({ token: tokenFor("l1"), value: "meh" }, deps())).toEqual({ kind: "invalid" });
    expect(await rateConversation({ token: tokenFor("l1", 5), value: "solved" }, deps())).toEqual({ kind: "invalid" });
    expect(await rateConversation({ token: tokenFor("l1"), value: "not_solved", comment: "no" }, deps())).toEqual({ kind: "needs_comment" });
  });

  it("answers the note again, then passes a second 'not solved' to a person and tells the customer", async () => {
    seed("l1", {});
    const d = deps();
    const first = await rateConversation({ token: tokenFor("l1", 1), value: "not_solved", comment: "Where is the setting for the frobnicator?" }, d);
    expect(first.kind).toBe("reopened");
    expect(sent).toHaveLength(1); // the new answer
    expect(support("l1").ratings).toMatchObject([{ reply: 1, value: "not_solved" }]);
    const replies = (support("l1").messages as Array<{ role: string }>).filter((m) => m.role === "v19_support").length;
    expect(replies).toBe(2);

    const second = await rateConversation({ token: tokenFor("l1", 2), value: "not_solved", comment: "That still did not help at all" }, d);
    expect(second).toMatchObject({ kind: "escalated" });
    expect(d.notifyFounder).toHaveBeenCalledWith(expect.objectContaining({ reason: "customer_unsatisfied", leadId: "l1" }));
    expect(support("l1")).toMatchObject({ status: "escalated", escalation: "customer_unsatisfied" });
    expect(leads.get("l1")!.status).toBe("support_escalated");
    expect(sent.at(-1)!.text).toContain("person on our team");
    expect(sent.at(-1)!.text).toContain("AI assistant");
  });

  it("answered emails carry the rating link only when resolved", async () => {
    const { handleSupportMessage } = await import("../conversation.server");
    seed("l2", {});
    await handleSupportMessage({ channel: "email", fromEmail: "dana@acme.test", fromName: "Dana", subject: "Question", text: "How do I configure the frobnicator?", leadId: "l2" }, deps());
    expect(sent.at(-1)!.text).not.toContain("/support/rate"); // still waiting for detail: nothing to rate yet
    await handleSupportMessage({ channel: "email", fromEmail: "dana@acme.test", fromName: "Dana", subject: "", text: "thanks", leadId: "l2" }, deps());
    expect(sent.at(-1)!.text).not.toContain("/support/rate"); // a "you're welcome" has nothing to rate
    await handleSupportMessage({ channel: "email", fromEmail: "dana@acme.test", fromName: "Dana", subject: "Is V19 down?", text: "Is V19 down right now?", leadId: "l2" }, deps());
    expect(sent.at(-1)!.text).toContain("/support/rate?t=");
  });
});

describe("runIncidentFollowUps", () => {
  it("emails once when the problem clears, then forgets the watch", async () => {
    seed("l3", { intent: "incident_status", incidentWatch: { since: new Date().toISOString(), problems: ["Deployments is down"] } });
    expect(await runIncidentFollowUps(["Deployments is down"])).toEqual({ sent: 0, expired: 0, failed: 0 });
    expect(sent).toHaveLength(0);
    expect(await runIncidentFollowUps([])).toEqual({ sent: 1, expired: 0, failed: 0 });
    expect(sent[0].subject).toContain("fixed");
    expect(sent[0].text).toContain("Deployments is down");
    expect(support("l3").incidentWatch).toBeNull();
    expect(audits.at(-1)!.action).toBe("support_incident_followup");
    expect(await runIncidentFollowUps([])).toEqual({ sent: 0, expired: 0, failed: 0 });
  });
  it("never claims a fix when status can't be read, and drops week-old watches", async () => {
    seed("l4", { incidentWatch: { since: new Date(Date.now() - 8 * 86_400_000).toISOString(), problems: [] } });
    expect(await runIncidentFollowUps(null)).toEqual({ sent: 0, expired: 1, failed: 0 });
    expect(sent).toHaveLength(0);
  });
});
