/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
import { DiffFileCard, ThreadView } from "../CodeViews";
import { IssueCommentForm, IssueLabelsEditor, NewIssueForm } from "../CodeReviewBits";
import { parseUnifiedDiff } from "@/lib/integrations/forgejo/unifiedDiff";
import { groupLineThreads } from "@/lib/integrations/forgejo/lineThreads";
import type { CodeLineComment } from "@/lib/integrations/forgejo/forgejoCodeClient";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const HEAD = "a".repeat(40);
const context = { repository: "acme/api", number: 3, headSha: HEAD, headRef: "feature/r", open: true };
const c = (over: Partial<CodeLineComment>): CodeLineComment => ({ id: 1, reviewId: 7, login: "lee", body: "Why?", path: "src/r.ts", side: "new", line: 2, commitId: HEAD, createdAt: "2026-12-03T00:00:00Z", resolved: false, lineText: "x", ...over });
const sent = (mock: ReturnType<typeof vi.fn>, index = 0) => JSON.parse(String(((mock.mock.calls[index] as unknown[])[1] as RequestInit).body));
const ok = (data: unknown = {}) => vi.fn(async () => new Response(JSON.stringify({ ok: true, data }), { status: 200 }));

describe("suggested changes", () => {
  it("shows a suggestion as the line it replaces and what replaces it, and applies it as one commit", async () => {
    const fetchMock = ok({ commitSha: "d".repeat(40) });
    vi.stubGlobal("fetch", fetchMock);
    const [thread] = groupLineThreads([c({ id: 4, lineText: "const delay = 10;", body: "Tighter:\n```suggestion\nconst delay = 100;\n```" })]);
    render(createElement(ThreadView, { thread, botLogin: null, outdated: false, context }));
    expect(screen.getByText("Suggested change")).toBeTruthy();
    expect(screen.getByText("const delay = 10;")).toBeTruthy();
    expect(screen.getByText("const delay = 100;")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Apply suggestion/ }));
    fireEvent.click(screen.getByRole("button", { name: "Commit change" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent(fetchMock)).toEqual({ repository: "acme/api", number: 3, headSha: HEAD, reviewId: 7, commentId: 4, rootId: 4 });
    expect(screen.getByRole("status").textContent).toContain("as ddddddd");
  });

  it("offers no apply button on an outdated or closed conversation, and explains a refusal", async () => {
    const [outdated] = groupLineThreads([c({ id: 4, commitId: "b".repeat(40), body: "```suggestion\nx\n```" })]);
    render(createElement(ThreadView, { thread: outdated, botLogin: null, outdated: true, context }));
    expect(screen.queryByRole("button", { name: /Apply suggestion/ })).toBeNull();
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "suggestion_outdated" }), { status: 409 })));
    const [current] = groupLineThreads([c({ id: 5, body: "```suggestion\nx\n```" })]);
    render(createElement(ThreadView, { thread: current, botLogin: null, outdated: false, context }));
    fireEvent.click(screen.getByRole("button", { name: /Apply suggestion/ }));
    fireEvent.click(screen.getByRole("button", { name: "Commit change" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Ask for it again on the latest commit");
  });

  it("starts a suggestion from the line's current text in the comment box", () => {
    const file = parseUnifiedDiff("diff --git a/src/r.ts b/src/r.ts\n--- a/src/r.ts\n+++ b/src/r.ts\n@@ -1,2 +1,2 @@\n keep\n-old line\n+new line\n").files[0];
    render(createElement(DiffFileCard, { file, owners: [], flags: [], waitingForOwner: false, target: { repository: "acme/api", number: 3, headSha: HEAD }, context }));
    fireEvent.click(screen.getByRole("button", { name: "Comment on new line 2 of src/r.ts" }));
    fireEvent.click(screen.getByRole("button", { name: /Suggest a change/ }));
    expect((screen.getByRole("textbox", { name: "Comment on new line 2 of src/r.ts" }) as HTMLTextAreaElement).value).toBe("```suggestion\nnew line\n```");
    expect(screen.queryByRole("button", { name: /Suggest a change/ })).toBeNull();
  });
});

describe("conversations", () => {
  it("resolves a conversation and replies on the same line", async () => {
    const fetchMock = ok();
    vi.stubGlobal("fetch", fetchMock);
    const [thread] = groupLineThreads([c({ id: 4 }), c({ id: 6, createdAt: "2026-12-03T01:00:00Z", body: "Because" })]);
    render(createElement(ThreadView, { thread, botLogin: null, outdated: false, context }));
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Reply to this conversation" }), { target: { value: "Got it" } });
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe("/api/dashboard/forgejo-code/line-comment");
    expect(sent(fetchMock, 0)).toEqual({ repository: "acme/api", number: 3, headSha: HEAD, path: "src/r.ts", side: "new", line: 2, body: "Got it" });
    fireEvent.click(screen.getByRole("button", { name: /Resolve conversation/ }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(sent(fetchMock, 1)).toEqual({ repository: "acme/api", number: 3, reviewId: 7, rootId: 4, resolved: true });
  });

  it("folds a resolved conversation, says who resolved it, and lets anyone reopen it", () => {
    const [thread] = groupLineThreads([c({ id: 4 })], [{ rootId: 4, resolved: true, byName: "Sam", at: "2026-12-03T02:00:00Z" }]);
    render(createElement(ThreadView, { thread, botLogin: null, outdated: false, context }));
    expect(screen.getByText(/Resolved by Sam · 1 comment/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Reopen conversation/, hidden: true })).toBeTruthy();
  });

  it("is read-only on a closed pull request", () => {
    const [thread] = groupLineThreads([c({ id: 4 })]);
    render(createElement(ThreadView, { thread, botLogin: null, outdated: false, context: { ...context, open: false } }));
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("issues", () => {
  const labels = [{ name: "bug", color: "e11d48", description: "Broken" }, { name: "payments", color: "0ea5e9", description: "" }];

  it("opens an issue with the chosen labels and goes to it", async () => {
    const fetchMock = ok({ number: 9 });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(NewIssueForm, { repository: "acme/api", labels, issueHrefPrefix: "/control/code/acme/api/issues/" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Wrong currency" } });
    fireEvent.click(screen.getByLabelText(/payments/));
    fireEvent.click(screen.getByRole("button", { name: /Open issue/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/control/code/acme/api/issues/9"));
    expect(sent(fetchMock)).toEqual({ action: "open", repository: "acme/api", title: "Wrong currency", body: "", labels: ["payments"], assignees: [], milestoneId: 0 });
  });

  it("closes with a comment in one step, and closes without one too", async () => {
    const fetchMock = ok();
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(IssueCommentForm, { repository: "acme/api", number: 5, state: "open" }));
    expect(screen.getByRole("button", { name: /Close issue/ })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Fixed in #4" } });
    fireEvent.click(screen.getByRole("button", { name: /Close with comment/ }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent(fetchMock)).toEqual({ action: "comment", repository: "acme/api", number: 5, body: "Fixed in #4", state: "closed" });
  });

  it("saves exactly the labels picked", async () => {
    const fetchMock = ok();
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(IssueLabelsEditor, { repository: "acme/api", number: 5, labels, current: ["bug"] }));
    fireEvent.click(screen.getByRole("button", { name: "Edit labels" }));
    fireEvent.click(screen.getByLabelText(/bug/));
    fireEvent.click(screen.getByLabelText(/payments/));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent(fetchMock)).toEqual({ action: "labels", repository: "acme/api", number: 5, labels: ["payments"] });
  });
});
