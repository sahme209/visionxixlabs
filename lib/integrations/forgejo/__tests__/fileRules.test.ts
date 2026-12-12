import { describe, expect, it } from "vitest";
import {
  combineFileRules, fileRuleFindings, fileRulesFromTags, fileRulesLine, normalizeExtension, normalizePathPattern,
  parseFileRuleInput, sameFileRules, UNREADABLE_FILES, withFileRuleTags, type ChangedFileFacts, type FileRuleSettings,
} from "../fileRules";
import { decideMergeCheck, type MergeCheckInput, type MergeCheckRule } from "../mergeCheck";
import { mergePlanFor, requirementsFor } from "../mergeRequirements";
import { createForgejoMergeCheckClient, evaluatePull } from "../forgejoMergeCheckClient";

const HEAD = "b".repeat(40);
const OFF: FileRuleSettings = { paths: [], extensions: [], maxFileKb: null };

function rule(extra: Partial<MergeCheckRule> = {}): MergeCheckRule {
  return { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], ...extra };
}

function input(extra: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main", headSha: HEAD, authorLogin: "dana", title: "Retry charges", body: "", labels: [],
    reviews: [{ reviewerLogin: "sam", state: "APPROVED", commitId: HEAD, dismissed: false }], statuses: [], rules: [rule()],
    contributors: { complete: true, logins: ["dana"] },
    ...extra,
  };
}

function file(path: string, extra: Partial<ChangedFileFacts> = {}): ChangedFileFacts {
  return { path, previousPath: null, status: "modified", size: 100, ...extra };
}

const strict: FileRuleSettings = { paths: ["infra/prod/", ".github/workflows/"], extensions: ["exe"], maxFileKb: 1024 };

describe("file rules: tags and input", () => {
  it("accepts glob paths and refuses ones that match everything or climb out", () => {
    expect(normalizePathPattern(" infra/prod/ ")).toBe("infra/prod/");
    expect(normalizePathPattern("**/*.pem")).toBe("**/*.pem");
    expect(normalizePathPattern("*")).toBeNull();
    expect(normalizePathPattern("/**")).toBeNull();
    expect(normalizePathPattern("**/")).toBeNull();
    expect(normalizePathPattern("../secrets")).toBeNull();
    expect(normalizePathPattern("has space")).toBeNull();
    expect(normalizePathPattern("!keep")).toBeNull();
    expect(normalizePathPattern("a".repeat(81))).toBeNull();
  });

  it("cleans extensions", () => {
    expect(normalizeExtension(".EXE")).toBe("exe");
    expect(normalizeExtension("*.tar.gz")).toBe("tar.gz");
    expect(normalizeExtension("a.b.c")).toBeNull();
    expect(normalizeExtension("")).toBeNull();
  });

  it("reads tags, ignoring malformed ones, keeping the smallest size", () => {
    expect(fileRulesFromTags(["prod", "merge:path-block:infra/prod/", "merge:path-block:*", "merge:ext-block:EXE", "merge:max-file-kb:2048", "merge:max-file-kb:512", "merge:max-file-kb:0", "merge:max-file-kb:999999"]))
      .toEqual({ paths: ["infra/prod/"], extensions: ["exe"], maxFileKb: 512 });
    expect(fileRulesFromTags([])).toEqual(OFF);
  });

  it("checks what a person asked for", () => {
    expect(parseFileRuleInput({ paths: ["infra/prod/", "infra/prod/"], extensions: [".exe"], maxFileKb: 5120 })).toEqual({ ok: true, settings: { paths: ["infra/prod/"], extensions: ["exe"], maxFileKb: 5120 } });
    expect(parseFileRuleInput({ paths: [], extensions: [], maxFileKb: null })).toEqual({ ok: true, settings: OFF });
    expect(parseFileRuleInput({ paths: ["**"], extensions: [], maxFileKb: null })).toEqual({ ok: false, error: "path_invalid" });
    expect(parseFileRuleInput({ paths: Array.from({ length: 11 }, (_, i) => `dir${i}/`), extensions: [], maxFileKb: null })).toEqual({ ok: false, error: "too_many_paths" });
    expect(parseFileRuleInput({ paths: [], extensions: ["bad ext"], maxFileKb: null })).toEqual({ ok: false, error: "extension_invalid" });
    expect(parseFileRuleInput({ paths: [], extensions: Array.from({ length: 11 }, (_, i) => `e${i}`), maxFileKb: null })).toEqual({ ok: false, error: "too_many_extensions" });
    expect(parseFileRuleInput({ paths: [], extensions: [], maxFileKb: 0 })).toEqual({ ok: false, error: "size_invalid" });
    expect(parseFileRuleInput({ paths: [], extensions: [], maxFileKb: 1.5 })).toEqual({ ok: false, error: "size_invalid" });
    expect(parseFileRuleInput({ paths: "infra/", extensions: [], maxFileKb: null })).toEqual({ ok: false, error: "path_invalid" });
  });

  it("replaces only the file rule tags, and the tags read back the same", () => {
    const tags = withFileRuleTags(["prod", "merge:approvals:2", "merge:path-block:old/"], strict);
    expect(tags).toEqual(["prod", "merge:approvals:2", "merge:path-block:infra/prod/", "merge:path-block:.github/workflows/", "merge:ext-block:exe", "merge:max-file-kb:1024"]);
    expect(sameFileRules(fileRulesFromTags(tags), { ...strict, paths: [...strict.paths].sort() })).toBe(true);
    expect(withFileRuleTags(tags, OFF)).toEqual(["prod", "merge:approvals:2"]);
  });

  it("combines environments to the strictest", () => {
    expect(combineFileRules([{ paths: ["a/"], extensions: ["exe"], maxFileKb: 2048 }, { paths: ["b/", "a/"], extensions: [], maxFileKb: 512 }, OFF]))
      .toEqual({ paths: ["a/", "b/"], extensions: ["exe"], maxFileKb: 512 });
  });

  it("says the rules in one line", () => {
    expect(fileRulesLine(OFF)).toBe("Off");
    expect(fileRulesLine(strict)).toBe("2 protected paths · no .exe · files up to 1 MB");
    expect(fileRulesLine({ paths: ["a/"], extensions: [], maxFileKb: 300 })).toBe("1 protected path · files up to 300 KB");
  });
});

