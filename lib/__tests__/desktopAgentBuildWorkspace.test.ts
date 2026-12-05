/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AgentBuildWorkspace, BuildWriteCard, buildWorkspaceState, buildWriteEvents, interleaveWrites, lineChangeCounts, type BuildWorkspaceAction } from "../../desktop/src/components/AgentBuildWorkspace";

const repo = "acme/api";
const branch: BuildWorkspaceAction = { id: "a1", toolName: "create_github_branch", status: "executed", argsJson: { repositoryFullName: repo, baseBranch: "main", newBranchName: "v19/limits" }, resultJson: {} };
const commit = (id: string, files: Array<{ path: string; content: string; base: string }>): BuildWorkspaceAction => ({
  id, toolName: "commit_github_files", status: "executed",
  argsJson: { repositoryFullName: repo, branch: "v19/limits", message: "work", files: files.map(({ path, content }) => ({ path, content })), _review: { kind: "github_files", files: files.map(({ path, base }) => ({ path, baseSha: base ? "a".repeat(40) : null, baseContent: base, htmlUrl: null })) } },
  resultJson: { sha: "b".repeat(40), fileCount: files.length },
});
const pr: BuildWorkspaceAction = { id: "a4", toolName: "open_github_pull_request", status: "executed", argsJson: { repositoryFullName: repo, head: "v19/limits", base: "main" }, resultJson: { number: 9, htmlUrl: `https://github.com/${repo}/pull/9` } };

afterEach(cleanup);

describe("Build workspace state", () => {
  it("collects the latest content of every file the Agent wrote, keeping the original base for the diff", () => {
    const state = buildWorkspaceState([
      branch,
      commit("a2", [{ path: "src/limit.ts", content: "v1", base: "" }, { path: "src/app.ts", content: "app2", base: "app1" }]),
      commit("a3", [{ path: "src/limit.ts", content: "v2", base: "v1" }]),
      pr,
    ]);
    expect(state).toMatchObject({ repository: repo, branch: "v19/limits", baseBranch: "main", pullRequest: { number: 9, href: `https://github.com/${repo}/pull/9` } });
    expect(state.files.map(file => [file.path, file.before, file.after])).toEqual([["src/limit.ts", "", "v2"], ["src/app.ts", "app1", "app2"]]);
  });

  it("ignores proposals that did not run and pull request links that do not match the repository", () => {
    const state = buildWorkspaceState([
      { ...commit("p1", [{ path: "src/x.ts", content: "x", base: "" }]), status: "proposed" },
      { ...pr, resultJson: { number: 9, htmlUrl: "https://evil.example/pull/9" } },
    ]);
    expect(state.files).toEqual([]);
    expect(state.pullRequest).toBeNull();
  });
});

describe("Build workspace view", () => {
  it("opens the newest file, shows a file tree and lets the person switch files and views", () => {
    render(createElement(AgentBuildWorkspace, { actions: [branch, commit("a2", [{ path: "src/app.ts", content: "app2", base: "app1" }]), commit("a3", [{ path: "src/limit.ts", content: "export const limit = 100;", base: "" }]), pr], live: true }));
    expect(screen.getByRole("status").textContent).toContain("Building");
    expect(screen.getByRole("link", { name: /Pull request #9/ }).getAttribute("href")).toBe(`https://github.com/${repo}/pull/9`);
    expect(screen.getByLabelText("Contents of src/limit.ts").textContent).toContain("export const limit = 100;");
    const tree = screen.getByRole("tree", { name: "Changed files" });
    fireEvent.click(within(tree).getByRole("button", { name: /app\.ts/ }));
    expect(screen.getByLabelText("Changes to src/app.ts")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "File" }));
    expect(screen.getByLabelText("Contents of src/app.ts").textContent).toContain("app2");
  });

  it("explains the dev and production boundary", () => {
    render(createElement(AgentBuildWorkspace, { actions: [], live: false }));
    expect(screen.getByText(/Merging, staging and production wait for an approval/)).toBeTruthy();
  });
});

describe("Inline write cards in the chat", () => {
  it("counts added and removed lines like a diff summary", () => {
    expect(lineChangeCounts(null, "a\nb\n")).toEqual({ added: 2, removed: 0 });
    expect(lineChangeCounts("a\nb\nc", "a\nB\nc\nd")).toEqual({ added: 2, removed: 1 });
    expect(lineChangeCounts("same", "same")).toEqual({ added: 0, removed: 0 });
  });

  it("turns each executed write into one card, measuring a rewrite against the Agent's previous version", () => {
    const events = buildWriteEvents([
      branch,
      commit("a2", [{ path: "src/limit.ts", content: "one\ntwo", base: "" }, { path: "src/app.ts", content: "x\ny", base: "x" }]),
      commit("a3", [{ path: "src/limit.ts", content: "one\nthree", base: "one\ntwo" }]),
      { ...commit("skipped", [{ path: "src/no.ts", content: "n", base: "" }]), status: "proposed" },
      pr,
    ]);
    expect(events.map(event => event.kind)).toEqual(["branch", "files", "files", "pull_request"]);
    const [, first, second] = events;
    expect(first.kind === "files" && first.files).toEqual([
      { path: "src/limit.ts", isNew: true, added: 2, removed: 0 },
      { path: "src/app.ts", isNew: false, added: 1, removed: 0 },
    ]);
    expect(second.kind === "files" && second.files).toEqual([{ path: "src/limit.ts", isNew: false, added: 1, removed: 1 }]);
  });

  it("places cards between the turns they happened between, undated ones last", () => {
    const turns = [{ id: "u", createdAt: "2026-12-05T10:00:00Z" }, { id: "a", createdAt: "2026-12-05T10:02:00Z" }];
    const events = buildWriteEvents([{ ...branch, createdAt: "2026-12-05T10:01:00Z" }, { ...pr, createdAt: undefined }]);
    expect(interleaveWrites(turns, events).map(entry => entry.kind === "turn" ? entry.turn.id : entry.event.kind)).toEqual(["u", "branch", "a", "pull_request"]);
  });

  it("opens the clicked file in the build workspace", () => {
    const [, files] = buildWriteEvents([branch, commit("a2", [{ path: "src/limit.ts", content: "v1", base: "" }])]);
    const opened: string[] = [];
    render(createElement(BuildWriteCard, { event: files, onOpenFile: (path: string) => opened.push(path) }));
    fireEvent.click(screen.getByRole("button", { name: /src\/limit\.ts/ }));
    expect(opened).toEqual(["src/limit.ts"]);
    expect(screen.getByText("Created")).toBeTruthy();
    expect(screen.getByLabelText("1 lines added")).toBeTruthy();
  });

  it("switches the workspace to a file when the chat asks it to", () => {
    const actions = [branch, commit("a2", [{ path: "src/limit.ts", content: "limit", base: "" }, { path: "src/app.ts", content: "app", base: "" }])];
    const { rerender } = render(createElement(AgentBuildWorkspace, { actions, live: false }));
    rerender(createElement(AgentBuildWorkspace, { actions, live: false, focus: { path: "src/limit.ts", nonce: 1 } }));
    const tree = screen.getByRole("tree");
    expect(within(tree).getByRole("treeitem", { selected: true }).textContent).toContain("limit.ts");
  });
});
