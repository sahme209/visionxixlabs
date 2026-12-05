import { describe, expect, it } from "vitest";
import { FOUNDER_PAGES, activePage, commandResults, pageForKey } from "../navigation";

describe("founder navigation", () => {
  it("lists every page once with unique keyboard letters", () => {
    expect(new Set(FOUNDER_PAGES.map((p) => p.href)).size).toBe(FOUNDER_PAGES.length);
    const keys = FOUNDER_PAGES.flatMap((p) => (p.key ? [p.key] : []));
    expect(new Set(keys).size).toBe(keys.length);
    expect(pageForKey("W")?.href).toBe("/founder/workspaces");
    expect(pageForKey("z")).toBeNull();
  });
  it("finds the open page by the longest matching path", () => {
    expect(activePage("/founder")?.label).toBe("Company today");
    expect(activePage("/founder/workspaces/org_123?x=1")?.label).toBe("Workspaces");
    expect(activePage("/founder/plan/")?.label).toBe("Growth model");
    expect(activePage("/control")).toBeNull();
  });
  it("matches pages on any word and puts label matches first", () => {
    expect(commandResults("").length).toBeGreaterThan(5);
    expect(commandResults("money")[0].label).toBe("Money by month");
    expect(commandResults("forecast").map((c) => c.label)).toContain("Growth model");
    expect(commandResults("nothing matches this")).toEqual([]);
  });
  it("offers a workspace search first for an email or an id with digits", () => {
    const byEmail = commandResults("dana@acme.test");
    expect(byEmail[0]).toMatchObject({ kind: "search", href: "/founder/workspaces?q=dana%40acme.test" });
    expect(commandResults("org_8f2c1a")[0].kind).toBe("search");
    const word = commandResults("support");
    expect(word[0].label).toBe("Support");
    expect(word.at(-1)?.kind).toBe("search");
  });
});
