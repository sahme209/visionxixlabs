// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ lead: vi.fn(), doc: vi.fn(), update: vi.fn(), polish: vi.fn(), send: vi.fn(), save: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { lead: { findUnique: m.lead, update: m.update }, founderBlueprint: { findUnique: m.doc } } }));
vi.mock("@/lib/supportAgent/polish.server", () => ({ polishWithV19Ai: m.polish }));
vi.mock("@/lib/supportAgent/tools.server", () => ({ sendSupportEmail: m.send }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit: m.audit }));
vi.mock("../founderDocs", () => ({ saveFounderDoc: m.save }));
import { draftHandOffReply, sendHandOffReply } from "../founderHandOff";

const at = new Date("2026-12-07T10:00:00Z");
const row = (status = "escalated") => ({ id: "lead_1", name: "Dana Lee", email: "dana@acme.test", source: "support_email", createdAt: at, updatedAt: at,
  fullPayload: { subject: "Refund", support: { status, intent: "refund_request", escalation: "refund_outside_policy", lastMessageId: "<m1@acme.test>", messages: [{ role: "customer", text: "I want a refund for my plan.", at: at.toISOString() }] } } });
const input = { leadId: "lead_1", body: "Thanks for writing. A person on our team is looking at your refund.", expectedVersion: 4, founderEmail: "f@x.test", edited: false };
beforeEach(() => { vi.clearAllMocks(); m.lead.mockResolvedValue(row()); m.doc.mockResolvedValue(null); m.update.mockResolvedValue({}); m.save.mockResolvedValue({ version: 5, document: {} }); m.send.mockResolvedValue(true); });

describe("hand-off replies (server)", () => {
  it("drafts with V19's own model and says when it is not reachable", async () => {
    m.polish.mockResolvedValueOnce("Thanks for writing. A person on our team is looking at your refund.");
    expect(await draftHandOffReply("lead_1")).toEqual({ kind: "drafted", body: "Thanks for writing. A person on our team is looking at your refund." });
    m.polish.mockResolvedValueOnce(null);
    expect(await draftHandOffReply("lead_1")).toEqual({ kind: "ai_unavailable" });
  });
  it("sends the reviewed reply in the thread, records it, marks it answered and audits it", async () => {
    expect(await sendHandOffReply(input)).toEqual({ kind: "sent", marked: true, version: 5 });
    const mail = m.send.mock.calls[0][0];
    expect(mail).toMatchObject({ to: "dana@acme.test", subject: "Re: Refund", inReplyTo: "<m1@acme.test>" });
    expect(mail.text).toMatch(/^Hi Dana,\n\nThanks for writing\./);
    expect(mail.text).toContain("reviewed it before it was sent");
    const saved = m.update.mock.calls[0][0].data.fullPayload.support;
    expect(saved.messages.at(-1)).toMatchObject({ role: "v19_support", text: mail.text });
    expect(m.save.mock.calls[0][1]).toBe(4);
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "support_handoff_reply_sent", actor: "admin" }));
  });
  it("sends nothing for a conversation no longer waiting, a rule-breaking reply, and changes nothing when sending fails", async () => {
    m.lead.mockResolvedValueOnce(row("resolved"));
    expect(await sendHandOffReply(input)).toEqual({ kind: "not_waiting" });
    m.doc.mockResolvedValueOnce({ document: { answered: { lead_1: { at: at.toISOString(), by: "f@x.test" } } } });
    expect(await sendHandOffReply(input)).toEqual({ kind: "not_waiting" });
    expect(await sendHandOffReply({ ...input, body: "We guarantee 99.9% uptime for your team from now on." })).toMatchObject({ kind: "refused" });
    expect(m.send).not.toHaveBeenCalled();
    m.send.mockResolvedValueOnce(false);
    expect(await sendHandOffReply(input)).toEqual({ kind: "not_sent" });
    expect(m.update).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
  });
  it("keeps the accepted draft, then measures the founder's edit and keeps the pair on send", async () => {
    m.polish.mockResolvedValueOnce("Thanks for writing. A person on our team is looking at your refund.");
    await draftHandOffReply("lead_1");
    const kept = m.update.mock.calls[0][0].data.fullPayload.support.handOffDraft;
    expect(kept).toMatchObject({ body: "Thanks for writing. A person on our team is looking at your refund." });
    expect(kept.system).toContain("You are V19 Support");
    const base = row();
    m.lead.mockResolvedValue({ ...base, fullPayload: { ...base.fullPayload, support: { ...base.fullPayload.support, handOffDraft: kept } } });
    m.update.mockClear();
    await sendHandOffReply({ ...input, body: "Thanks for writing. Someone on our team is looking at your refund today.", edited: true });
    const saved = m.update.mock.calls[0][0].data.fullPayload.support;
    expect(saved.handOffDraft).toBeUndefined();
    expect(saved.handOffPairs).toHaveLength(1);
    expect(saved.handOffPairs[0]).toMatchObject({ draft: kept.body, sent: "Thanks for writing. Someone on our team is looking at your refund today." });
    const audit = m.audit.mock.calls.find((c) => c[0].action === "support_handoff_reply_sent")![0];
    expect(audit.metadata.edit).toMatchObject({ removed: 3, added: 3, bucket: "heavy" });
  });
  it("records no edit when the draft was not kept", async () => {
    await sendHandOffReply(input);
    const audit = m.audit.mock.calls.find((c) => c[0].action === "support_handoff_reply_sent")![0];
    expect(audit.metadata.edit).toBeNull();
    expect(m.update.mock.calls[0][0].data.fullPayload.support.handOffPairs).toEqual([]);
  });
});
