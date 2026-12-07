import { describe, expect, it } from "vitest";
import { waitedFor, waitingOnYou } from "../waitingOnYou";
import type { SupportOverview } from "../supportOverview";
import type { OutreachQueue } from "../outreachQueue";

const now = new Date("2026-12-07T12:00:00Z");
const support = (waiting: Array<{ id: string; lastAt: string }>) => ({ waitingOnYou: waiting.length, needsYou: waiting }) as unknown as SupportOverview;
const queue = (items: number, urgent: number, drafts: number) => ({ items: Array.from({ length: items }, () => ({})), urgent, drafts }) as unknown as OutreachQueue;

describe("waitingOnYou", () => {
  it("puts a customer waiting over a day first, with the oldest wait", () => {
    const t = waitingOnYou(support([{ id: "l1", lastAt: "2026-12-05T10:00:00Z" }, { id: "l2", lastAt: "2026-12-07T10:00:00Z" }]), queue(3, 0, 2), now);
    expect(t.map((x) => x.id)).toEqual(["support", "outreach"]);
    expect(t[0]).toMatchObject({ tone: "urgent", count: 2, detail: "Oldest waiting 2 days.", href: "/founder/support" });
    expect(t[1]).toMatchObject({ tone: "today", detail: "2 drafts ready to send." });
  });
  it("links straight to the conversation when only one is waiting", () => {
    expect(waitingOnYou(support([{ id: "l9", lastAt: "2026-12-07T09:00:00Z" }]), queue(0, 0, 0), now)[0]).toMatchObject({ href: "/founder/support/l9", tone: "today", detail: "Oldest waiting 3 hours." });
  });
  it("ranks urgent outreach ahead of clear support", () => {
    const t = waitingOnYou(support([]), queue(4, 1, 4), now);
    expect(t[0]).toMatchObject({ id: "outreach", tone: "urgent", detail: "1 urgent, 4 drafts ready to send." });
    expect(t[1]).toMatchObject({ id: "support", tone: "clear", count: 0 });
  });
  it("says a source could not be read instead of showing zero", () => {
    const t = waitingOnYou(null, null, now);
    expect(t.every((x) => x.count === null && x.tone === "unknown")).toBe(true);
  });
  it("formats waits", () => {
    expect(waitedFor("2026-12-07T11:30:00Z", now)).toBe("under an hour");
    expect(waitedFor("2026-12-07T11:00:00Z", now)).toBe("1 hour");
  });
});
