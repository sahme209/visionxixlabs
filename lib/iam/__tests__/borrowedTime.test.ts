import { describe, expect, it } from "vitest";
import { BT_MAX_ROWS, btSpan, buildBorrowedTime, type BtGrant } from "../borrowedTime";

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
});
