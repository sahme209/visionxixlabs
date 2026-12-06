import { describe, expect, it } from "vitest";
import {
  assessRepoMove, compareCopies, lockedRepositories, migrateRequest, protectionRequest, pushMirrorRequest, rehearsalName, validTarget, workflowRunners,
  type MoveReadinessInput,
} from "../repoMove";

const input = (over: Partial<MoveReadinessInput> = {}): MoveReadinessInput => ({
  github: { fullName: "acme/app", private: true, archived: false, defaultBranch: "main", sizeKb: 4096, hasWiki: true, openIssuesAndPulls: 3, workflows: [{ path: ".github/workflows/ci.yml", runsOn: ["ubuntu-latest"] }], workflowsComplete: true },
  server: { connected: true, login: "dana", targetExists: false },
  v19: { deployRules: 2, locked: false },
  mode: "move",
  target: { owner: "dana", name: "app" },
  ...over,
});
const item = (r: ReturnType<typeof assessRepoMove>, id: string) => r.items.find((i) => i.id === id);

describe("assessRepoMove", () => {
  it("is ready to move a connected, unlocked repository with Linux CI and deploy rules", () => {
    const r = assessRepoMove(input());
    expect(r.canStart).toBe(true);
    expect(item(r, "ci")?.state).toBe("ready");
    expect(item(r, "rules")?.detail).toContain("2 deploy rules carried over");
    expect(item(r, "backup")?.detail).toContain("doesn't keep it");
    expect(item(r, "secrets")?.state).toBe("work");
    expect(item(r, "github")).toBeUndefined();
  });

  it("blocks without a server, on a taken name, an invalid name, or a locked repository in move mode", () => {
    expect(assessRepoMove(input({ server: { connected: false, login: null, targetExists: false } })).canStart).toBe(false);
    expect(item(assessRepoMove(input({ server: { connected: true, login: "dana", targetExists: true } })), "name")?.state).toBe("blocked");
    expect(item(assessRepoMove(input({ target: { owner: "dana", name: "app.git" } })), "name")?.state).toBe("blocked");
    const locked = assessRepoMove(input({ v19: { deployRules: 1, locked: true } }));
    expect(locked.canStart).toBe(false);
    expect(item(locked, "locked")?.detail).toContain("still rehearse");
  });

  it("lets a locked repository be rehearsed and promises nothing changes on GitHub", () => {
    const r = assessRepoMove(input({ mode: "rehearsal", v19: { deployRules: 0, locked: true }, target: { owner: "dana", name: "app-rehearsal-20261206" } }));
    expect(r.canStart).toBe(true);
    expect(item(r, "locked")).toBeUndefined();
    expect(item(r, "github")?.detail).toContain("Nothing on GitHub changes");
    expect(item(r, "rules")).toBeUndefined();
  });

  it("flags macOS/Windows runners, runner expressions, missing rules, large and archived repositories as needing a look, not blocking", () => {
    const r = assessRepoMove(input({
      github: { ...input().github, archived: true, sizeKb: 3 * 1024 * 1024, workflowsComplete: false, workflows: [{ path: ".github/workflows/mac.yml", runsOn: ["macos-14"] }, { path: ".github/workflows/ci.yml", runsOn: ["ubuntu-latest"] }] },
      v19: { deployRules: 0, locked: false },
    }));
    expect(r.canStart).toBe(true);
    expect(item(r, "ci")?.detail).toContain("1 of 2 workflows need macOS or Windows (mac.yml)");
    for (const id of ["archived", "size", "ci_more", "rules"]) expect(item(r, id)?.state).toBe("work");
    const expr = assessRepoMove(input({ github: { ...input().github, workflows: [{ path: "w.yml", runsOn: ["${{ matrix.os }}"] }] } }));
    expect(item(expr, "ci")?.detail).toContain("expression");
    expect(item(assessRepoMove(input({ github: { ...input().github, workflows: [] } })), "ci")?.detail).toBe("No GitHub Actions workflows.");
  });
});

describe("workflowRunners", () => {
  it("reads scalar, flow-list and block-list runs-on, ignoring comments and quotes", () => {
    const text = [
      "jobs:",
      "  a:",
      "    runs-on: ubuntu-latest # main",
      "  b:",
      "    runs-on: [self-hosted, 'Linux']",
      "  c:",
      "    runs-on:",
      "      - macos-14",
      "      - \"arm64\"",
      "    steps: []",
      "  d:",
      "    runs-on: ${{ matrix.os }}",
    ].join("\n");
    expect(workflowRunners(text)).toEqual(["${{ matrix.os }}", "arm64", "linux", "macos-14", "self-hosted", "ubuntu-latest"]);
    expect(workflowRunners("")).toEqual([]);
  });
});

describe("names and settings", () => {
  it("names rehearsals by date and validates targets", () => {
    expect(rehearsalName("app", new Date("2026-12-06T10:00:00Z"))).toBe("app-rehearsal-20261206");
    expect(rehearsalName("x".repeat(120), new Date()).length).toBe(100);
    expect(validTarget({ owner: "dana", name: "app_1.v2" })).toBe(true);
    expect(validTarget({ owner: "da na", name: "app" })).toBe(false);
    expect(validTarget({ owner: "dana", name: ".hidden" })).toBe(false);
  });

  it("keeps V19's own repository locked unless the setting names the list explicitly", () => {
    expect(lockedRepositories(undefined).has("sahme209/visionxixlabs")).toBe(true);
    expect([...lockedRepositories("")]).toEqual([]);
    expect([...lockedRepositories(" Acme/App , bad, a/b/c ")]).toEqual(["acme/app"]);
  });
});

describe("server requests", () => {
  it("copies everything without a mirror link to GitHub, and never lfs by surprise", () => {
    const body = migrateRequest({ cloneUrl: "https://github.com/acme/app.git", githubToken: "ghs_x", owner: "dana", name: "app", private: true, description: "d".repeat(3000), wiki: true });
    expect(body).toMatchObject({ service: "github", mirror: false, issues: true, pull_requests: true, releases: true, labels: true, milestones: true, wiki: true, private: true, repo_owner: "dana", repo_name: "app" });
    expect(body.description.length).toBe(2048);
  });

  it("protects with the V19 merge check and no direct pushes, and mirrors to the same GitHub repository", () => {
    expect(protectionRequest("main")).toMatchObject({ branch_name: "main", enable_push: false, enable_status_check: true, status_check_contexts: ["v19/merge-check"] });
    expect(pushMirrorRequest({ githubFullName: "acme/app", githubToken: "t" })).toMatchObject({ remote_address: "https://github.com/acme/app.git", remote_username: "x-access-token", sync_on_commit: true });
  });
});

describe("compareCopies", () => {
  it("matches when every GitHub branch and tag is on the copy at the same commit; extra refs on the copy are fine", () => {
    const gh = { branches: { main: "a", dev: "b" }, tags: { v1: "c" } };
    expect(compareCopies(gh, { branches: { main: "a", dev: "b", extra: "z" }, tags: { v1: "c" } }, true).matches).toBe(true);
    const off = compareCopies(gh, { branches: { main: "x" }, tags: {} }, false);
    expect(off).toMatchObject({ matches: false, complete: false, branches: { total: 2, missing: ["dev"], different: ["main"] }, tags: { total: 1, missing: ["v1"], different: [] } });
  });
});
