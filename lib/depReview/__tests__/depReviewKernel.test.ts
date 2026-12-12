import { describe, expect, it } from "vitest";

import { compareVersions, depCandidates, depPolicyFromTags, parseLockfile, reviewDependencies } from "../depReviewKernel";

const npmLock = (pkgs: Record<string, Record<string, unknown>>, direct: Record<string, string> = {}) => JSON.stringify({
  name: "app", lockfileVersion: 3,
  packages: { "": { name: "app", dependencies: direct }, ...Object.fromEntries(Object.entries(pkgs).map(([k, v]) => [`node_modules/${k}`, v])) },
});
const reg = (name: string, version: string, extra: Record<string, unknown> = {}) => ({ version, resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, integrity: `sha512-${name}${version}`, ...extra });

describe("dependency change review", () => {
  it("picks lockfiles, read ones first, and leaves tests out", () => {
    const files = [{ path: "yarn.lock" }, { path: "web/package-lock.json" }, { path: "src/app.ts" }, { path: "__tests__/fixtures/package-lock.json" }, { path: "Cargo.lock" }];
    expect(depCandidates(files).map((f) => f.path)).toEqual(["Cargo.lock", "web/package-lock.json", "yarn.lock"]);
  });

  it("compares versions numerically and puts pre-releases first", () => {
    expect(compareVersions("1.10.0", "1.9.3")).toBe(1);
    expect(compareVersions("v2.0.0", "2.0.0")).toBe(0);
    expect(compareVersions("2.0.0-rc.1", "2.0.0")).toBe(-1);
  });

  it("names a new direct package, a major upgrade and a downgrade, and stays quiet on a patch", () => {
    const before = npmLock({ next: reg("next", "15.2.0"), zod: reg("zod", "3.23.0"), ms: reg("ms", "2.1.3"), lodash: reg("lodash", "4.17.21") }, { next: "^15", lodash: "^4" });
    const after = npmLock({ next: reg("next", "16.0.1"), zod: reg("zod", "3.23.8"), ms: reg("ms", "2.1.2"), lodash: reg("lodash", "4.17.21"), "left-pad": reg("left-pad", "1.3.0") }, { next: "^16", lodash: "^4", "left-pad": "^1" });
    const r = reviewDependencies({ files: [{ path: "package-lock.json", before, after }] })!;
    expect(r.verdict).toBe("look");
    expect(r.findings.map((f) => `${f.rule}:${f.name}`).sort()).toEqual(["downgrade:ms", "major-bump:next", "new-direct:left-pad"]);
    expect(r.counts).toMatchObject({ added: 1, upgraded: 2, downgraded: 1, majors: 1, block: 0 });
    expect(r.changes[0]).toMatchObject({ name: "left-pad", change: "added", direct: true });
    expect(r.sentence).toContain("1 new package, 2 upgraded (1 to a new major version), 1 downgraded");
  });

  it("says stop when the same version has different bytes", () => {
    const before = npmLock({ "event-stream": reg("event-stream", "3.3.6") });
    const after = npmLock({ "event-stream": reg("event-stream", "3.3.6", { integrity: "sha512-tampered" }) });
    const r = reviewDependencies({ files: [{ path: "package-lock.json", before, after }] })!;
    expect(r.verdict).toBe("stop");
    expect(r.findings[0]).toMatchObject({ rule: "checksum-changed", action: "block", name: "event-stream", to: "3.3.6" });
    expect(r.sentence).toContain("The policy says stop: same version, different bytes: event-stream 3.3.6");
  });

  it("flags a package that starts coming from Git, a web address or another registry, and new install scripts", () => {
    const before = npmLock({ a: reg("a", "1.0.0"), b: reg("b", "1.0.0"), c: reg("c", "1.0.0") });
    const after = npmLock({
      a: { version: "1.0.1", resolved: "git+ssh://git@github.com/x/a.git#abc123" },
      b: { version: "1.0.0", resolved: "https://evil.example.com/b.tgz" },
      c: { version: "1.0.0", resolved: "https://npm.corp.example/c/-/c-1.0.0.tgz", integrity: "sha512-c1.0.0" },
      d: { ...reg("d", "2.0.0"), hasInstallScript: true },
    });
    const r = reviewDependencies({ files: [{ path: "package-lock.json", before, after }] })!;
    expect(r.findings.map((f) => `${f.rule}:${f.name}`).sort()).toEqual(["git-source:a", "install-script:d", "other-registry:c", "url-source:b"]);
    // A registry the environment lists is not news.
    const listed = reviewDependencies({ files: [{ path: "package-lock.json", before, after }], tags: ["dep-registry:npm.corp.example", "dep-off:install-script"] })!;
    expect(listed.findings.map((f) => f.rule).sort()).toEqual(["git-source", "url-source"]);
    expect(listed.policy).toMatchObject({ off: ["install-script"], registries: ["npm.corp.example"] });
  });

  it("does not repeat what was already true at the live commit", () => {
    const lock = npmLock({ a: { version: "1.0.0", resolved: "git+https://github.com/x/a.git#abc" }, d: { ...reg("d", "2.0.0"), hasInstallScript: true } });
    const r = reviewDependencies({ files: [{ path: "package-lock.json", before: lock, after: lock }] })!;
    expect(r.verdict).toBe("routine");
    expect(r.findings).toEqual([]);
    expect(r.sentence).toBe("The lockfiles changed but no package version did.");
  });

  it("reads Cargo.lock, skipping the repository's own crates, and catches a moved checksum", () => {
    const crate = (name: string, version: string, sum: string, source = "registry+https://github.com/rust-lang/crates.io-index") => `[[package]]\nname = "${name}"\nversion = "${version}"\nsource = "${source}"\nchecksum = "${sum}"\n`;
    const own = `[[package]]\nname = "app"\nversion = "0.1.0"\n`;
    const before = `version = 3\n\n${own}\n${crate("serde", "1.0.200", "aaa")}\n${crate("rand", "0.8.5", "bbb")}`;
    const after = `version = 3\n\n${own}\n${crate("serde", "1.0.200", "zzz")}\n${crate("rand", "0.9.0", "ccc")}\n${crate("tokio", "1.40.0", "ddd", "git+https://github.com/x/tokio?rev=1#1")}`;
    const parsed = parseLockfile("cargo", after);
    expect("packages" in parsed && parsed.packages.map((p) => p.name)).toEqual(["serde", "rand", "tokio"]);
    const r = reviewDependencies({ files: [{ path: "Cargo.lock", before, after }] })!;
    expect(r.verdict).toBe("stop");
    expect(r.findings.map((f) => `${f.rule}:${f.name}`)).toEqual(["checksum-changed:serde", "git-source:tokio"]);
    expect(r.counts).toMatchObject({ majors: 1, added: 1, upgraded: 1 });
  });

  it("reads go.mod require blocks, indirect markers and replace lines", () => {
    const before = "module x\n\ngo 1.22\n\nrequire (\n\tgithub.com/a/b v1.2.0\n\tgolang.org/x/net v0.20.0 // indirect\n)\n";
    const after = "module x\n\ngo 1.22\n\nrequire (\n\tgithub.com/a/b v2.0.0\n\tgolang.org/x/net v0.21.0 // indirect\n)\n\nreplace github.com/a/b => ../b\n";
    const r = reviewDependencies({ files: [{ path: "go.mod", before, after }] })!;
    expect(r.findings.map((f) => `${f.rule}:${f.name}`).sort()).toEqual(["file-source:github.com/a/b", "major-bump:github.com/a/b"]);
    expect(r.changes.find((c) => c.name === "golang.org/x/net")).toMatchObject({ direct: false, change: "upgraded" });
  });

  it("reads requirements.txt pins and Git lines", () => {
    const r = reviewDependencies({ files: [{ path: "requirements.txt", before: "Django==4.2.11\nrequests==2.31.0\n", after: "django==5.0.3 --hash=sha256:" + "a".repeat(64) + "\nrequests==2.31.0\ngit+https://github.com/x/lib.git@abc#egg=lib\n" }] })!;
    expect(r.findings.map((f) => `${f.rule}:${f.name}`).sort()).toEqual(["git-source:lib", "major-bump:django", "new-direct:lib"]);
  });

  it("never treats a file it could not read as harmless", () => {
    const r = reviewDependencies({ files: [{ path: "package-lock.json", before: null, after: null, unreadable: "GitHub did not answer in time for this file." }, { path: "pnpm-lock.yaml", before: null, after: null }] })!;
    expect(r.verdict).toBe("not_checked");
    expect(r.files.map((f) => f.note)).toEqual(["GitHub did not answer in time for this file.", "V19 does not read this kind of lockfile yet; check its changes by hand."]);
    const broken = reviewDependencies({ files: [{ path: "package-lock.json", before: "{}", after: "{not json" }] })!;
    expect(broken.verdict).toBe("not_checked");
    expect(broken.sentence).not.toMatch(/safe/i);
  });

  it("reads environment tags as policy", () => {
    const p = depPolicyFromTags(["dep-block:major-bump", "dep-off:new-direct", "dep-warn:nonsense", "dep-registry:Pkgs.Corp.Example"]);
    expect(p.actions["major-bump"]).toBe("block");
    expect(p.off).toEqual(["new-direct"]);
    expect(p.changed).toEqual([{ rule: "major-bump", action: "block" }]);
    expect(p.registries).toEqual(["pkgs.corp.example"]);
  });

  it("reads this repository's own lockfile without error", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync("package-lock.json", "utf8");
    const parsed = parseLockfile("npm", text);
    expect("packages" in parsed && parsed.packages.length).toBeGreaterThan(100);
    const r = reviewDependencies({ files: [{ path: "package-lock.json", before: text, after: text }] })!;
    expect(r.verdict).toBe("routine");
  });
});
