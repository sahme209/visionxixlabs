import { describe, expect, it } from "vitest";
import { inboxItem, replyMailto, supportInbox } from "../supportInbox";
import { readConversation, type Conversation } from "../supportOverview";

const now = new Date("2026-12-07T12:00:00Z");
const conv = (id: string, lastAt: string, extra: Record<string, unknown> = {}, name: string | null = "Dana Lee"): Conversation =>
  readConversation({ id, name, email: `${id}@acme.test`, source: "support_email", createdAt: lastAt, updatedAt: lastAt, fullPayload: { support: { status: "escalated", intent: "legal", escalation: "legal", messages: [{ role: "customer", text: "First note.", at: lastAt }, { role: "customer", text: "Can a person\nlook at this contract?", at: lastAt }, { role: "v19_support", text: "Passed on.", at: lastAt }], ...extra } } })!;

describe("supportInbox", () => {
  it("keeps only conversations waiting on the founder, oldest wait first", () => {
    const fresh = conv("a", "2026-12-07T09:00:00Z");
    const old = conv("b", "2026-12-04T12:00:00Z");
    const answered = readConversation({ id: "c", name: null, email: "c@acme.test", source: "support_email", createdAt: "2026-12-03T00:00:00Z", updatedAt: "2026-12-03T00:00:00Z", fullPayload: { support: { status: "escalated" } } }, { c: { at: "2026-12-05T00:00:00Z" } })!;
    const items = supportInbox([fresh, old, answered], now);
    expect(items.map((i) => i.id)).toEqual(["b", "a"]);
    expect(items[0]).toMatchObject({ urgent: true, waited: "3 days", who: "Dana Lee", topic: "Legal" });
    expect(items[1]).toMatchObject({ urgent: false, waited: "3 hours" });
  });

  it("shows the customer's last words, not V19 Support's reply", () => {
    expect(inboxItem(conv("a", "2026-12-07T09:00:00Z"), now).lastCustomerText).toBe("Can a person look at this contract?");
  });

  it("starts the reply with a subject, a greeting and their last message quoted", () => {
    const href = replyMailto(conv("a", "2026-12-07T09:00:00Z"));
    expect(href.startsWith("mailto:a%40acme.test?subject=")).toBe(true);
    const url = new URL(href);
    expect(url.searchParams.get("subject")).toBe("Re: Legal");
    const body = url.searchParams.get("body")!;
    expect(body.startsWith("Hi Dana,")).toBe(true);
    expect(body).toContain("On Dec 7 you wrote:\n> Can a person\n> look at this contract?");
  });

  it("falls back to a plain greeting and subject when name and topic are missing", () => {
    const c = readConversation({ id: "z", name: null, email: "z@acme.test", source: "support_email", createdAt: "2026-12-07T09:00:00Z", updatedAt: "2026-12-07T09:00:00Z", fullPayload: { support: { status: "escalated" } } })!;
    const url = new URL(replyMailto(c));
    expect(url.searchParams.get("subject")).toBe("Re: your message to V19");
    expect(url.searchParams.get("body")!.startsWith("Hi there,")).toBe(true);
    expect(inboxItem(c, now).lastCustomerText).toBeNull();
  });
});
