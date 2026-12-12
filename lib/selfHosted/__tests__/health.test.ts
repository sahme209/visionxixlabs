import { describe, expect, it } from "vitest";
import { migrationSummary, readiness } from "../health";

describe("self-hosted readiness", () => {
  it("is not ready without the database or with this version's migrations missing", () => {
    expect(readiness(false, null)).toEqual({ ready: false, reason: "database_unreachable" });
    expect(readiness(true, { applied: ["a"], inImage: ["a", "b"] })).toEqual({ ready: false, reason: "migrations_pending" });
  });
  it("stays ready when the database is newer (old pods during a rolling upgrade)", () => {
    expect(readiness(true, { applied: ["a", "b", "c"], inImage: ["a", "b"] })).toEqual({ ready: true, note: "database_newer" });
    expect(readiness(true, { applied: ["a"], inImage: ["a"] })).toEqual({ ready: true, note: "up_to_date" });
    expect(readiness(true, { applied: ["a"], inImage: null })).toEqual({ ready: true, note: "migrations_not_readable" });
  });
  it("summarizes for operators", () => {
    expect(migrationSummary({ applied: ["a", "c"], inImage: ["a", "b"] })).toEqual({ applied: 2, inImage: 2, pending: ["b"], newerThanImage: 1, head: "c" });
  });
});
