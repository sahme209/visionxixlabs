/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
import { DiffFileCard } from "../CodeViews";
import { FileEditor } from "../CodeEditBits";
import { NewIssueForm } from "../CodeReviewBits";
import { IssueBoard, type BoardCardView } from "../CodeBoard";
import { parseUnifiedDiff } from "@/lib/integrations/forgejo/unifiedDiff";
import { groupLineThreads } from "@/lib/integrations/forgejo/lineThreads";
import { rangeMarker } from "@/lib/integrations/forgejo/suggestions";
import type { CodeIssueFormField, CodeLineComment } from "@/lib/integrations/forgejo/forgejoCodeClient";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const HEAD = "a".repeat(40);
const ok = (data: unknown = {}) => vi.fn(async () => new Response(JSON.stringify({ ok: true, data }), { status: 200 }));
const sent = (mock: ReturnType<typeof vi.fn>, call = 0) => JSON.parse(String(((mock.mock.calls[call] as unknown[])[1] as RequestInit).body));

describe("range comments in the diff", () => {
  const file = parseUnifiedDiff("diff --git a/src/r.ts b/src/r.ts\n--- a/src/r.ts\n+++ b/src/r.ts\n@@ -1,1 +1,4 @@\n keep\n+one\n+two\n+three\n").files[0];
  const target = { repository: "acme/api", number: 3, headSha: HEAD };

  it("comments on several lines and drafts a suggestion for all of them", async () => {
    const fetchMock = ok({ reviewId: 5 });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(DiffFileCard, { file, owners: [], flags: [], waitingForOwner: false, target }));
    fireEvent.click(screen.getByRole("button", { name: "Comment on new line 4 of src/r.ts" }));
    fireEvent.change(screen.getByLabelText(/From line/), { target: { value: "2" } });
    expect(screen.getByText("Comment on lines 2–4 of src/r.ts")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Suggest a change/ }));
    const box = screen.getByRole("textbox", { name: "Comment on lines 2–4 of src/r.ts" }) as HTMLTextAreaElement;
    expect(box.value).toContain("```suggestion\none\ntwo\nthree\n```");
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent(fetchMock)).toMatchObject({ line: 4, startLine: 2, side: "new" });
  });

  it("shows which lines a range comment covers, without the hidden note", () => {
    const body = `**Sam** (via V19):\n\n${rangeMarker(2, 4, ["one", "two", "three"])}Merge these.`;
    const comment: CodeLineComment = { id: 1, reviewId: 1, login: "v19-bot", body, path: "src/r.ts", side: "new", line: 4, commitId: HEAD, createdAt: "2026-12-03T00:00:00Z", resolved: false, lineText: "three" };
    render(createElement(DiffFileCard, { file, owners: [], flags: [], waitingForOwner: false, target, context: { ...target, headRef: "feature/r", open: true }, botLogin: "v19-bot", threads: groupLineThreads([comment]) }));
    const row = screen.getAllByRole("row").find((r) => r.textContent?.includes("Merge these."));
    expect(row?.textContent).toMatch(/Lines 2–4/);
    expect(row?.textContent).not.toContain("v19-range");
  });
});

describe("FileEditor renames and deletes", () => {
  const props = { repository: "acme/api", owner: "acme", name: "api", branch: "dev", path: "src/r.ts", sha: "c".repeat(40), initialText: "a\n", protectedBranch: false, canCommit: true };

  it("renames by editing the path", async () => {
    const fetchMock = ok({ commitSha: null, branch: "dev", number: null });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(FileEditor, props));
    fireEvent.change(screen.getByLabelText(/File path/), { target: { value: "src/lib/r.ts" } });
    expect(screen.getByText(/renamed from/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Commit changes" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringContaining("src%2Flib%2Fr.ts")));
    expect(sent(fetchMock)).toMatchObject({ path: "src/r.ts", newPath: "src/lib/r.ts", text: "a\n", mode: "commit" });
  });

  it("confirms a delete and goes back to the folder", async () => {
    const fetchMock = ok({ commitSha: null, branch: "dev", number: null });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(FileEditor, { ...props, deleting: true }));
    expect(screen.queryByLabelText("File contents")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete file" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/control/code/acme/api?ref=dev&path=src"));
    const body = sent(fetchMock);
    expect(body).toMatchObject({ path: "src/r.ts", remove: true, mode: "commit" });
    expect(body.text).toBeUndefined();
  });
});

describe("NewIssueForm with an issue form template", () => {
  const field = (over: Partial<CodeIssueFormField>): CodeIssueFormField => ({ type: "input", id: "", label: "", description: "", placeholder: "", value: "", options: [], multiple: false, required: false, ...over });
  const template = { name: "Bug", about: "", title: "[Bug] ", labels: ["bug", "missing-label"], content: "", fields: [
    field({ type: "textarea", id: "what", label: "What happened?", required: true }),
    field({ type: "checkboxes", id: "ok", label: "Checks", options: [{ label: "I searched", required: true }] }),
  ] };

  it("prefills title and labels, blocks until required answers are in, then writes the description", async () => {
    const fetchMock = ok({ number: 9 });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(NewIssueForm, { repository: "acme/api", labels: [{ name: "bug", color: "#ee0701", description: "" }], issueHrefPrefix: "/i/", template }));
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("[Bug] ");
    const submit = screen.getByRole("button", { name: /Open issue/ }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(screen.getByText(/Still needed: What happened\?, I searched/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/What happened\?/), { target: { value: "It crashed" } });
    fireEvent.click(screen.getByLabelText(/I searched/));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "[Bug] Crash on start" } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/i/9"));
    expect(sent(fetchMock)).toMatchObject({ title: "[Bug] Crash on start", labels: ["bug"], body: "### What happened?\n\nIt crashed\n\n### Checks\n\n- [x] I searched" });
  });
});

describe("IssueBoard", () => {
  const card = (number: number, column: BoardCardView["column"]): BoardCardView => ({ number, title: `Issue ${number}`, href: `/i/${number}`, column, automatic: false, labels: [], assignees: [], milestone: null, pulls: [] });

  it("moves a card with its menu and refreshes", async () => {
    const fetchMock = ok();
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(IssueBoard, { repository: "acme/api", cards: [card(5, "todo"), card(6, "done")] }));
    const todo = screen.getByRole("region", { name: /To do/ });
    fireEvent.change(within(todo).getByRole("combobox"), { target: { value: "in_progress" } });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent(fetchMock)).toEqual({ action: "move", repository: "acme/api", number: 5, column: "in_progress" });
    expect(within(screen.getByRole("region", { name: /In progress/ })).getByText("Issue 5")).toBeTruthy();
  });

  it("puts the card back and says why when the move is refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "forgejo_write_denied" }), { status: 403 })));
    render(createElement(IssueBoard, { repository: "acme/api", cards: [card(5, "todo")] }));
    fireEvent.change(within(screen.getByRole("region", { name: /To do/ })).getByRole("combobox"), { target: { value: "done" } });
    await waitFor(() => expect(screen.getByText(/can't change issues here/)).toBeTruthy());
    expect(within(screen.getByRole("region", { name: /To do/ })).getByText("Issue 5")).toBeTruthy();
  });
});
