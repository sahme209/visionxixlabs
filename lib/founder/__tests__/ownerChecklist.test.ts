import { describe, expect, it } from "vitest";
import { OWNER_CHECKLIST, checklistProgress, readChecklistState, setDone } from "../ownerChecklist";

const now = new Date("2026-12-01T10:00:00Z");
describe("owner checklist", () => {
  it("has unique keys and explains every item", () => {
    expect(new Set(OWNER_CHECKLIST.map((i) => i.key)).size).toBe(OWNER_CHECKLIST.length);
    for (const i of OWNER_CHECKLIST) { expect(i.why.length).toBeGreaterThan(10); expect(i.how.length).toBeGreaterThan(10); if (i.timing === "later") expect(i.when).toBeTruthy(); }
  });
  it("reads unknown or broken state as empty and drops retired items", () => {
    expect(readChecklistState(null)).toEqual({ done: {} });
    expect(readChecklistState({ done: { w9: { at: "nope", by: "x" } } })).toEqual({ done: {} });
    expect(readChecklistState({ done: { w9: { at: now.toISOString(), by: "a@b.c" }, retired: { at: now.toISOString(), by: "a@b.c" } } })).toEqual({ done: { w9: { at: now.toISOString(), by: "a@b.c" } } });
  });
  it("marks and reopens items and refuses unknown ones", () => {
    const done = setDone({ done: {} }, "w9", true, "a@b.c", now)!;
    expect(done.done.w9).toEqual({ at: now.toISOString(), by: "a@b.c" });
    expect(setDone(done, "w9", false, "a@b.c", now)).toEqual({ done: {} });
    expect(setDone(done, "nope", true, "a@b.c", now)).toBeNull();
  });
  it("counts progress on current items and flags overdue dated ones", () => {
    const p = checklistProgress(setDone({ done: {} }, "w9", true, "a", now)!, now);
    expect(p.doneNow).toBe(1);
    expect(p.totalNow).toBe(OWNER_CHECKLIST.filter((i) => i.timing === "now").length);
    expect(p.openNow.some((i) => i.key === "w9")).toBe(false);
    expect(p.overdue).toEqual([]);
    expect(checklistProgress({ done: {} }, new Date("2030-01-01T00:00:00Z")).overdue.map((i) => i.key)).toEqual(["dmca_renewal"]);
  });
});
