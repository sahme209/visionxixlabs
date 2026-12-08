import { describe, expect, it } from "vitest";
import type { CommitCompare } from "@/lib/connectors/github/githubWriteClient";
import { compareUrl, firstRelease, notKnown, rollbackLine, sameCommit, summarizeChanges, SHOWN_COMMITS } from "../hostingReleaseChanges";

const sha = (c: string) => c.repeat(40);
const commit = (i: number) => ({ sha: (i.toString(16).padStart(2, "0")).repeat(20), message: `Change ${i}\n\nbody`, author: "dana" });
const cmp = (p: Partial<CommitCompare>): CommitCompare => ({ status: "ahead", aheadBy: 0, behindBy: 0, commits: [], files: [], ...p });

describe("summarizeChanges", () => {
  it("lists new commits newest first with titles only, and counts files and lines", () => {
    const c = summarizeChanges(sha("a"), sha("b"), cmp({
      aheadBy: 3, commits: [commit(1), commit(2), commit(3)],
      files: [{ filename: "a.ts", status: "modified", additions: 2, deletions: 1 }, { filename: "b.ts", status: "added", additions: 40, deletions: 0 }],
    }), null);
    expect(c.verdict).toBe("forward");
    expect(c.added.map((x) => x.title)).toEqual(["Change 3", "Change 2", "Change 1"]);
    expect(c.files?.top[0]?.name).toBe("b.ts");
    expect(c.sentence).toBe("3 commits since aaaaaaa, changing 2 files (+42 −1).");
  });

  it("keeps GitHub's total even when the list is cut", () => {
    const many = Array.from({ length: 30 }, (_, i) => commit(i));
    const c = summarizeChanges(sha("a"), sha("b"), cmp({ aheadBy: 140, commits: many }), null);
    expect(c.added).toHaveLength(SHOWN_COMMITS);
    expect(c.addedCount).toBe(140);
  });

  it("says a rollback goes back, listing what leaves from the reverse compare", () => {
    const c = summarizeChanges(sha("a"), sha("b"), cmp({ status: "behind", behindBy: 2 }), cmp({ aheadBy: 2, commits: [commit(1), commit(2)] }));
    expect(c.verdict).toBe("back");
    expect(c.removedCount).toBe(2);
    expect(c.removed.map((x) => x.title)).toEqual(["Change 2", "Change 1"]);
    expect(c.sentence).toContain("Goes back 2 commits from aaaaaaa");
    expect(rollbackLine(c)).toBe("Takes out 2 commits.");
    const withFiles = summarizeChanges(sha("a"), sha("b"), cmp({ status: "behind", behindBy: 1 }), cmp({ aheadBy: 1, commits: [commit(1)], files: [{ filename: "new.ts", status: "added", additions: 9, deletions: 2 }] }));
    expect(withFiles.files?.top[0]).toEqual({ name: "new.ts", status: "removed", additions: 2, deletions: 9 });
  });

  it("names both sides of a different line of history", () => {
    const c = summarizeChanges(sha("a"), sha("b"), cmp({ status: "diverged", aheadBy: 1, behindBy: 4, commits: [commit(1)] }), null);
    expect(c.verdict).toBe("diverged");
    expect(c.sentence).toContain("1 commit it didn't have and 4 commits left out");
    expect(rollbackLine(c)).toBe("Takes out 4 commits and brings back 1 commit not in what's live.");
  });

  it("never says nothing changed when GitHub didn't answer", () => {
    const c = summarizeChanges(sha("a"), sha("b"), null, null);
    expect(c.verdict).toBe("not_known");
    expect(c.sentence).toMatch(/not known/);
    expect(rollbackLine(c)).toBeNull();
  });

  it("treats identical commits as no code change", () => {
    expect(summarizeChanges(sha("a"), sha("a"), null, null).verdict).toBe("same");
    expect(summarizeChanges(sha("a"), sha("b"), cmp({ status: "identical" }), null).verdict).toBe("same");
    expect(rollbackLine(sameCommit(sha("a")))).toMatch(/no code changes/);
  });

  it("marks GitHub's 300-file cap", () => {
    const files = Array.from({ length: 300 }, (_, i) => ({ filename: `f${i}`, status: "modified", additions: 1, deletions: 0 }));
    expect(summarizeChanges(sha("a"), sha("b"), cmp({ aheadBy: 1, files }), null).sentence).toContain("300+ files");
  });
});

describe("other answers", () => {
  it("first release, not known reasons and compare links", () => {
    expect(firstRelease(sha("a"), "Production").sentence).toBe("The first release in Production; nothing before it to compare with.");
    expect(notKnown(sha("a"), sha("b"), "not_connected").sentence).toMatch(/can't read this repository/);
    expect(compareUrl("acme/web", sha("a"), sha("b"))).toBe(`https://github.com/acme/web/compare/${sha("a")}...${sha("b")}`);
    expect(compareUrl("acme/web/../x", sha("a"), sha("b"))).toBeNull();
    expect(compareUrl("acme/web", "main", sha("b"))).toBeNull();
  });
});
