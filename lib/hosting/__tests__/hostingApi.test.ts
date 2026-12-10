import { describe, expect, it } from "vitest";
import { findWords, nextCursor, parseLimit, parseLogQuery, parseRef, personName, releaseState } from "../hostingApi";

describe("hosting API query rules", () => {
  it("bounds limits and refs", () => {
    expect(parseLimit(null, 20, 50)).toBe(20);
    expect(parseLimit("7", 20, 50)).toBe(7);
    expect(parseLimit("500", 20, 50)).toBe(50);
    expect(parseLimit("0", 20, 50)).toBe(20);
    expect(parseLimit("2.5", 20, 50)).toBe(20);
    expect(parseRef("production")).toBe("production");
    expect(parseRef("../x")).toBeNull();
  });

  it("reads a log query and keeps each filter to its kind", () => {
    const q = parseLogQuery(new URLSearchParams("kind=requests&environment=production&status=5xx&level=error&find=%20cart\u0000%20&after=42&lines=999"));
    expect(q).toEqual({ ok: true, query: { kind: "requests", environment: "production", level: null, status: "5xx", find: "cart", after: BigInt(42), lines: 200 } });
    const r = parseLogQuery(new URLSearchParams("level=warn&status=5xx"));
    expect(r.ok && r.query).toMatchObject({ kind: "runtime", level: "warn", status: null, after: null, lines: 100, environment: null });
    expect(parseLogQuery(new URLSearchParams("kind=build"))).toEqual({ ok: false, error: "invalid_kind" });
    expect(parseLogQuery(new URLSearchParams("environment=a/b"))).toEqual({ ok: false, error: "invalid_environment" });
    expect(parseLogQuery(new URLSearchParams("after=-1"))).toEqual({ ok: false, error: "invalid_after" });
    expect(parseLogQuery(new URLSearchParams("after=12345678901234567890"))).toEqual({ ok: false, error: "invalid_after" });
  });

  it("follows by line number, keeping the old cursor when nothing new came", () => {
    expect(nextCursor([BigInt(5), BigInt(9), BigInt(7)], null)).toBe("9");
    expect(nextCursor([], BigInt(12))).toBe("12");
    expect(nextCursor([], null)).toBeNull();
    expect(nextCursor([BigInt(3)], BigInt(12))).toBe("12");
  });

  it("splits find into at most five words", () => {
    expect(findWords("  a b  c d e f ")).toEqual(["a", "b", "c", "d", "e"]);
    expect(findWords("")).toEqual([]);
  });

  it("never gives an email address as a name", () => {
    expect(personName("Dana")).toBe("Dana");
    expect(personName("dana@acme.test")).toBeNull();
    expect(personName("  ")).toBeNull();
    expect(personName(null)).toBeNull();
  });

  it("says where a release stands", () => {
    expect(releaseState({ status: "healthy", canaryState: null }, "r1", "r1")).toBe("live");
    expect(releaseState({ status: "healthy", canaryState: "running" }, "r1", "r2")).toBe("rolling_out");
    expect(releaseState({ status: "healthy", canaryState: "promoted" }, "r3", "r2")).toBe("replaced");
    expect(releaseState({ status: "superseded", canaryState: null }, "r3", "r2")).toBe("replaced");
    expect(releaseState({ status: "cancelled", canaryState: null }, "r1", "r2")).toBe("cancelled");
    expect(releaseState({ status: "building", canaryState: null }, null, "r2")).toBe("building");
    expect(releaseState({ status: "failed", canaryState: null }, null, "r2")).toBe("failed");
    expect(releaseState({ status: "removed", canaryState: null }, null, "r2")).toBe("removed");
  });
});
