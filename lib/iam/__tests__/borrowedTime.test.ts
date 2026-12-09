import { describe, expect, it } from "vitest";
import { BT_MAX_ROWS, btCloseUp, btNextStep, btSpan, buildBorrowedTime, type BtGrant } from "../borrowedTime";

const NOW = new Date("2026-12-06T14:40:00Z");
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 6, h, m)).toISOString();
const grant = (over: Partial<BtGrant> & { id: string }): BtGrant => ({ userLabel: "Priya N.", role: "admin", minutes: 60, status: "expired", breakGlass: false, requestedAt: at(8), expiresAt: null, needsReview: false, ...over });
const build = (grants: BtGrant[], extra: Partial<Parameters<typeof buildBorrowedTime>[0]> = {}) => buildBorrowedTime({ grants, now: NOW, width: 1000, timeZone: "UTC", ...extra });

describe("borrowed time", () => {
  it("splits an open loan at now and says how long is left", () => {
    const scene = build([grant({ id: "a", status: "active", activatedAt: at(14, 2), expiresAt: at(15, 2) })]);
    const [row] = scene.rows;
    expect(row.kind).toBe("open");
    expect(row.note).toBe("22 min left");
    expect(row.x0).toBeLessThan(row.xNow as number);
    expect(row.xNow).toBeCloseTo(scene.nowX, 5);
    expect(row.x1).toBeGreaterThan(scene.nowX);
    expect(scene.open).toBe(1);
    expect(scene.headline).toBe("1 person is on a borrowed role");
    expect(scene.sub).toContain("22 min");
  });

  it("draws true length: twice the minutes is twice the line", () => {
    const scene = build([
      grant({ id: "a", activatedAt: at(9), expiresAt: at(10) }),
      grant({ id: "b", activatedAt: at(11), expiresAt: at(13), minutes: 120 }),
    ]);
    const [a, b] = scene.rows;
    expect((b.x1 - b.x0) / (a.x1 - a.x0)).toBeCloseTo(2, 5);
    expect(a.note).toBe("Ran out at 10:00");
  });

  it("cuts a loan that was given back early and keeps the unused part", () => {
    const scene = build([grant({ id: "a", status: "revoked", activatedAt: at(9, 30), expiresAt: at(10, 30), endedAt: at(9, 55) })]);
    const [row] = scene.rows;
    expect(row.kind).toBe("ended_early");
    expect(row.xCut).toBeGreaterThan(row.x0);
    expect(row.xCut).toBeLessThan(row.x1);
    expect(row.note).toBe("Given back after 25 min");
  });

  it("marks break-glass that nobody reviewed and counts it", () => {
    const scene = build([grant({ id: "a", breakGlass: true, needsReview: true, activatedAt: at(12, 12), expiresAt: at(12, 42), minutes: 30 })]);
    expect(scene.rows[0].tone).toBe("bad");
    expect(scene.rows[0].note).toBe("Needs a review");
    expect(scene.toReview).toBe(1);
  });

  it("starts a pending request at now, last, and never counts it as open", () => {
    const scene = build([
      grant({ id: "p", status: "pending", minutes: 30, requestedAt: at(14, 34) }),
      grant({ id: "a", status: "active", activatedAt: at(14), expiresAt: at(16), minutes: 120 }),
    ]);
    expect(scene.rows.map((r) => r.id)).toEqual(["a", "p"]);
    expect(scene.rows[1].x0).toBeCloseTo(scene.nowX, 5);
    expect(scene.open).toBe(1);
    expect(scene.pending).toBe(1);
  });

  it("leaves out denied and cancelled requests and loans older than the rail", () => {
    const scene = build([
      grant({ id: "d", status: "denied" }),
      grant({ id: "c", status: "cancelled" }),
      grant({ id: "old", activatedAt: "2026-12-05T09:00:00Z", expiresAt: "2026-12-05T10:00:00Z" }),
    ]);
    expect(scene.rows).toHaveLength(0);
    expect(scene.headline).toBe("Nobody is holding a higher role right now");
  });

  it("treats an active grant past its end as run out, not open", () => {
    const scene = build([grant({ id: "a", status: "active", activatedAt: at(13), expiresAt: at(14) })]);
    expect(scene.rows[0].kind).toBe("ran_out");
    expect(scene.open).toBe(0);
  });

  it("keeps the newest rows when there are too many and says how many are hidden", () => {
    const many = Array.from({ length: BT_MAX_ROWS + 3 }, (_, i) => grant({ id: `g${String(i).padStart(2, "0")}`, minutes: 10, activatedAt: at(6, i * 20), expiresAt: at(6, i * 20 + 10) }));
    const scene = build(many);
    expect(scene.rows).toHaveLength(BT_MAX_ROWS);
    expect(scene.hidden).toBe(3);
    expect(scene.rows.at(-1)?.id).toBe("g10");
  });

  it("shows the always-on rail only when the caller knows the number", () => {
    expect(build([]).standing).toBeNull();
    const scene = build([], { standing: 2 });
    expect(scene.standing).toBe(2);
    expect(scene.height).toBeGreaterThan(build([]).height);
  });

  it("stretches the rail to the longest loan still running and never past its edges", () => {
    const scene = build([grant({ id: "a", status: "active", activatedAt: at(14), expiresAt: at(22), minutes: 480 }), grant({ id: "b", activatedAt: at(1), expiresAt: at(6), minutes: 300 })]);
    for (const row of scene.rows) {
      expect(row.x0).toBeGreaterThanOrEqual(scene.railX0);
      expect(row.x1).toBeLessThanOrEqual(scene.railX1 + 0.001);
    }
    expect(scene.rows.find((r) => r.id === "b")?.clippedStart).toBe(true);
  });

  it("words spans plainly", () => {
    expect(btSpan(22 * 60_000)).toBe("22 min");
    expect(btSpan(110 * 60_000)).toBe("1 h 50 min");
    expect(btSpan(180 * 60_000)).toBe("3 h");
  });

  it("opens one loan to the second: asked, approved, and the step V19 still takes by itself", () => {
    const grants = [
      grant({ id: "a", userId: "u1", status: "active", requestedAt: "2026-12-06T13:58:07Z", activatedAt: "2026-12-06T14:02:19Z", expiresAt: "2026-12-06T15:02:19Z", decidedByUserId: "u2", decisionNote: "Covers the rollback", reason: "Roll back payments", ticket: "INC-510" }),
      grant({ id: "b", userId: "u2", userLabel: "Dana P." }),
    ];
    const cu = btCloseUp(grants, "a", NOW, "UTC");
    expect(cu?.steps.map((s) => [s.time, s.label, s.state, s.gap])).toEqual([
      ["13:58:07", "Asked for Admin", "done", null],
      ["14:02:19", "Approved, role lent", "now", "+4 min 12 s"],
      ["15:02:19", "V19 takes the role back", "next", "+1 h"],
    ]);
    expect(cu?.steps[1].by).toBe("Dana P.");
    expect(cu?.steps[1].note).toBe("Covers the rollback");
    expect(cu?.facts).toEqual(expect.arrayContaining([{ label: "Used so far", value: "37 min 41 s" }, { label: "Left", value: "22 min 19 s" }, { label: "Ticket", value: "INC-510" }, { label: "Record", value: "a", mono: true }]));
  });

  it("never invents a time or a name the grant does not carry", () => {
    const early = grant({ id: "c", status: "revoked", activatedAt: at(9), expiresAt: at(10), endedAt: "2026-12-06T09:20:30Z", endReason: "ended early", decidedByUserId: "nobody-visible" });
    const cu = btCloseUp([early], "c", NOW, "UTC");
    expect(cu?.steps.map((s) => s.label)).toEqual(["Asked for Admin", "Approved, role lent", "Role given back early"]);
    expect(cu?.steps[1].by).toBe("An approver");
    expect(cu?.facts).toEqual(expect.arrayContaining([{ label: "Held for", value: "20 min 30 s" }, { label: "Given back", value: "39 min 30 s early" }]));
    const glass = grant({ id: "d", status: "expired", breakGlass: true, needsReview: true, requestedAt: at(11), activatedAt: at(11), expiresAt: at(11, 30) });
    const owed = btCloseUp([glass], "d", NOW, "UTC");
    expect(owed?.tone).toBe("bad");
    expect(owed?.steps.at(-1)).toMatchObject({ label: "Review still owed", state: "next", time: null });
    expect(btCloseUp([glass], "nope", NOW)).toBeNull();
    expect(btCloseUp([grant({ id: "e", status: "denied" })], "e", NOW)).toBeNull();
  });

  it("offers the viewer's one next step on a loan, most urgent first", () => {
    const me = { userId: "u1", isAdmin: false };
    const admin = { userId: "u9", isAdmin: true };
    const mineOpen = grant({ id: "a", userId: "u1", status: "active", activatedAt: at(14), expiresAt: at(15) });
    const minePending = grant({ id: "b", userId: "u1", status: "pending" });
    const theirsGlass = grant({ id: "c", userId: "u2", status: "active", breakGlass: true, needsReview: true, activatedAt: at(14), expiresAt: at(15) });
    const theirsPending = grant({ id: "d", userId: "u2", status: "pending" });
    const theirsOpen = grant({ id: "e", userId: "u2", status: "active", activatedAt: at(14), expiresAt: at(15) });
    const theirsDone = grant({ id: "f", userId: "u2", activatedAt: at(9), expiresAt: at(10) });
    expect(btNextStep(mineOpen, me, NOW)?.kind).toBe("give_back");
    expect(btNextStep(minePending, me, NOW)?.kind).toBe("cancel");
    expect(btNextStep(theirsOpen, me, NOW)).toBeNull();
    expect(btNextStep(theirsGlass, admin, NOW)?.kind).toBe("review");
    expect(btNextStep(theirsPending, admin, NOW)?.kind).toBe("decide");
    expect(btNextStep(theirsOpen, admin, NOW)?.kind).toBe("end");
    expect(btNextStep(theirsDone, admin, NOW)).toBeNull();
    // An admin never reviews or decides their own loan from the picture: they give it back instead.
    expect(btNextStep({ ...theirsGlass, userId: "u9" }, admin, NOW)?.kind).toBe("give_back");
    expect(btNextStep(mineOpen, null, NOW)).toBeNull();
  });
});
