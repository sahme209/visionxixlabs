/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh, replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
import { BranchTable, CommitList, ReleaseList, TagList } from "../CodeHistoryViews";
import { BranchDeleteButton } from "../CodeHistoryBits";
import type { BranchRow } from "@/lib/integrations/forgejo/history";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const now = new Date("2026-12-05T12:00:00Z");
const A = "a".repeat(40);
const B = "b".repeat(40);
const branch = (over: Partial<BranchRow>): BranchRow => ({ name: "feature/x", protected: false, sha: A, message: "Add x", updatedAt: "2026-12-04T00:00:00Z", isDefault: false, ahead: 2, behind: 1, pull: null, ...over });

describe("CommitList", () => {
  it("groups commits by day and links titles, SHAs and file browsing", () => {
    render(createElement(CommitList, { owner: "acme", name: "api", now, checks: { [A]: "failure", [B]: "success" }, commits: [
      { sha: A, title: "Fix retry", message: "Fix retry", authorName: "Lee", authorLogin: "lee", date: "2026-12-04T10:00:00Z" },
      { sha: B, title: "Add backoff", message: "Add backoff", authorName: "Sam", authorLogin: "sam", date: "2026-12-02T10:00:00Z" },
    ] }));
    expect(screen.getByText(/Commits on Dec 4, 2026/)).toBeTruthy();
    expect(screen.getByText(/Commits on Dec 2, 2026/)).toBeTruthy();
    expect(screen.getByText("Fix retry").getAttribute("href")).toBe(`/control/code/acme/api/commit/${A}`);
    expect(screen.getByText("aaaaaaa").getAttribute("href")).toBe(`/control/code/acme/api/commit/${A}`);
    expect(screen.getByLabelText("Checks failed")).toBeTruthy();
    expect(screen.getByLabelText("Checks passed")).toBeTruthy();
    expect(screen.getByLabelText("Browse files at aaaaaaa").getAttribute("href")).toBe(`/control/code/acme/api?ref=${A}`);
  });
});

describe("BranchTable", () => {
  it("shows default and protected pills, ahead/behind, pull links and delete reasons", () => {
    render(createElement(BranchTable, { owner: "acme", name: "api", now, canDelete: true, rows: [
      branch({ name: "main", isDefault: true, ahead: 0, behind: 0 }),
      branch({ name: "release", protected: true }),
      branch({ name: "feature/x", pull: { number: 7, title: "Add x", state: "open" } }),
      branch({ name: "feature/y" }),
    ] }));
    expect(screen.getByText("Default")).toBeTruthy();
    expect(screen.getByText("Protected")).toBeTruthy();
    expect(screen.getAllByLabelText("1 commits behind, 2 ahead").length).toBe(3);
    expect(screen.getByText(/#7 Add x/).closest("a")?.getAttribute("href")).toBe("/control/code/acme/api/pulls/7");
    expect(screen.getAllByText("New pull request").length).toBe(2);
    expect((screen.getByLabelText("Delete branch main") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByLabelText("Delete branch main").getAttribute("title")).toMatch(/default branch/);
    expect((screen.getByLabelText("Delete branch release") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Delete branch feature/x") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Delete branch feature/y") as HTMLButtonElement).disabled).toBe(false);
  });
  it("hides delete buttons for roles that can't delete", () => {
    render(createElement(BranchTable, { owner: "acme", name: "api", now, canDelete: false, rows: [branch({})] }));
    expect(screen.queryByLabelText("Delete branch feature/x")).toBeNull();
    expect(screen.getByText("History").getAttribute("href")).toContain("/commits?ref=feature%2Fx");
  });
});

describe("BranchDeleteButton", () => {
  it("deletes at the seen SHA, then offers Restore", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(BranchDeleteButton, { repository: "acme/api", branch: "feature/y", sha: A, blockedReason: null }));
    fireEvent.click(screen.getByLabelText("Delete branch feature/y"));
    await waitFor(() => expect(screen.getByText("Restore")).toBeTruthy());
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ repository: "acme/api", action: "delete", branch: "feature/y", sha: A });
    fireEvent.click(screen.getByText("Restore"));
    await waitFor(() => expect(screen.getByLabelText("Delete branch feature/y")).toBeTruthy());
    expect(JSON.parse((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as string).action).toBe("restore");
    expect(refresh).toHaveBeenCalledTimes(2);
  });
  it("explains a refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "head_changed" }), { status: 409 })));
    render(createElement(BranchDeleteButton, { repository: "acme/api", branch: "feature/y", sha: A, blockedReason: null }));
    fireEvent.click(screen.getByLabelText("Delete branch feature/y"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/pushed to this branch/));
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("ReleaseList and TagList", () => {
  const tags = [{ name: "v1.1.0-rc.1", sha: B, message: "", zipUrl: null, tarUrl: null }, { name: "v1.0.1", sha: A, message: "Patch\nmore", zipUrl: "https://code.example.com/acme/api/archive/v1.0.1.zip", tarUrl: "https://code.example.com/acme/api/archive/v1.0.1.tar.gz" }];
  it("marks the latest stable release, pre-releases, assets and deploy links", () => {
    render(createElement(ReleaseList, { owner: "acme", name: "api", now, tags, releases: [
      { id: 3, tag: "v1.1.0-rc.1", target: "main", name: "1.1 RC", body: "", draft: false, prerelease: true, publishedAt: "2026-12-04T00:00:00Z", author: "sam", assets: [] },
      { id: 2, tag: "v1.0.1", target: "main", name: "CarPilot 1.0.1", body: "Fixes **retry**", draft: false, prerelease: false, publishedAt: "2026-12-01T00:00:00Z", author: "sam", assets: [{ id: 9, name: "checksums.txt", size: 2048, downloads: 1, url: "https://code.example.com/a/checksums.txt" }] },
    ] }));
    expect(screen.getAllByText("Latest").length).toBe(1);
    expect(screen.getByText("Latest").closest("li")?.textContent).toContain("CarPilot 1.0.1");
    expect(screen.getByText("Pre-release")).toBeTruthy();
    expect(screen.getByText("No release notes.")).toBeTruthy();
    expect(screen.getByText("checksums.txt").getAttribute("href")).toBe("https://code.example.com/a/checksums.txt");
    expect(screen.getByText("1 download")).toBeTruthy();
    expect(screen.getByText("Source code (zip)").getAttribute("href")).toContain("v1.0.1.zip");
    expect(screen.getByText(/Deploy v1.0.1 with V19 Hosting/).closest("a")?.getAttribute("href")).toContain("v1.0.1");
  });
  it("lists tags with commit, archives and deploy", () => {
    render(createElement(TagList, { owner: "acme", name: "api", tags }));
    expect(screen.getByText("v1.0.1").getAttribute("href")).toBe("/control/code/acme/api?ref=v1.0.1");
    expect(screen.getByText("Patch")).toBeTruthy();
    expect(screen.getByText("aaaaaaa").getAttribute("href")).toBe(`/control/code/acme/api/commit/${A}`);
    expect(screen.getAllByText("zip").length).toBe(1);
    expect(screen.getAllByText("Deploy").length).toBe(2);
  });
});
