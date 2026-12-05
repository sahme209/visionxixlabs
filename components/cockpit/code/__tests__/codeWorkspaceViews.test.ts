/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
import { IssueBoard, type BoardCardView } from "../CodeBoard";
import { FileFinder, GoToFileShortcut } from "../CodeFinder";
import { CodeQueuePanel } from "../CodeQueue";
import { buildCodeQueue } from "@/lib/integrations/forgejo/codeQueue";
import { MERGE_CHECK_CONTEXT } from "@/lib/integrations/forgejo/mergeCheck";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("CodeQueuePanel", () => {
  it("groups open pull requests and links each to its page", () => {
    const pull = (number: number, draft = false) => ({ number, title: `PR ${number}`, draft, headSha: "a".repeat(40), updatedAt: "2026-12-05T00:00:00Z", authorLogin: "lee", baseRef: "main", additions: 1, deletions: 0 });
    const queue = buildCodeQueue([
      { repository: { owner: "acme", name: "api" }, pull: pull(1), statuses: [{ context: MERGE_CHECK_CONTEXT, state: "success", description: "Meets V19 rules" }], pendingApprovals: 0 },
      { repository: { owner: "acme", name: "web" }, pull: pull(2, true), statuses: [], pendingApprovals: 0 },
    ], new Date("2026-12-05T01:00:00Z"));
    render(createElement(CodeQueuePanel, { data: { queue, repositories: 2, unreachable: ["acme/docs"], partial: false } }));
    expect(screen.getByRole("heading", { name: "Needs attention" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /api#1 PR 1/ }).getAttribute("href")).toBe("/control/code/acme/api/pulls/1");
    expect(screen.getByRole("heading", { name: /Drafts/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Checks failing/ })).toBeNull();
    expect(screen.getByText(/didn't answer for acme\/docs/)).toBeTruthy();
  });
});

describe("FileFinder", () => {
  it("filters as you type and opens the highlighted file with Enter", () => {
    render(createElement(FileFinder, { paths: ["src/routes/service.ts", "README.md"], blobHrefPrefix: "/control/code/acme/api/blob?ref=main&path=" }));
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "rtsvc" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/control/code/acme/api/blob?ref=main&path=src%2Froutes%2Fservice.ts");
    fireEvent.change(input, { target: { value: "zzz" } });
    expect(screen.getByText(/No file matches/)).toBeTruthy();
  });
  it("opens Go to file with t, but not while typing", () => {
    render(createElement("div", null, createElement(GoToFileShortcut, { href: "/find" }), createElement("input", { "aria-label": "x" })));
    fireEvent.keyDown(screen.getByLabelText("x"), { key: "t" });
    expect(push).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "t" });
    expect(push).toHaveBeenCalledWith("/find");
  });
});

describe("IssueBoard across repositories", () => {
  const card = (repository: string, number: number): BoardCardView => ({ repository, number, title: `Issue ${number}`, href: `/i/${number}`, column: "todo", automatic: true, labels: [], assignees: [], milestone: null, pulls: [] });
  it("keeps cards with the same number apart and moves each in its own repository", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(IssueBoard, { repository: "acme/api", showRepository: true, cards: [card("acme/api", 4), card("acme/web", 4)] }));
    expect(screen.getByText("acme/web")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Move acme/web#4 to"), { target: { value: "done" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ action: "move", repository: "acme/web", number: 4, column: "done" });
    expect(await screen.findByText("Moved acme/web#4 to Done.")).toBeTruthy();
  });
});
