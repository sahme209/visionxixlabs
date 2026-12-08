/** @vitest-environment jsdom */
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ pulls: vi.fn(), pull: vi.fn(), job: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { listGithubPulls: m.pulls, readGithubPull: m.pull, readRunnerTestJob: m.job, getPreview: async () => ({ ok: false, error: "x" }) } }));
import { PullRequestsPanel } from "../../../desktop/src/components/pulls/PullRequestsPanel";

const SHA = "c".repeat(40);
const row = (number: number, title: string, mergeCheck: string | null, over: Record<string, unknown> = {}) => ({ number, title, author: "dana", targetBranch: "main", headSha: SHA, draft: false, mergeCheck, tests: null, ...over });
beforeEach(() => {
  vi.clearAllMocks();
  m.pulls.mockResolvedValue({ ok: true, data: { repositories: [
    { repository: "acme/web", ok: true, pulls: [row(4, "Old draft", null, { draft: true }), row(5, "Copy fix", "success"), row(9, "New pricing", "pending")] },
    { repository: "acme/api", ok: true, pulls: [row(2, "Rate limits", "failure"), row(3, "Login refactor", "success", { tests: "failed" })] },
    { repository: "acme/legacy", ok: false, error: "github_not_connected", pulls: [] },
  ] } });
});
afterEach(cleanup);

it("shows one list across repositories, what needs someone first, each with its next step", async () => {
  render(createElement(PullRequestsPanel, { active: true }));
  const list = await screen.findByRole("list", { name: "Open pull requests" });
  const items = within(list).getAllByRole("button").map((b) => b.getAttribute("aria-label"));
  expect(items).toEqual([
    "Login refactor, acme/api #3. Read why the tests failed",
    "Rate limits, acme/api #2. See what the merge check is missing",
    "Copy fix, acme/web #5. Review and merge",
    "New pricing, acme/web #9. Waiting on checks or an approver",
    "Old draft, acme/web #4. Draft, not ready for review",
  ]);
  // A repository GitHub can't read is a calm notice with Try again, not a silent gap.
  expect(screen.getByRole("alert").textContent).toMatch(/acme\/legacy: the V19 GitHub App isn't installed/);
  expect(screen.getByText("Updated just now")).toBeTruthy();
});

it("filters by lane from the chips, with counts", async () => {
  render(createElement(PullRequestsPanel, { active: true }));
  const chips = within(await screen.findByRole("group", { name: "Show pull requests" }));
  expect(chips.getAllByRole("button").map((b) => b.textContent)).toEqual(["All 5", "Tests failed 1", "Blocked 1", "Ready to merge 1", "Waiting 1", "Draft 1"]);
  fireEvent.click(chips.getByRole("button", { name: /Ready to merge/ }));
  expect(within(screen.getByRole("list", { name: "Ready to merge" })).getAllByRole("button")).toHaveLength(1);
  fireEvent.click(chips.getByRole("button", { name: /Ready to merge/ }));
  expect(within(screen.getByRole("list", { name: "Open pull requests" })).getAllByRole("button")).toHaveLength(5);
});

it("opens a pull request whose tests failed straight at why", async () => {
  m.pull.mockResolvedValue({ ok: true, data: { repository: "acme/api", number: 3, title: "Login refactor", body: "", author: "dana", htmlUrl: "", open: true, merged: false, draft: false, fork: false, headRef: "login", headSha: SHA, targetBranch: "main", verdict: { state: "success", description: "", reasons: [], environments: [] }, requirements: [], statusPosted: "posted", checks: [], reviews: [], commits: [], files: [], filesComplete: true, approvals: [], previewVisits: [] } });
  m.job.mockResolvedValue({ ok: true, data: { id: "j1", owner: "acme", name: "api", commitSha: SHA, ref: "refs/pull/3/head", prNumber: 3, event: "pull_request", status: "failed", pipelineSteps: ["Test"], steps: [{ name: "Test", status: "failed", durationMs: 1000 }], logTail: "1 failing", createdAt: "2026-12-07T10:00:00Z", claimedAt: "2026-12-07T10:00:01Z", finishedAt: "2026-12-07T10:00:05Z", durationMs: 4000, exitCode: 1, reason: null, statusPosted: "posted", githubDurationMs: null, githubWorkflow: null, cancelRequested: false } });
  render(createElement(PullRequestsPanel, { active: true }));
  const first = await screen.findByRole("button", { name: /Login refactor/ });
  await act(async () => { fireEvent.click(first); });
  const tests = await screen.findByRole("region", { name: "Tests on V19 Runner" });
  await screen.findByText("Failed");
  expect(document.activeElement).toBe(tests);
});

it("says so when nothing is open, and offers Try again when the list can't be read", async () => {
  m.pulls.mockResolvedValueOnce({ ok: true, data: { repositories: [{ repository: "acme/web", ok: true, pulls: [] }] } });
  render(createElement(PullRequestsPanel, { active: true }));
  expect(await screen.findByText("No open pull requests. Nothing is waiting on you.")).toBeTruthy();
  cleanup();
  m.pulls.mockResolvedValueOnce({ ok: false, error: "network" });
  render(createElement(PullRequestsPanel, { active: true }));
  const alert = await screen.findByRole("alert");
  fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("list", { name: "Open pull requests" })).toBeTruthy();
});

it("says on the row who has seen the change running, coloured by what was seen, and nothing where nobody looked", async () => {
  m.pulls.mockResolvedValue({ ok: true, data: { repositories: [{ repository: "acme/web", ok: true, pulls: [
    row(5, "Copy fix", "success", { look: { state: "seen", line: "Seen running by Dana and you, 4 min ago, serving this commit." } }),
    row(9, "New pricing", "pending", { look: { state: "different", line: "Looked at by Lee, 2 h ago, but the address was serving a different commit." } }),
    row(7, "Header", "pending"),
  ] }] } });
  render(createElement(PullRequestsPanel, { active: true }));
  const list = await screen.findByRole("list", { name: "Open pull requests" });
  const copy = within(list).getByRole("button", { name: /Copy fix/ });
  expect(copy.getAttribute("aria-label")).toBe("Copy fix, acme/web #5. Review and merge. Seen running by Dana and you, 4 min ago, serving this commit.");
  expect(copy.querySelector("[data-look-state]")?.getAttribute("data-look-state")).toBe("seen");
  expect(copy.querySelector("[data-look-state] .bg-emerald-400")).toBeTruthy();
  expect(within(list).getByRole("button", { name: /New pricing/ }).querySelector("[data-look-state] .bg-amber-400")).toBeTruthy();
  // No look means no line: the list never says "nobody has seen this" (that stays on the page, beside the button to look).
  const header = within(list).getByRole("button", { name: /Header/ });
  expect(header.querySelector("[data-look-state]")).toBeNull();
  expect(header.textContent).not.toMatch(/seen|look/i);
});
