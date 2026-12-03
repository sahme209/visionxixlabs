import { describe, expect, it } from "vitest";
import { globToRegExp, ownersForPath, parseCodeOwners } from "../codeOwners";

describe("Forgejo CODEOWNERS (regular expressions)", () => {
  const file = parseCodeOwners([
    "# comment",
    ".*\\.swift @ios-lead",
    "backend/.* @acme/backend @Lee",
    "!docs/.* @reviewer",
    "[bad @nobody",
    "README.md",
  ].join("\n"), "forgejo");

  it("adds the owners of every matching line", () => {
    expect(ownersForPath(file, "backend/api/Thing.swift")).toEqual(["ios-lead", "acme/backend", "lee", "reviewer"]);
  });

  it("anchors patterns to the whole path", () => {
    expect(ownersForPath(file, "x/backend/a.ts")).toEqual(["reviewer"]);
  });

  it("treats ! as files that don't match", () => {
    expect(ownersForPath(file, "docs/intro.md")).toEqual([]);
  });

  it("skips bad patterns and lines without owners", () => {
    expect(file.rules).toHaveLength(3);
    expect(file.skippedLines).toEqual([5, 6]);
  });
});

describe("GitHub CODEOWNERS (globs, last match wins)", () => {
  const file = parseCodeOwners([
    "* @default",
    "*.js @js-owner",
    "/docs/ @docs",
    "apps/ @apps",
    "**/logs @logs",
    "src/*.ts @ts",
  ].join("\n"), "github");

  it("uses the last matching line only", () => {
    expect(ownersForPath(file, "lib/a.js")).toEqual(["js-owner"]);
    expect(ownersForPath(file, "README.md")).toEqual(["default"]);
    expect(ownersForPath(file, "docs/a/b.md")).toEqual(["docs"]);
    expect(ownersForPath(file, "nested/docs/a.md")).toEqual(["default"]);
    expect(ownersForPath(file, "x/apps/web/page.tsx")).toEqual(["apps"]);
    expect(ownersForPath(file, "deep/a/logs/today.txt")).toEqual(["logs"]);
    expect(ownersForPath(file, "src/a.ts")).toEqual(["ts"]);
    expect(ownersForPath(file, "src/sub/a.ts")).toEqual(["default"]);
  });

  it("refuses negation, which GitHub doesn't support", () => {
    expect(globToRegExp("!foo")).toBeNull();
  });
});
