import { describe, expect, it } from "vitest";
import { buildFiltersOf, buildSkip, describeBuildFilters, filterPatternOk, hasSkipWord, NO_BUILD_FILTERS, pathMatches, pushFiles, pushMessage, validateBuildFilters } from "@/lib/hosting/hostingBuildFilters";

const push = (files: string[][], extra: Record<string, unknown> = {}) => ({ commits: files.map((f) => ({ added: [], removed: [], modified: f })), head_commit: { message: "Update" }, ...extra });

describe("build filter patterns", () => {
  it("accepts repository paths and globs", () => {
    for (const p of ["docs/**", "**/*.md", "apps/web", "./packages/ui/", "README.md", "src/*.test.ts"]) expect(filterPatternOk(p)).toBe(true);
  });
  it("refuses climbing, empty folders and odd characters", () => {
    for (const p of ["../x", "a/./b", "a//b", "a/***", "a;b", "", 5, "x".repeat(121)]) expect(filterPatternOk(p)).toBe(false);
  });
  it("matches * inside one folder, ** across folders and a plain folder name as everything in it", () => {
    expect(pathMatches(["docs/*"], "docs/a.md")).toBe(true);
    expect(pathMatches(["docs/*"], "docs/x/a.md")).toBe(false);
    expect(pathMatches(["docs/**"], "docs/x/a.md")).toBe(true);
    expect(pathMatches(["**/*.md"], "README.md")).toBe(true);
    expect(pathMatches(["**/*.md"], "a/b/c.md")).toBe(true);
    expect(pathMatches(["**/*.md"], "a/b/c.mdx")).toBe(false);
    expect(pathMatches(["apps/web"], "apps/web/page.tsx")).toBe(true);
    expect(pathMatches(["apps/web"], "apps/website/page.tsx")).toBe(false);
    expect(pathMatches(["apps/web/"], "apps/web/x")).toBe(true);
    expect(pathMatches(["a.b"], "aXb")).toBe(false);
  });
});

describe("validateBuildFilters", () => {
  it("trims, drops blanks and duplicates", () => {
    expect(validateBuildFilters({ include: [" apps/web ", "", "apps/web"], ignore: ["./docs/**"] })).toEqual({ ok: true, value: { include: ["apps/web"], ignore: ["docs/**"] } });
    expect(validateBuildFilters({})).toEqual({ ok: true, value: NO_BUILD_FILTERS });
  });
  it("refuses bad input", () => {
    expect(validateBuildFilters(null)).toEqual({ ok: false, error: "build_filter_invalid" });
    expect(validateBuildFilters({ include: "apps" })).toEqual({ ok: false, error: "build_filter_invalid" });
    expect(validateBuildFilters({ ignore: ["../x"] })).toEqual({ ok: false, error: "build_filter_invalid" });
    expect(validateBuildFilters({ include: Array.from({ length: 21 }, (_, i) => `p${i}`) })).toEqual({ ok: false, error: "too_many_build_filters" });
  });
  it("refuses an ignore that covers every file", () => {
    for (const p of ["**", "*", "**/", "*/**", "**/**"]) expect(validateBuildFilters({ ignore: [p] })).toEqual({ ok: false, error: "build_filter_ignores_everything" });
    expect(validateBuildFilters({ include: ["**"] }).ok).toBe(true);
  });
  it("reads only valid saved patterns", () => {
    expect(buildFiltersOf({ buildFilters: { include: ["apps/web", "../x"], ignore: "docs" } })).toEqual({ include: ["apps/web"], ignore: [] });
    expect(buildFiltersOf(null)).toEqual(NO_BUILD_FILTERS);
    expect(buildFiltersOf({ redirects: [] })).toEqual(NO_BUILD_FILTERS);
  });
});