describe("file rule findings", () => {
  it("finds protected paths, including renames out of one and deletions", () => {
    const findings = fileRuleFindings([
      file("infra/prod/main.tf"),
      file("docs/a.md", { previousPath: ".github/workflows/ci.yml", status: "renamed" }),
      file("infra/prod/old.tf", { status: "deleted", size: null }),
      file("infra/staging/main.tf"),
    ], strict);
    expect(findings.protectedPaths).toEqual(["infra/prod/main.tf", "docs/a.md", "infra/prod/old.tf"]);
  });

  it("blocks adding a file type but not deleting one", () => {
    const findings = fileRuleFindings([file("bin/tool.EXE"), file("old.exe", { status: "deleted", size: null }), file(".exe"), file("exe")], strict);
    expect(findings.blockedTypes).toEqual(["bin/tool.EXE"]);
  });

  it("names files over the limit, and notices a missing size", () => {
    const findings = fileRuleFindings([file("big.bin", { size: 3 * 1024 * 1024 }), file("ok.bin", { size: 1024 * 1024 }), file("unknown", { size: null })], strict);
    expect(findings.tooLarge).toEqual(["big.bin (3.0 MB)"]);
    expect(findings.sizeMissing).toBe(true);
    expect(fileRuleFindings([file("x", { size: null })], { ...strict, maxFileKb: null }).sizeMissing).toBe(false);
  });
});

