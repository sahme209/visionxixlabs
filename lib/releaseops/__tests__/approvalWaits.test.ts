import { describe, expect, it } from "vitest";
import { answeredAt, approvalWaits, hoursText, type AwFacts, type AwRequest } from "../approvalWaits";

const NOW = new Date("2026-12-09T12:00:00Z");
const H = 3_600_000;
const ago = (h: number) => new Date(NOW.getTime() - h * H);
let n = 0;
function req(p: Partial<AwRequest> & { createdHoursAgo: number }): AwRequest {
  const createdAt = ago(p.createdHoursAgo);
  return { id: `r${n++}`, environmentId: "prod", requestedBy: "alice", required: 1, approvals: [], status: "pending", createdAt, expiresAt: new Date(createdAt.getTime() + 24 * H), ...p };
}
function facts(requests: AwRequest[]): AwFacts {
  return { environments: [{ id: "prod", name: "Production" }, { id: "stg", name: "Staging" }], requests, labels: { alice: "Alice", bob: "Bob", cara: "Cara" }, capped: false };
}

describe("approvalWaits", () => {
  it("is quiet when approvals come quickly", () => {
    const s = approvalWaits(facts([req({ createdHoursAgo: 10, status: "used", approvals: [{ userId: "bob", at: ago(9) }] }), req({ createdHoursAgo: 5, status: "approved", approvals: [{ userId: "cara", at: ago(4.5) }] })]), NOW);
    expect(s.tone).toBe("ok");
    expect(s.needs).toEqual([]);
    expect(s.sub).toContain("2 requests in the last 30 days, 2 approved");
  });

  it("counts the moment the last needed approval arrived, ignoring the requester and repeats", () => {
    const r = req({ createdHoursAgo: 10, required: 2, approvals: [{ userId: "alice", at: ago(9) }, { userId: "bob", at: ago(8) }, { userId: "bob", at: ago(7) }, { userId: "cara", at: ago(6) }] });
    expect(answeredAt(r)?.toISOString()).toBe(ago(6).toISOString());
    expect(answeredAt(req({ createdHoursAgo: 3, required: 2, approvals: [{ userId: "bob", at: ago(2) }] }))).toBeNull();
  });

  it("names lapsed requests, red from two", () => {
    const one = approvalWaits(facts([req({ createdHoursAgo: 48, status: "expired" })]), NOW);
    expect(one.needs[0]).toMatchObject({ kind: "lapsed", tone: "wait" });
    const two = approvalWaits(facts([req({ createdHoursAgo: 48, status: "expired" }), req({ createdHoursAgo: 30 })]), NOW);
    expect(two.tone).toBe("bad");
    expect(two.needs[0]!.title).toBe("2 requests for Production lapsed with nobody deciding");
  });

  it("names the longest request still waiting and how many others", () => {
    const s = approvalWaits(facts([req({ createdHoursAgo: 6 }), req({ createdHoursAgo: 9, requestedBy: "cara", environmentId: "stg" }), req({ createdHoursAgo: 1 })]), NOW);
    const w = s.needs.find((x) => x.kind === "waiting_long")!;
    expect(w.title).toBe("Cara has waited 9 h for Staging");
    expect(w.detail).toContain("1 other request has waited over 4 h too.");
    expect(w.href).toBe("#deploy-approvals-heading");
  });

  it("calls an environment slow only with enough answered requests", () => {
    const slow = [12, 10, 14].map((h) => req({ createdHoursAgo: h + 20, status: "used", approvals: [{ userId: "bob", at: ago(20) }] }));
    expect(approvalWaits(facts(slow.slice(0, 2)), NOW).needs.some((x) => x.kind === "slow")).toBe(false);
    const s = approvalWaits(facts(slow), NOW);
    expect(s.needs.find((x) => x.kind === "slow")!.title).toBe("Approvals for Production take about 12 h");
  });

  it("names one person carrying nearly every approval", () => {
    const rs = [1, 2, 3, 4, 5].map((h) => req({ createdHoursAgo: h + 1, status: "used", approvals: [{ userId: "bob", at: ago(h) }] }));
    const s = approvalWaits(facts(rs), NOW);
    expect(s.needs.find((x) => x.kind === "one_person")!.title).toBe("Bob gave 5 of the last 5 approvals");
    const shared = approvalWaits(facts([...rs.slice(0, 3), ...[6, 7].map((h) => req({ createdHoursAgo: h + 1, status: "used", approvals: [{ userId: "cara", at: ago(h) }] }))]), NOW);
    expect(shared.needs.some((x) => x.kind === "one_person")).toBe(false);
  });

  it("never calls rejected or dismissed requests lapsed, and ignores requests older than 30 days", () => {
    const s = approvalWaits(facts([req({ createdHoursAgo: 40, status: "rejected" }), req({ createdHoursAgo: 40, status: "dismissed" }), req({ createdHoursAgo: 31 * 24, status: "expired" })]), NOW);
    expect(s.needs).toEqual([]);
    expect(s.rows[0]).toMatchObject({ requests: 2, answered: 0, lapsed: 0, medianHours: null });
  });

  it("says when the read was capped", () => {
    expect(approvalWaits({ ...facts([req({ createdHoursAgo: 48, status: "expired" })]), capped: true }, NOW).sub).toContain("counts may be low");
  });

  it("formats waits in plain words", () => {
    expect(hoursText(0.25)).toBe("15 min");
    expect(hoursText(5.4)).toBe("5 h");
    expect(hoursText(72)).toBe("3 days");
  });
});
