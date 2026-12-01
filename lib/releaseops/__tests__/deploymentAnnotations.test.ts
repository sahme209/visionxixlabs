import { describe, expect, it } from "vitest";
import { applyAnnotationChange, normalizeTags, parseAnnotationChange, readNotes, readTags, validateNote, MAX_NOTES } from "../deploymentAnnotations";

describe("deployment tags", () => {
  it("lower-cases, de-duplicates and refuses bad tags rather than dropping them", () => {
    expect(normalizeTags(["Release:2.4", "release:2.4", " hotfix "])).toEqual({ ok: true, value: ["release:2.4", "hotfix"] });
    expect(normalizeTags(["two words"])).toMatchObject({ ok: false });
    expect(normalizeTags(["-leading"])).toMatchObject({ ok: false });
    expect(normalizeTags(["x".repeat(65)])).toMatchObject({ ok: false });
    expect(normalizeTags("hotfix")).toMatchObject({ ok: false });
    expect(readTags(["ok", 3, "Not OK"])).toEqual(["ok"]);
  });
});

describe("deployment notes", () => {
  it("accepts text with an https link and a known kind", () => {
    expect(validateNote({ text: "  verified by QA ", kind: "verification", url: "https://qa.acme.com/run/9" })).toEqual({ ok: true, value: { kind: "verification", text: "verified by QA", url: "https://qa.acme.com/run/9" } });
    expect(validateNote({ text: "fine" })).toMatchObject({ ok: true, value: { kind: "note", url: null } });
  });
  it("refuses credentials, non-https or credentialed links, unknown kinds and empty text", () => {
    expect(validateNote({ text: "key AKIAABCDEFGHIJKLMNOP" })).toMatchObject({ ok: false });
    expect(validateNote({ text: "x", url: "http://acme.com" })).toMatchObject({ ok: false });
    expect(validateNote({ text: "x", url: "https://u:p@acme.com" })).toMatchObject({ ok: false });
    expect(validateNote({ text: "x", kind: "rumour" })).toMatchObject({ ok: false });
    expect(validateNote({ text: "   " })).toMatchObject({ ok: false });
    expect(validateNote({ text: "x".repeat(2001) })).toMatchObject({ ok: false });
  });
  it("ignores malformed stored notes", () => {
    expect(readNotes([{ id: "a", kind: "note", text: "t", at: "2026" }, { id: "b", kind: "bogus", text: "t", at: "2026" }, null])).toHaveLength(1);
  });
});

describe("applying a change", () => {
  const meta = { id: "n2", at: new Date("2026-12-01T12:00:00Z"), apiKeyId: "k", userId: null };
  it("needs at least one thing to do and refuses unknown fields", () => {
    expect(parseAnnotationChange({})).toMatchObject({ ok: false });
    expect(parseAnnotationChange({ addTags: ["a"], tags: ["b"] })).toMatchObject({ ok: false });
  });
  it("removes, adds and appends without rewriting earlier notes", () => {
    const change = parseAnnotationChange({ addTags: ["b"], removeTags: ["a", "missing"], note: { text: "rolled back: 5xx spike", kind: "rollback_reason" } });
    if (!change.ok) throw new Error("parse");
    const out = applyAnnotationChange({ tags: ["a", "c"], annotations: [{ id: "n1", kind: "note", text: "first", url: null, at: "x", apiKeyId: null, userId: "u" }] }, change.value, meta);
    expect(out).toMatchObject({ ok: true, value: { tags: ["c", "b"], notes: [{ id: "n1", text: "first" }, { id: "n2", kind: "rollback_reason", at: "2026-12-01T12:00:00.000Z" }] } });
  });
  it("caps notes", () => {
    const full = Array.from({ length: MAX_NOTES }, (_, i) => ({ id: `n${i}`, kind: "note", text: "t", url: null, at: "x", apiKeyId: null, userId: null }));
    const change = parseAnnotationChange({ note: { text: "one more" } });
    if (!change.ok) throw new Error("parse");
    expect(applyAnnotationChange({ tags: [], annotations: full }, change.value, meta)).toMatchObject({ ok: false });
  });
});
