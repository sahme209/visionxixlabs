import { describe, expect, it } from "vitest";
import { afterCursorWhere, decodeCursor, encodeCursor, parseLimit } from "../auditLogCursor";

describe("audit log cursor", () => {
  it("round-trips and resumes strictly after the last event, even with equal timestamps", () => {
    const c = { at: new Date("2026-11-28T12:00:00.123Z"), id: "aud_123" };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(afterCursorWhere(c, null)).toEqual({ OR: [{ occurredAt: { gt: c.at } }, { occurredAt: c.at, id: { gt: "aud_123" } }] });
  });
  it("starts from `since` or the beginning, and refuses tampered cursors", () => {
    expect(afterCursorWhere(null, new Date("2026-11-01T00:00:00Z"))).toEqual({ occurredAt: { gte: new Date("2026-11-01T00:00:00Z") } });
    expect(afterCursorWhere(null, null)).toEqual({});
    expect(decodeCursor(null)).toBeNull();
    for (const bad of ["not base64!", Buffer.from("2026-11-28|x y").toString("base64url"), "a".repeat(201)]) expect(decodeCursor(bad)).toBe("invalid");
  });
  it("bounds the page size", () => {
    expect(parseLimit(null)).toBe(500);
    expect(parseLimit("1000")).toBe(1000);
    for (const bad of ["0", "1001", "2.5", "x"]) expect(parseLimit(bad)).toBeNull();
  });
});

describe("merging the two audit stores", () => {
  it("keeps one (time, id) order across both and stops at the limit", async () => {
    const { mergeByCursorOrder, afterCursorWhereOn } = await import("../auditLogCursor");
    const t = (s: string) => new Date(`2026-11-30T10:00:0${s}.000Z`);
    const a = [{ id: "aud_b", occurredAt: t("1") }, { id: "aud_d", occurredAt: t("3") }];
    const b = [{ id: "evt_a", occurredAt: t("1") }, { id: "evt_c", occurredAt: t("2") }];
    expect(mergeByCursorOrder(a, b, 3).map((r) => r.id)).toEqual(["aud_b", "evt_a", "evt_c"]);
    expect(afterCursorWhereOn("createdAt", { at: t("1"), id: "x" }, null)).toEqual({ OR: [{ createdAt: { gt: t("1") } }, { createdAt: t("1"), id: { gt: "x" } }] });
  });
});
