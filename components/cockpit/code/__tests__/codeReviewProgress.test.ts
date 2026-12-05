/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
import { ChangedFilesNav, ViewedCheckbox } from "../CodeReviewProgress";
import { TreeTable } from "../CodeViews";
import { languageColor, languageShares } from "../codeFormat";
import { diffFileDigest, viewedStorageKey } from "@/lib/integrations/forgejo/reviewMarks";
import { parseUnifiedDiff } from "@/lib/integrations/forgejo/unifiedDiff";

afterEach(() => { cleanup(); window.localStorage.clear(); });

const KEY = viewedStorageKey("Acme/API", 3);
const files = Array.from({ length: 8 }, (_, i) => ({ path: `src/file${i}.ts`, anchor: `f${i}`, status: i === 0 ? "added" : "modified", digest: `d${i}`, flagged: i === 1 }));

describe("Viewed marks", () => {
  it("keys marks by repository and number, case-insensitively", () => {
    expect(KEY).toBe("v19.code.viewed.acme/api#3");
  });

  it("fingerprints a file's diff so new changes un-view it", () => {
    const one = parseUnifiedDiff("diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b\n").files[0];
    const same = parseUnifiedDiff("diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b\n").files[0];
    const changed = parseUnifiedDiff("diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+c\n").files[0];
    expect(diffFileDigest(one)).toMatch(/^[0-9a-f]{8}$/);
    expect(diffFileDigest(one)).toBe(diffFileDigest(same));
    expect(diffFileDigest(one)).not.toBe(diffFileDigest(changed));
  });

  it("ticks a file, updates the progress list and folds the file away", () => {
    render(createElement("div", null,
      createElement(ChangedFilesNav, { storageKey: KEY, files }),
      createElement("details", { open: true, "data-testid": "card" }, createElement("summary", null, createElement(ViewedCheckbox, { storageKey: KEY, path: "src/file0.ts", digest: "d0" }))),
    ));
    expect(screen.getByText("0 of 8 files viewed")).toBeTruthy();
    expect(screen.getByLabelText("Flagged by the risk check")).toBeTruthy();
    act(() => { fireEvent.click(screen.getByRole("checkbox")); });
    expect(screen.getByText("1 of 8 files viewed")).toBeTruthy();
    expect((screen.getByTestId("card") as HTMLDetailsElement).open).toBe(false);
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? "{}")).toEqual({ "src/file0.ts": "d0" });
    act(() => { fireEvent.click(screen.getByRole("checkbox")); });
    expect(screen.getByText("0 of 8 files viewed")).toBeTruthy();
  });

  it("forgets a mark when the file's diff has changed since", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ "src/file2.ts": "old", "src/file3.ts": "d3" }));
    render(createElement(ChangedFilesNav, { storageKey: KEY, files }));
    expect(screen.getByText("1 of 8 files viewed")).toBeTruthy();
  });

  it("filters a long file list", () => {
    render(createElement(ChangedFilesNav, { storageKey: KEY, files }));
    fireEvent.change(screen.getByPlaceholderText("Filter files"), { target: { value: "file7" } });
    expect(screen.getAllByRole("link")).toHaveLength(1);
    fireEvent.change(screen.getByPlaceholderText("Filter files"), { target: { value: "nothing" } });
    expect(screen.getByText("No changed file matches.")).toBeTruthy();
  });

  it("survives unreadable saved marks", () => {
    window.localStorage.setItem(KEY, "not json");
    render(createElement(ChangedFilesNav, { storageKey: KEY, files: files.slice(0, 2) }));
    expect(screen.getByText("0 of 2 files viewed")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Filter files")).toBeNull();
  });
});

describe("languageShares", () => {
  it("turns bytes into percentages and folds tiny ones into Other", () => {
    const rows = languageShares([{ name: "TypeScript", bytes: 900 }, { name: "Shell", bytes: 97 }, { name: "Makefile", bytes: 2 }, { name: "Nix", bytes: 1 }]);
    expect(rows.map((row) => row.name)).toEqual(["TypeScript", "Shell", "Other"]);
    expect(rows[0].percent).toBeCloseTo(90);
    expect(rows[2].percent).toBeCloseTo(0.3);
    expect(rows[0].color).toBe("#3178c6");
    expect(languageShares([])).toEqual([]);
  });

  it("gives unknown languages a stable colour", () => {
    expect(languageColor("Zig")).toBe(languageColor("Zig"));
    expect(languageColor("Zig")).toMatch(/^hsl\(/);
  });
});

describe("TreeTable last change", () => {
  it("shows the commit that last touched each entry and when", () => {
    const sha = "b".repeat(40);
    render(createElement(TreeTable, {
      entries: [{ name: "src", path: "src", kind: "dir", size: null, lastCommitSha: sha, lastCommitAt: "2026-12-04T12:00:00Z" }, { name: "a.ts", path: "a.ts", kind: "file", size: 10 }],
      hrefFor: (entry) => `/x/${entry.path}`,
      commitTitles: { [sha]: "Harden login" },
      now: new Date("2026-12-05T12:00:00Z"),
    }));
    expect(screen.getByText("Harden login")).toBeTruthy();
    expect(screen.getByText("1 day ago")).toBeTruthy();
  });
});
