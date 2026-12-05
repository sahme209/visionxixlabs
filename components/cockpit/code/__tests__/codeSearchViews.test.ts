/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
import { CodeResults, IssueResults } from "../CodeSearchView";
import { CodeShortcut } from "../CodeFinder";
import { SINGLE_KEY_STORAGE_KEY } from "../../CockpitCommandMenu";

afterEach(() => { cleanup(); vi.clearAllMocks(); window.localStorage.clear(); });

describe("CodeResults", () => {
  it("links each file and line and highlights the match", () => {
    render(createElement(CodeResults, { results: [{ owner: "acme", name: "api", ref: "main", path: "src/pay/retry.ts", pathHit: true, totalHits: 7, hits: [{ line: 12, text: "const retry = 1", ranges: [[6, 11]] }] }] }));
    expect(screen.getByRole("link", { name: "src/pay/retry.ts" }).getAttribute("href")).toBe("/control/code/acme/api/blob?ref=main&path=src%2Fpay%2Fretry.ts");
    const line = screen.getByRole("link", { name: "Line 12: const retry = 1" });
    expect(line.getAttribute("href")).toBe("/control/code/acme/api/blob?ref=main&path=src%2Fpay%2Fretry.ts#L12");
    expect(line.querySelector("mark")?.textContent).toBe("retry");
    expect(screen.getByText("6 more in this file")).toBeTruthy();
  });
});

describe("IssueResults", () => {
  it("shows state, repository and links to the V19 page", () => {
    render(createElement(IssueResults, { now: new Date("2026-12-05T12:00:00Z"), hits: [
      { owner: "acme", name: "api", number: 9, title: "Add retries", state: "merged", author: "kim", labels: [], comments: 3, updatedAt: "2026-12-05T10:00:00Z", kind: "pull" },
      { owner: "acme", name: "web", number: 4, title: "Retry banner", state: "open", author: "lee", labels: [{ name: "bug", color: "e11d21" }], comments: 0, updatedAt: null, kind: "issue" },
    ] }));
    expect(screen.getByRole("link", { name: "Add retries" }).getAttribute("href")).toBe("/control/code/acme/api/pulls/9");
    expect(screen.getByRole("link", { name: "Retry banner" }).getAttribute("href")).toBe("/control/code/acme/web/issues/4");
    expect(screen.getByLabelText("Merged")).toBeTruthy();
    expect(screen.getByText(/acme\/api#9 · kim · updated/)).toBeTruthy();
  });
});

describe("CodeShortcut", () => {
  it("jumps on its key, but not while typing, after g, or when single-key shortcuts are off", () => {
    render(createElement("div", null, createElement(CodeShortcut, { keyName: "t", href: "/find" }), createElement("input", { "aria-label": "field" })));
    fireEvent.keyDown(window, { key: "t" });
    expect(push).toHaveBeenCalledExactlyOnceWith("/find");
    push.mockClear();
    fireEvent.keyDown(screen.getByLabelText("field"), { key: "t" });
    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "t" });
    expect(push).not.toHaveBeenCalled();
    window.localStorage.setItem(SINGLE_KEY_STORAGE_KEY, "off");
    fireEvent.keyDown(window, { key: "x" });
    fireEvent.keyDown(window, { key: "t" });
    expect(push).not.toHaveBeenCalled();
  });
});
