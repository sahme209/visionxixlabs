import { describe, expect, it } from "vitest";
import { cancelEffect, cancelReason, cancelRefusal, cancelledAmong, parseCheckList } from "../hostingCancel";

describe("cancel a deploy in progress", () => {
  it("only cancels rollouts still in flight", () => {
    for (const status of ["pending", "building", "pulling", "starting"]) expect(cancelRefusal({ status })).toBeNull();
    for (const status of ["healthy", "failed", "superseded", "removed", "cancelled", "weird"]) expect(cancelRefusal({ status })).toBe("not_in_progress");
  });

  it("names who cancelled it, never an email address, and keeps the note short", () => {
    expect(cancelReason("Dana Lee")).toBe("Cancelled by Dana Lee.");
    expect(cancelReason("dana@acme.test")).toBe("Cancelled by a member.");
    expect(cancelReason(null, "  wrong\n branch ")).toBe("Cancelled by a member: wrong branch");
    expect(cancelReason("Dana", "x".repeat(500)).length).toBe("Cancelled by Dana: ".length + 200);
    expect(cancelReason("D".repeat(200)).length).toBe("Cancelled by ".length + 80 + 1);
  });

  it("says what happens next from the step it was at", () => {
    expect(cancelEffect("pending")).toMatch(/nothing ran/);
    expect(cancelEffect("building")).toMatch(/build that is running finishes/);
    expect(cancelEffect("starting")).toMatch(/before it takes any traffic/);
    for (const s of ["pending", "building", "pulling", "starting"]) expect(cancelEffect(s)).toMatch(/previous version keeps serving/);
  });

  it("tells the agent which of the rollouts it asked about are cancelled", () => {
    const rows = [{ id: "a", status: "cancelled" }, { id: "b", status: "building" }, { id: "c", status: "cancelled" }];
    expect(cancelledAmong(["a", "b"], rows)).toEqual(["a"]);
    expect(cancelledAmong([], rows)).toEqual([]);
  });

  it("reads the agent's check list strictly", () => {
    expect(parseCheckList(["r1", "r1", "bad id", 7, "r-2_x"])).toEqual(["r1", "r-2_x"]);
    expect(parseCheckList("r1")).toEqual([]);
    expect(parseCheckList(Array.from({ length: 30 }, (_, i) => `r${i}`))).toHaveLength(20);
  });
});
