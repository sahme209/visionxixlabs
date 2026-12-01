import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describeWait, followUps, leadDetails, readFollowUpState, setAnswered, type LeadRow } from "../leadFollowUps";
import { BACK_OFFICE_TOOLS } from "../backOfficeTools";

const now = new Date("2026-12-01T12:00:00.000Z");
const lead = (id: string, hoursAgo: number): LeadRow => ({ id, name: null, email: `${id}@example.test`, company: null, message: null, source: "website-request", createdAt: new Date(now.getTime() - hoursAgo * 3_600_000).toISOString() });

describe("lead follow-ups", () => {
  it("puts waiting requests first, oldest on top, then answered ones newest first", () => {
    const state = setAnswered({ answered: {} }, "b", true, "founder@example.test", now);
    const rows = followUps([lead("a", 2), lead("b", 50), lead("c", 30), lead("d", 1)], state, now);
    expect(rows.map((r) => r.id)).toEqual(["c", "a", "d", "b"]);
    expect(rows[0].waitingHours).toBe(30);
    expect(rows[3].answered).toEqual({ at: now.toISOString(), by: "founder@example.test" });
  });
  it("can mark a request waiting again and keeps only the newest answered entries", () => {
    let s = setAnswered({ answered: {} }, "a", true, "f", new Date("2026-11-01T00:00:00Z"));
    s = setAnswered(s, "b", true, "f", new Date("2026-11-02T00:00:00Z"));
    s = setAnswered(s, "c", true, "f", new Date("2026-11-03T00:00:00Z"), 2);
    expect(Object.keys(s.answered)).toEqual(["c", "b"]);
    expect(setAnswered(s, "c", false, "f", now).answered).not.toHaveProperty("c");
  });
  it("ignores a stored list it cannot read rather than guessing", () => {
    expect(readFollowUpState({ answered: { x: { at: "yesterday", by: "f" } } })).toEqual({ answered: {} });
    expect(readFollowUpState(null)).toEqual({ answered: {} });
  });
  it("reads company and message from the saved form, trimmed", () => {
    expect(leadDetails({ form: { company: "  Acme  Bank ", message: "a".repeat(500) } })).toEqual({ company: "Acme Bank", message: "a".repeat(400) });
    expect(leadDetails({ form: { company: 3 } })).toEqual({ company: null, message: null });
    expect(leadDetails("nope")).toEqual({ company: null, message: null });
  });
  it("describes the wait in plain words", () => {
    expect(describeWait(0)).toBe("Under an hour");
    expect(describeWait(1)).toBe("1 hour");
    expect(describeWait(47)).toBe("47 hours");
    expect(describeWait(72)).toBe("3 days");
  });
});

describe("back office tools", () => {
  it("links only to admin pages that exist, each once, with a plain description", () => {
    const tools = BACK_OFFICE_TOOLS.flatMap((g) => g.tools);
    expect(new Set(tools.map((t) => t.href)).size).toBe(tools.length);
    for (const t of tools) {
      expect(t.href).toMatch(/^\/admin\/[a-z-]+$/);
      expect(existsSync(join(process.cwd(), "app", `${t.href}/page.tsx`))).toBe(true);
      expect(t.what.length).toBeGreaterThan(10);
    }
  });
});
