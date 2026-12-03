/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
import { DiffFileCard } from "../CodeViews";
import { OpenPullForm } from "../CodeClientBits";
import { parseUnifiedDiff } from "@/lib/integrations/forgejo/unifiedDiff";
import type { CodeLineComment } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { groupLineThreads } from "@/lib/integrations/forgejo/lineThreads";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const HEAD = "a".repeat(40);
const file = parseUnifiedDiff("diff --git a/src/r.ts b/src/r.ts\n--- a/src/r.ts\n+++ b/src/r.ts\n@@ -1,2 +1,2 @@\n keep\n-old line\n+new line\n").files[0];
const comment = (over: Partial<CodeLineComment>): CodeLineComment => ({ id: 1, reviewId: 1, login: "lee", body: "Why?", path: "src/r.ts", side: "new", line: 2, commitId: HEAD, createdAt: "2026-12-03T00:00:00Z", resolved: false, lineText: null, ...over });
const target = { repository: "acme/api", number: 3, headSha: HEAD };
const context = { ...target, headRef: "feature/r", open: true };

describe("DiffFileCard line comments", () => {
  it("shows a comment under its line, unwraps V19's header, and lists outdated ones below", () => {
    render(createElement(DiffFileCard, { file, owners: [], flags: [], waitingForOwner: false, target, context, botLogin: "v19-bot", threads: groupLineThreads([
      comment({ id: 1, login: "v19-bot", body: "**Sam** (via V19):\n\nAdd jitter" }),
      comment({ id: 2, side: "old", line: 2, body: "Removed on purpose?" }),
      comment({ id: 3, commitId: "b".repeat(40), line: 9, body: "Old note" }),
    ]) }));
    const rows = screen.getAllByRole("row");
    const newLine = rows.findIndex((row) => row.textContent?.includes("new line"));
    expect(rows[newLine + 1].textContent).toContain("Sam");
    expect(rows[newLine + 1].textContent).toContain("via V19");
    expect(rows[newLine + 1].textContent).toContain("Add jitter");
    const oldLine = rows.findIndex((row) => row.textContent?.includes("old line"));
    expect(rows[oldLine + 1].textContent).toContain("Removed on purpose?");
    expect(screen.getByText(/Outdated conversations/)).toBeTruthy();
    expect(screen.getByText(/commit bbbbbbb \(outdated\)/)).toBeTruthy();
  });

  it("opens a comment box on a line and posts the exact line, side and commit", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { reviewId: 5 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(DiffFileCard, { file, owners: [], flags: [], waitingForOwner: false, target }));
    fireEvent.click(screen.getByRole("button", { name: "Comment on new line 2 of src/r.ts" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Comment on new line 2 of src/r.ts" }), { target: { value: "Nice" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown[])[1] && ((fetchMock.mock.calls[0] as unknown[])[1] as RequestInit).body))).toEqual({ repository: "acme/api", number: 3, headSha: HEAD, path: "src/r.ts", side: "new", line: 2, body: "Nice" });
  });

  it("offers no comment buttons without a target (closed pull request or compare preview)", () => {
    render(createElement(DiffFileCard, { file, owners: [], flags: [], waitingForOwner: false }));
    expect(screen.queryByRole("button", { name: /Comment on/ })).toBeNull();
  });

  it("explains a refused comment instead of losing it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "head_changed" }), { status: 409 })));
    render(createElement(DiffFileCard, { file, owners: [], flags: [], waitingForOwner: false, target }));
    fireEvent.click(screen.getByRole("button", { name: "Comment on old line 2 of src/r.ts" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Comment on old line 2 of src/r.ts" }), { target: { value: "Hm" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Someone pushed");
    expect((screen.getByRole("textbox", { name: "Comment on old line 2 of src/r.ts" }) as HTMLTextAreaElement).value).toBe("Hm");
  });
});

describe("OpenPullForm", () => {
  it("shows live whether the change-ticket rule will pass, then opens and goes to the new pull request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { number: 12 } }), { status: 200 })));
    render(createElement(OpenPullForm, { repository: "acme/api", base: "main", head: "f", defaultTitle: "Retry charges", needsTicket: true, pullHrefPrefix: "/control/code/acme/api/pulls/" }));
    expect(screen.getByText(/needs a change ticket/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Retry charges CHG12345" } });
    expect(screen.getByText(/Change ticket found/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Open pull request/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/control/code/acme/api/pulls/12"));
  });

  it("links to the existing pull request when one is already open", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "already_open", number: 8 }), { status: 409 })));
    render(createElement(OpenPullForm, { repository: "acme/api", base: "main", head: "f", defaultTitle: "x", needsTicket: false, pullHrefPrefix: "/p/" }));
    fireEvent.click(screen.getByRole("button", { name: /Open pull request/ }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("link", { name: "Open #8" }).getAttribute("href")).toBe("/p/8");
  });
});