describe("decideMergeCheck with file rules", () => {
  const fileRule = rule({ fileRules: strict });

  it("passes when every changed file follows the rules", () => {
    expect(decideMergeCheck(input({ rules: [fileRule], files: { complete: true, files: [file("src/a.ts")] } })).state).toBe("success");
  });

  it("fails, naming the files", () => {
    const verdict = decideMergeCheck(input({ rules: [fileRule], files: { complete: true, files: [file("infra/prod/main.tf"), file("a.exe"), file("big.bin", { size: 2 * 1024 * 1024 })] } }));
    expect(verdict.state).toBe("failure");
    expect(verdict.reasons).toEqual(["file_path_protected", "file_type_blocked", "file_too_large"]);
    expect(verdict.filesProtected).toEqual(["infra/prod/main.tf"]);
    expect(verdict.filesBlockedType).toEqual(["a.exe"]);
    expect(verdict.filesTooLarge).toEqual(["big.bin (2.0 MB)"]);
    expect(verdict.description).toContain("changes a protected path (infra/prod/main.tf)");
    expect(verdict.description.length).toBeLessThanOrEqual(140);
  });

  it("says how many more files when several break a rule", () => {
    const verdict = decideMergeCheck(input({ rules: [fileRule], files: { complete: true, files: [file("infra/prod/a.tf"), file("infra/prod/b.tf")] } }));
    expect(verdict.description).toContain("infra/prod/a.tf and 1 more");
  });

  it("fails when the files can't be read, a size is missing, or nothing was read", () => {
    expect(decideMergeCheck(input({ rules: [fileRule], files: UNREADABLE_FILES })).reasons).toEqual(["files_unverifiable"]);
    expect(decideMergeCheck(input({ rules: [fileRule], files: { complete: true, files: [file("a", { size: null })] } })).reasons).toEqual(["files_unverifiable"]);
    expect(decideMergeCheck(input({ rules: [fileRule] })).reasons).toEqual(["files_unverifiable"]);
  });

  it("asks nothing of files when no rule has file rules, or the rules are off", () => {
    expect(decideMergeCheck(input()).state).toBe("success");
    expect(decideMergeCheck(input({ rules: [rule({ fileRules: OFF })] })).state).toBe("success");
  });

  it("joins every environment the branch deploys to", () => {
    const rules = [rule({ fileRules: { paths: [], extensions: ["zip"], maxFileKb: null } }), rule({ environmentName: "EU", fileRules: { paths: ["eu/"], extensions: [], maxFileKb: null } })];
    expect(decideMergeCheck(input({ rules, files: { complete: true, files: [file("eu/x"), file("a.zip")] } })).reasons).toEqual(["file_path_protected", "file_type_blocked"]);
  });
});

describe("checklist and merge plan", () => {
  const fileRule = rule({ fileRules: strict });
  const line = (files: ChangedFileFacts[] | null) => requirementsFor({
    rules: [fileRule],
    verdict: decideMergeCheck(input({ rules: [fileRule], files: files ? { complete: true, files } : UNREADABLE_FILES })),
    environments: ["Production"],
  }).find((item) => item.label === "Files");

  it("shows one Files line in each state", () => {
    expect(line([file("src/a.ts")])).toEqual({ label: "Files", state: "ok", detail: "Every changed file follows the file rules (2 protected paths · no .exe · files up to 1 MB)" });
    expect(line([file("a.exe")])).toEqual({ label: "Files", state: "failed", detail: "Breaks the file rules (2 protected paths · no .exe · files up to 1 MB). blocked type: a.exe" });
    expect(line(null)?.state).toBe("failed");
  });

  it("tells someone opening a pull request about the file rules", () => {
    expect(mergePlanFor([fileRule], "main").fileRules).toBe("2 protected paths · no .exe · files up to 1 MB");
    expect(mergePlanFor([rule()], "main").fileRules).toBeNull();
  });
});

describe("evaluatePull reads changed files only when a rule needs them", () => {
  const base = {
    listOpenPullRequests: async () => [],
    listReviews: async () => [{ reviewerLogin: "sam", state: "APPROVED", commitId: HEAD, dismissed: false }],
    readStatuses: async () => [],
    postStatus: async () => undefined,
  };
  const pull = { number: 7, title: "Retry charges", body: "", headSha: HEAD, targetBranch: "main", authorLogin: "dana", labels: [] } as never;

  it("asks for sizes only with a size limit", async () => {
    const calls: boolean[] = [];
    const client = { ...base, listChangedFileFacts: async (_n: number, _sha: string, sizes: boolean) => { calls.push(sizes); return { complete: true, files: [file("src/a.ts")] }; } };
    await evaluatePull(client as never, pull, [rule({ fileRules: { paths: ["infra/"], extensions: [], maxFileKb: null } })]);
    await evaluatePull(client as never, pull, [rule({ fileRules: strict })]);
    expect(calls).toEqual([false, true]);
  });

  it("fails closed without a reader and never reads without the rule", async () => {
    expect((await evaluatePull(base as never, pull, [rule({ fileRules: strict })])).verdict.reasons).toContain("files_unverifiable");
    let called = false;
    await evaluatePull({ ...base, listChangedFileFacts: async () => { called = true; return UNREADABLE_FILES; } } as never, pull, [rule()]);
    expect(called).toBe(false);
  });
});

