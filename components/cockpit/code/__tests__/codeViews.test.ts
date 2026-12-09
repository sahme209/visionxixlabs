/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
import { CodeMarkdown } from "../CodeMarkdown";
import { familyOf, highlightLine } from "../highlight";
import { MergeBox } from "../CodeClientBits";
import { relativeTime, languageOf } from "../codeFormat";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const HEAD = "a".repeat(40);

describe("highlightLine", () => {
  it("colours comments, strings, numbers and keywords without dropping text", () => {
    const { tokens } = highlightLine("const x = \"hi\" + 42; // note", familyOf("a.ts"));
    expect(tokens.map((t) => t.text).join("")).toBe("const x = \"hi\" + 42; // note");
    expect(tokens.find((t) => t.kind === "keyword")?.text).toBe("const");
    expect(tokens.find((t) => t.kind === "string")?.text).toBe("\"hi\"");
    expect(tokens.find((t) => t.kind === "number")?.text).toBe("42");
    expect(tokens.at(-1)).toEqual({ text: "// note", kind: "comment" });
  });
  it("carries block comments across lines and uses # comments for Python and YAML", () => {
    expect(highlightLine("/* start", "c").inBlock).toBe(true);
    expect(highlightLine("end */ x", "c", true).tokens[0]).toEqual({ text: "end */", kind: "comment" });
    expect(highlightLine("x = 1  # why", familyOf("a.py")).tokens.at(-1)?.kind).toBe("comment");
    expect(highlightLine("anything", familyOf("README"))).toEqual({ tokens: [{ text: "anything", kind: "plain" }], inBlock: false });
  });
});

describe("CodeMarkdown", () => {
  it("renders Markdown without ever rendering HTML from the source", () => {
    const { container } = render(createElement(CodeMarkdown, { source: "# Title\n\nHello **world** <script>alert(1)</script> [docs](docs/a.md) [bad](javascript:alert(1))\n\n- [x] done\n- todo\n\n```ts\nconst a = 1;\n```" , resolveLink: (href: string) => `/control/code/acme/api/blob?path=${href}` }));
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
    expect(screen.getByRole("heading", { name: "Title" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "docs" }).getAttribute("href")).toBe("/control/code/acme/api/blob?path=docs/a.md");
    expect(screen.queryByRole("link", { name: "bad" })).toBeNull();
    expect((screen.getByRole("checkbox", { name: "Done" }) as HTMLInputElement).checked).toBe(true);
    expect(container.querySelector("pre")?.textContent).toContain("const a = 1;");
  });
});

describe("MergeBox", () => {
  it("asks to confirm, then merges the exact head commit", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    render(createElement(MergeBox, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "feature", canMerge: true, ready: true, blockedText: "" }));
    fireEvent.click(screen.getByRole("button", { name: "Squash" }));
    fireEvent.click(screen.getByRole("button", { name: "Squash and merge" }));
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm squash and merge" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String((fetcher.mock.calls[0][1] as RequestInit).body))).toEqual({ repository: "acme/api", number: 3, style: "squash", headSha: HEAD, deleteBranch: false });
    expect(await screen.findByRole("status")).toBeTruthy();
  });

  it("offers only the merge styles the repository allows, and starts on an allowed one", () => {
    render(createElement(MergeBox, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "feature", canMerge: true, ready: true, blockedText: "", allowedStyles: ["squash"] }));
    expect(screen.queryByRole("button", { name: "Merge commit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rebase" })).toBeNull();
    expect(screen.getByRole("button", { name: "Squash" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Squash and merge" })).toBeTruthy();
  });

  it("is disabled with the reason while the merge check isn't passing, and hidden for read-only roles", () => {
    const { rerender } = render(createElement(MergeBox, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "f", canMerge: true, ready: false, blockedText: "Merge check: Production: tests are still running." }));
    expect((screen.getByRole("button", { name: "Merge pull request" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Merge check: Production: tests are still running.")).toBeTruthy();
    rerender(createElement(MergeBox, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "f", canMerge: false, ready: true, blockedText: "" }));
    expect(screen.queryByRole("button", { name: "Merge pull request" })).toBeNull();
  });

  it("explains a refused merge", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false, error: "head_changed" }), { status: 409 })));
    render(createElement(MergeBox, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "f", canMerge: true, ready: true, blockedText: "" }));
    fireEvent.click(screen.getByRole("button", { name: "Merge pull request" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm merge pull request" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Someone pushed after this page loaded");
  });
});

describe("MergeBox merge queue", () => {
  it("offers Add to merge queue next to merging, and sends the chosen style and the exact head", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, data: { position: 2 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    render(createElement(MergeBox, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "f", baseRef: "main", canMerge: true, ready: true, blockedText: "", queueOffered: true }));
    fireEvent.click(screen.getByRole("button", { name: "Squash" }));
    fireEvent.click(screen.getByRole("button", { name: "Add to merge queue" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(fetcher.mock.calls[0][0]).toBe("/api/dashboard/forgejo-code/merge-queue");
    expect((fetcher.mock.calls[0][1] as RequestInit).method).toBe("POST");
    expect(JSON.parse(String((fetcher.mock.calls[0][1] as RequestInit).body))).toEqual({ repository: "acme/api", number: 3, style: "squash", headSha: HEAD, deleteBranch: false });
  });

  it("is not offered when the queue can't be read, and disabled while the merge check isn't passing", () => {
    const { rerender } = render(createElement(MergeBox, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "f", canMerge: true, ready: true, blockedText: "" }));
    expect(screen.queryByRole("button", { name: "Add to merge queue" })).toBeNull();
    rerender(createElement(MergeBox, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "f", canMerge: true, ready: false, blockedText: "Waiting on approval.", queueOffered: true }));
    expect((screen.getByRole("button", { name: "Add to merge queue" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows where a queued pull request stands instead of the merge button, with a way out", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    render(createElement(MergeBox, { repository: "acme/api", number: 3, headSha: HEAD, headRef: "f", baseRef: "main", canMerge: true, ready: true, blockedText: "", queueOffered: true, queue: { position: 2, total: 3, line: "Being tested together with the 1 ahead of it." } }));
    expect(screen.getByText("In the merge queue · 2 of 3")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Merge pull request" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Take out of the queue" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect((fetcher.mock.calls[0][1] as RequestInit).method).toBe("DELETE");
    expect(JSON.parse(String((fetcher.mock.calls[0][1] as RequestInit).body))).toEqual({ repository: "acme/api", number: 3 });
  });
});

describe("format helpers", () => {
  it("says how long ago and names languages", () => {
    const now = new Date("2026-12-03T12:00:00Z");
    expect(relativeTime("2026-12-03T11:00:00Z", now)).toBe("1 hour ago");
    expect(relativeTime("2026-12-01T12:00:00Z", now)).toBe("2 days ago");
    expect(languageOf("src/a.tsx")).toBe("TypeScript");
    expect(languageOf("Dockerfile.prod")).toBe("Dockerfile");
  });
});
