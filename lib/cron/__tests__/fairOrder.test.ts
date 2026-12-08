import { describe, expect, it } from "vitest";
import { shuffleInPlace } from "../fairOrder";

describe("shuffleInPlace", () => {
  it("keeps every item exactly once", () => {
    const items = ["a", "b", "c", "d", "e"];
    shuffleInPlace(items, () => 0.37);
    expect([...items].sort()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("moves the tail forward, so a deadline does not always miss it", () => {
    const items = ["a", "b", "c", "d"];
    shuffleInPlace(items, () => 0);
    expect(items[0]).not.toBe("a");
  });

  it("handles empty and single lists", () => {
    expect(shuffleInPlace([])).toEqual([]);
    expect(shuffleInPlace(["x"])).toEqual(["x"]);
  });
});
