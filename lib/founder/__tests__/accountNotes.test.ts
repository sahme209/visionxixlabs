import { describe, expect, it } from "vitest";
import { applyNotesChange, normalizeTag, readAccountNotes, tagCounts, type AccountNotes } from "../accountNotes";

const now = new Date("2026-12-12T10:00:00Z");
const by = "founder@example.test";

describe("accountNotes", () => {
  it("adds notes newest first and removes an account with nothing left", () => {
    let doc: AccountNotes = { accounts: {} };
    doc = applyNotesChange(doc, "org_a", { op: "add_note", text: "  First  ", id: "nabcdef1" }, by, now) as AccountNotes;
    doc = applyNotesChange(doc, "org_a", { op: "add_note", text: "Second", id: "nabcdef2" }, by, now) as AccountNotes;
    expect(doc.accounts.org_a.notes.map((n) => n.text)).toEqual(["Second", "First"]);
    doc = applyNotesChange(doc, "org_a", { op: "delete_note", noteId: "nabcdef2" }, by, now) as AccountNotes;
    doc = applyNotesChange(doc, "org_a", { op: "delete_note", noteId: "nabcdef1" }, by, now) as AccountNotes;
    expect(doc.accounts).toEqual({});
  });

  it("refuses empty or too long notes, unknown notes and bad or too many tags", () => {
    const doc: AccountNotes = { accounts: {} };
    expect(applyNotesChange(doc, "org_a", { op: "add_note", text: "   ", id: "nabcdef1" }, by, now)).toBe("note_empty");
    expect(applyNotesChange(doc, "org_a", { op: "add_note", text: "x".repeat(1_001), id: "nabcdef1" }, by, now)).toBe("note_too_long");
    expect(applyNotesChange(doc, "org_a", { op: "delete_note", noteId: "nzzzzzz1" }, by, now)).toBe("note_not_found");
    expect(applyNotesChange(doc, "org_a", { op: "set_tags", tags: ["ok", "no way!"] }, by, now)).toBe("tag_invalid");
    expect(applyNotesChange(doc, "org_a", { op: "set_tags", tags: Array.from({ length: 9 }, (_, i) => `t${i}`) }, by, now)).toBe("too_many_tags");
  });

  it("normalizes tags and counts them across accounts", () => {
    expect(normalizeTag(" Design Partner ")).toBe("design-partner");
    expect(normalizeTag("-x")).toBeNull();
    let doc: AccountNotes = { accounts: {} };
    doc = applyNotesChange(doc, "org_a", { op: "set_tags", tags: ["beta", "Design Partner", "beta"] }, by, now) as AccountNotes;
    doc = applyNotesChange(doc, "org_b", { op: "set_tags", tags: ["beta"] }, by, now) as AccountNotes;
    expect(doc.accounts.org_a.tags).toEqual(["beta", "design-partner"]);
    expect(tagCounts(doc)).toEqual([{ tag: "beta", accounts: 2 }, { tag: "design-partner", accounts: 1 }]);
  });

  it("reads no document as empty, and a damaged one as unreadable so a save can't wipe it", () => {
    expect(readAccountNotes({ accounts: { org_a: { tags: ["BAD TAG"], notes: [] } } })).toBeNull();
    expect(readAccountNotes(null)).toEqual({ accounts: {} });
  });
});