describe("push contents", () => {
  it("lists changed files across commits", () => {
    expect(pushFiles({ commits: [{ added: ["a"], removed: ["b"], modified: [] }, { added: [], removed: [], modified: ["c"] }] })).toEqual(["a", "b", "c"]);
  });
  it("gives null when GitHub's list is incomplete", () => {
    expect(pushFiles(push([["a"]], { forced: true }))).toBeNull();
    expect(pushFiles(push([["a"]], { created: true }))).toBeNull();
    expect(pushFiles({ commits: [] })).toBeNull();
    expect(pushFiles(push(Array.from({ length: 20 }, () => ["a"])))).toBeNull();
    expect(pushFiles({ commits: [{ added: ["a"] }] })).toBeNull();
    expect(pushFiles(null)).toBeNull();
  });
  it("reads the head commit message and skip words in any case", () => {
    expect(pushMessage({ head_commit: { message: "Fix [Skip Deploy]" } })).toBe("Fix [Skip Deploy]");
    expect(pushMessage({ head_commit: null })).toBe("");
    expect(hasSkipWord("Fix [Skip Deploy]")).toBe(true);
    expect(hasSkipWord("docs [v19 skip]")).toBe(true);
    expect(hasSkipWord("skip deploy")).toBe(false);
  });
});

describe("buildSkip", () => {
  const f = (include: string[] = [], ignore: string[] = []) => ({ include, ignore });
  it("builds every push without filters", () => {
    expect(buildSkip({ files: ["anything"], message: "", filters: f(), rootDirectory: "" })).toBeNull();
  });
  it("a skip word wins, even when files are unknown", () => {
    expect(buildSkip({ files: null, message: "x [skip deploy]", filters: f(), rootDirectory: "" })).toBe("skip_word");
  });
  it("unknown files build", () => {
    expect(buildSkip({ files: null, message: "", filters: f(["apps/web"]), rootDirectory: "apps/web" })).toBeNull();
  });
  it("skips pushes that changed only ignored paths", () => {
    expect(buildSkip({ files: ["docs/a.md", "README.md"], message: "", filters: f([], ["docs/**", "**/*.md"]), rootDirectory: "" })).toBe("only_ignored");
    expect(buildSkip({ files: ["docs/a.md", "src/x.ts"], message: "", filters: f([], ["docs/**"]), rootDirectory: "" })).toBeNull();
  });
  it("watched paths replace the root-directory rule", () => {
    expect(buildSkip({ files: ["packages/ui/b.ts"], message: "", filters: f(["apps/web", "packages/ui"]), rootDirectory: "apps/web" })).toBeNull();
    expect(buildSkip({ files: ["package.json"], message: "", filters: f(["apps/web"]), rootDirectory: "apps/web" })).toBe("not_watched");
    expect(buildSkip({ files: ["apps/web/README.md"], message: "", filters: f(["apps/web"], ["**/*.md"]), rootDirectory: "" })).toBe("only_ignored");
  });
  it("without watched paths, the root directory decides after ignores; top-level files count", () => {
    expect(buildSkip({ files: ["apps/api/x.ts"], message: "", filters: f(), rootDirectory: "apps/web" })).toBe("outside_root");
    expect(buildSkip({ files: ["apps/api/x.ts", "package-lock.json"], message: "", filters: f(), rootDirectory: "./apps/web/" })).toBeNull();
    expect(buildSkip({ files: ["apps/web/a.ts"], message: "", filters: f(), rootDirectory: "apps/web" })).toBeNull();
    expect(buildSkip({ files: ["apps/web/a.md", "apps/api/x.ts"], message: "", filters: f([], ["**/*.md"]), rootDirectory: "apps/web" })).toBe("outside_root");
  });
  it("describes the setting", () => {
    expect(describeBuildFilters(NO_BUILD_FILTERS)).toMatch(/every push builds/);
    expect(describeBuildFilters(f(["apps/web"], ["docs/**"]))).toBe("builds only when apps/web change; ignores changes to docs/**");
  });
});
