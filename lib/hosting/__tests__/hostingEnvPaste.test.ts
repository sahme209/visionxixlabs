import { describe, expect, it } from "vitest";
import { looksSecret, parseEnvPaste, planPaste, problemText } from "../hostingEnvPaste";

describe("parseEnvPaste", () => {
  it("reads plain, quoted, exported and commented lines", () => {
    const p = parseEnvPaste([
      "# comment",
      "",
      "API_URL=https://api.example.com # the api",
      "export GREETING=\"hello\\nworld\"",
      "LITERAL='a\\nb # kept'",
      "EMPTY=",
      "  SPACED = value  ",
    ].join("\r\n"));
    expect(p.problems).toEqual([]);
    expect(Object.fromEntries(p.entries.map((e) => [e.key, e.value]))).toEqual({
      API_URL: "https://api.example.com",
      GREETING: "hello\nworld",
      LITERAL: "a\\nb # kept",
      EMPTY: "",
      SPACED: "value",
    });
    expect(p.entries.find((e) => e.key === "API_URL")?.line).toBe(3);
  });

  it("refuses bad lines with their line number and keeps the last duplicate", () => {
    const p = parseEnvPaste("just text\n1BAD=x\nPORT=3000\nV19_APP=x\nQ=\"open\nA=1\nA=2");
    expect(p.problems.map((x) => [x.line, x.problem])).toEqual([
      [1, "no_equals"], [2, "name_invalid"], [3, "name_reserved"], [4, "name_reserved"], [5, "quote_unclosed"],
    ]);
    expect(p.entries).toEqual([{ key: "A", value: "2", line: 7 }]);
    expect(p.duplicates).toEqual(["A"]);
    expect(problemText(p.problems[2])).toBe("Line 3 (PORT) sets a name V19 sets itself, so it is skipped.");
  });

  it("refuses values over the limit", () => {
    const p = parseEnvPaste(`BIG=${"x".repeat(4097)}`);
    expect(p.problems[0].problem).toBe("value_too_long");
  });
});

describe("looksSecret", () => {
  it("catches credentials by name or shape", () => {
    expect(looksSecret("STRIPE_SECRET", "x")).toBe(true);
    expect(looksSecret("DATABASE_URL", "x")).toBe(true);
    expect(looksSecret("SOME_URL", "postgres://u:p@host/db")).toBe(true);
    expect(looksSecret("PLAIN", "sk_live_abc")).toBe(true);
    expect(looksSecret("API_URL", "https://api.example.com")).toBe(false);
  });
});

describe("planPaste", () => {
  const parsed = parseEnvPaste("API_URL=https://new\nTHEME=dark\nSAME=1\nSTRIPE_SECRET=sk_live_x");
  it("says what saving does, holding credentials back", () => {
    const plan = planPaste(parsed, { API_URL: "https://old", SAME: "1" }, { limit: 100, scopeName: "Staging" });
    expect(plan.rows.map((r) => [r.key, r.change, r.keep])).toEqual([
      ["STRIPE_SECRET", "new", false], ["THEME", "new", true], ["API_URL", "changed", true], ["SAME", "same", true],
    ]);
    expect(plan.counts).toEqual({ new: 1, changed: 1, same: 1, heldBack: 1 });
    expect(plan.merged).toEqual({ API_URL: "https://new", SAME: "1", THEME: "dark" });
    expect(plan.summary).toBe("Saving adds 1 variable and changes 1 for Staging; 1 already match. They apply from the next deploy.");
  });
  it("keeps a credential-looking value only when the person chooses", () => {
    const plan = planPaste(parsed, {}, { limit: 100, scopeName: "All environments", keepPlain: new Set(["STRIPE_SECRET"]) });
    expect(plan.counts.heldBack).toBe(0);
    expect(plan.merged?.STRIPE_SECRET).toBe("sk_live_x");
  });
  it("refuses to go over the limit and says so", () => {
    const plan = planPaste(parsed, { A: "1", B: "2" }, { limit: 4, scopeName: "Staging" });
    expect(plan.overLimit).toBe(true);
    expect(plan.merged).toBeNull();
    expect(plan.summary).toMatch(/the most is 4/);
  });
  it("says when nothing would change", () => {
    expect(planPaste(parseEnvPaste("SAME=1"), { SAME: "1" }, { limit: 100, scopeName: "Staging" }).summary).toBe("Staging already has every one of these. Nothing to save.");
    expect(planPaste(parseEnvPaste(""), {}, { limit: 100, scopeName: "Staging" }).summary).toMatch(/^Nothing to add yet/);
  });
});
