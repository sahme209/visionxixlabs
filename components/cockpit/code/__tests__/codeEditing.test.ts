/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
import { batchableSuggestions } from "../CodeViews";
import { SuggestionBatch } from "../CodeReviewBits";
import { changeSummary, FileEditor } from "../CodeEditBits";
import { groupLineThreads } from "@/lib/integrations/forgejo/lineThreads";
import type { CodeLineComment } from "@/lib/integrations/forgejo/forgejoCodeClient";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const HEAD = "a".repeat(40);
const c = (over: Partial<CodeLineComment>): CodeLineComment => ({ id: 1, reviewId: 7, login: "lee", body: "Why?", path: "src/r.ts", side: "new", line: 2, commitId: HEAD, createdAt: "2026-12-03T00:00:00Z", resolved: false, lineText: "x", ...over });
const sent = (mock: ReturnType<typeof vi.fn>) => JSON.parse(String(((mock.mock.calls[0] as unknown[])[1] as RequestInit).body));
const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("changeSummary", () => {
  it("counts added and removed lines", () => {
    expect(changeSummary("a\nb\nc\n", "a\nB\nc\nd\n")).toEqual({ added: 2, removed: 1 });
    expect(changeSummary("", "")).toEqual({ added: 0, removed: 0 });
  });
});

describe("batchableSuggestions", () => {
  it("keeps the latest suggestion of open, current conversations that would change the line", () => {
    const threads = groupLineThreads([
      c({ id: 1, line: 1, body: "```suggestion\ny\n```" }),
      c({ id: 2, line: 2, body: "```suggestion\nx\n```" }), // already in the code
      c({ id: 3, line: 3, commitId: "b".repeat(40), lineText: null, body: "```suggestion\nz\n```" }), // outdated
      c({ id: 4, line: 4, side: "old", body: "```suggestion\nz\n```" }),
      c({ id: 5, line: 5, body: "No suggestion" }),
    ]);
    const rows = batchableSuggestions(threads, () => "x", HEAD, null);
    expect(rows.map((row) => row.commentId)).toEqual([1]);
    expect(rows[0]).toMatchObject({ path: "src/r.ts", line: 1, by: "lee", preview: "y" });
  });
});

describe("SuggestionBatch", () => {
  const suggestions = [1, 2, 3].map((id) => ({ reviewId: 7, commentId: id, rootId: id, path: "src/r.ts", line: id, by: "lee", preview: `line ${id}` }));
  it("commits the chosen suggestions together", async () => {
    const fetchMock = reply({ ok: true, data: { commitSha: "d".repeat(40), applied: 2 } });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(SuggestionBatch, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "feature/r", suggestions }));
    fireEvent.click(screen.getByLabelText(/src\/r\.ts:2/));
    fireEvent.click(screen.getByRole("button", { name: /Commit 2 suggestions/ }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent(fetchMock)).toEqual({ repository: "acme/api", number: 3, headSha: HEAD, items: [{ reviewId: 7, commentId: 1, rootId: 1 }, { reviewId: 7, commentId: 3, rootId: 3 }] });
    expect(screen.getByRole("status").textContent).toContain("Committed 2 suggestions to feature/r as ddddddd");
  });
  it("names the suggestion that blocked the commit, and hides with fewer than two", async () => {
    vi.stubGlobal("fetch", reply({ ok: false, error: "suggestion_outdated", commentId: 2 }, 409));
    render(createElement(SuggestionBatch, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "feature/r", suggestions }));
    fireEvent.click(screen.getByRole("button", { name: /Commit 3 suggestions/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("(src/r.ts:2)"));
    cleanup();
    const { container } = render(createElement(SuggestionBatch, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "feature/r", suggestions: suggestions.slice(0, 1) }));
    expect(container.innerHTML).toBe("");
  });
});

describe("FileEditor", () => {
  const props = { repository: "acme/api", owner: "acme", name: "api", branch: "main", path: "src/r.ts", sha: "c".repeat(40), initialText: "a\n", protectedBranch: true, canCommit: true };
  it("only offers a pull request on a protected branch, then opens it", async () => {
    const fetchMock = reply({ ok: true, data: { number: 12 } });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(FileEditor, props));
    expect((screen.getAllByRole("radio")[0] as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("File contents"), { target: { value: "a\nb\n" } });
    expect(screen.getByText("+1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Commit and open pull request/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringContaining("/pulls/12")));
    expect(sent(fetchMock)).toMatchObject({ repository: "acme/api", branch: "main", path: "src/r.ts", text: "a\nb\n", mode: "pull" });
  });
  it("explains a secret refusal and keeps the text", async () => {
    vi.stubGlobal("fetch", reply({ ok: false, error: "secret_in_change", where: ["src/r.ts:2"] }, 422));
    render(createElement(FileEditor, { ...props, protectedBranch: false }));
    fireEvent.change(screen.getByLabelText("File contents"), { target: { value: "a\nkey\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Commit changes" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("looks like a secret"));
    expect(screen.getByRole("alert").textContent).toContain("src/r.ts:2");
    expect((screen.getByLabelText("File contents") as HTMLTextAreaElement).value).toBe("a\nkey\n");
  });
});
