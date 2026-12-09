import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { readStatusRecord, unreadableRecordText } from "../statusRecordRead";

describe("readStatusRecord", () => {
  it("finds a record by a valid id", async () => {
    const find = vi.fn(async (id: string) => ({ id, title: "API slow" }));
    expect(await readStatusRecord("inc_1", find)).toEqual({ kind: "found", record: { id: "inc_1", title: "API slow" } });
    expect(find).toHaveBeenCalledWith("inc_1");
  });

  it("says missing only when the read worked and found nothing", async () => {
    expect(await readStatusRecord("inc_1", async () => null)).toEqual({ kind: "missing" });
  });

  it("never turns a failed read into missing", async () => {
    expect(await readStatusRecord("inc_1", async () => { throw new Error("db down"); })).toEqual({ kind: "unreadable" });
  });

  it("never looks up an id that isn't short and URL-safe", async () => {
    const find = vi.fn(async () => ({ id: "x" }));
    for (const id of ["", "a/b", "a b", "x".repeat(65), "../etc"]) {
      expect(await readStatusRecord(id, find)).toEqual({ kind: "missing" });
    }
    expect(find).not.toHaveBeenCalled();
  });

  it("words an unreadable record plainly and never says it is gone", () => {
    for (const kind of ["incident", "maintenance"] as const) {
      const t = unreadableRecordText(kind);
      expect(t.title).toMatch(/couldn't be read right now/);
      expect(t.body).toMatch(/does not mean it was removed/);
      expect(`${t.title} ${t.body}`).not.toMatch(/not found|deleted|no longer exists/i);
    }
    expect(unreadableRecordText("maintenance").title).toContain("maintenance window");
  });

  it("is what both public record pages use, with the unreadable page before notFound", () => {
    for (const [path, kind] of [["app/status/incidents/[id]/page.tsx", "incident"], ["app/status/maintenance/[id]/page.tsx", "maintenance"]] as const) {
      const page = readFileSync(path, "utf8");
      expect(page).toContain("readStatusRecord(id,");
      expect(page).toContain(`<StatusRecordUnreadable kind="${kind}" />`);
      expect(page.indexOf('read.kind === "unreadable"')).toBeLessThan(page.indexOf("notFound()"));
      expect(page).not.toMatch(/catch \{\s*return null;/);
    }
  });

  it("keeps re-reading the unreadable page and uses no amber", () => {
    const view = readFileSync("components/status/StatusRecordUnreadable.tsx", "utf8");
    expect(view).toContain("<StatusLiveRefresh");
    expect(view).not.toMatch(/(?:text|bg|border|ring)-(?:amber|orange|yellow)-/);
  });
});