describe("listChangedFileFacts", () => {
  const credential = { baseUrl: "https://code.example.test", token: "t" } as never;
  const DIR = "d".repeat(40);
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

  function server(routes: Record<string, unknown>) {
    const seen: string[] = [];
    const fetchImpl = (async (url: URL) => {
      const key = `${url.pathname}?${url.searchParams.get("page") ?? ""}`;
      seen.push(key);
      if (!(key in routes)) return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
      return json(routes[key]);
    }) as unknown as typeof fetch;
    return { client: createForgejoMergeCheckClient(credential, { owner: "acme", name: "shop" }, { fetchImpl }), seen };
  }

  const files = [
    { filename: "README.md", status: "deleted" },
    { filename: "big.bin", status: "added" },
    { filename: "infra/prod/a.tf", status: "renamed", previous_filename: "infra/a.tf" },
  ];
  const root = { tree: [{ path: "big.bin", type: "blob", size: 300000, sha: "1".repeat(40) }, { path: "infra", type: "tree", size: 0, sha: DIR }], truncated: false };
  const infra = { tree: [{ path: "prod", type: "tree", size: 0, sha: "e".repeat(40) }], truncated: false };
  const prod = { tree: [{ path: "a.tf", type: "blob", size: 12, sha: "2".repeat(40) }], truncated: false };

  it("reads statuses, earlier paths and sizes from folder trees", async () => {
    const { client, seen } = server({
      "/api/v1/repos/acme/shop/pulls/3/files?1": files,
      [`/api/v1/repos/acme/shop/git/trees/${HEAD}?1`]: root,
      [`/api/v1/repos/acme/shop/git/trees/${DIR}?1`]: infra,
      [`/api/v1/repos/acme/shop/git/trees/${"e".repeat(40)}?1`]: prod,
    });
    const evidence = await client.listChangedFileFacts(3, HEAD, true);
    expect(evidence).toEqual({ complete: true, files: [
      { path: "README.md", previousPath: null, status: "deleted", size: null },
      { path: "big.bin", previousPath: null, status: "added", size: 300000 },
      { path: "infra/prod/a.tf", previousPath: "infra/a.tf", status: "renamed", size: 12 },
    ] });
    // The root tree is read once, though two files live under it.
    expect(seen.filter((key) => key.includes(`/git/trees/${HEAD}`))).toHaveLength(1);
  });

  it("skips trees when no size is needed", async () => {
    const { client, seen } = server({ "/api/v1/repos/acme/shop/pulls/3/files?1": files });
    expect((await client.listChangedFileFacts(3, HEAD, false)).complete).toBe(true);
    expect(seen.some((key) => key.includes("/git/trees/"))).toBe(false);
  });

  it("comes back incomplete when a file isn't in the tree, a read fails, or the head isn't a commit", async () => {
    const missing = server({ "/api/v1/repos/acme/shop/pulls/3/files?1": files, [`/api/v1/repos/acme/shop/git/trees/${HEAD}?1`]: { tree: [], truncated: false } });
    expect((await missing.client.listChangedFileFacts(3, HEAD, true)).complete).toBe(false);
    const failing = server({ "/api/v1/repos/acme/shop/pulls/3/files?1": files });
    expect((await failing.client.listChangedFileFacts(3, HEAD, true)).complete).toBe(false);
    expect(await failing.client.listChangedFileFacts(3, "main", true)).toEqual(UNREADABLE_FILES);
  });
});
