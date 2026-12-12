import { describe, expect, it } from "vitest";
import { changedFilesDigest, commitListDigest, compareDigest, DIGEST_LIMITS, isSafeGitRef, pullDigest, pullListDigest } from "../repositoryReadDigests";

const pull = { number: 12, title: "Add search", user: { login: "dana" }, head: { ref: "v19/search", sha: "abc" }, base: { ref: "main" }, state: "open", draft: false, updated_at: "2026-12-11T10:00:00Z", html_url: "https://github.com/a/b/pull/12", body: "Adds a search box.", mergeable_state: "clean", additions: 10, deletions: 2, changed_files: 2 };

describe("repositoryReadDigests", () => {
  it("lists pull requests and says when there are more than it shows", () => {
    const many = Array.from({ length: DIGEST_LIMITS.pulls + 1 }, (_, i) => ({ ...pull, number: i + 1 }));
    const digest = pullListDigest(many);
    expect(digest.pullRequests).toHaveLength(DIGEST_LIMITS.pulls);
    expect(digest.more).toBe(true);
    expect(pullListDigest([pull, { title: "no number" }, null]).pullRequests).toEqual([expect.objectContaining({ number: 12, author: "dana", head: "v19/search", base: "main", state: "open" })]);
    expect(pullListDigest({ message: "Not Found" })).toEqual({ pullRequests: [], more: false });
  });

  it("calls a merged pull request merged, not closed", () => {
    expect(pullListDigest([{ ...pull, state: "closed", merged_at: "2026-12-11T11:00:00Z" }]).pullRequests[0].state).toBe("merged");
  });

  it("never shows the diff of a path that can hold secrets", () => {
    const digest = changedFilesDigest([
      { filename: ".env.production", status: "modified", additions: 1, deletions: 1, patch: "+API_KEY=sk-live-123" },
      { filename: "src/a.ts", status: "renamed", previous_filename: ".env", additions: 0, deletions: 0, patch: "+x" },
      { filename: "src/b.ts", status: "modified", additions: 1, deletions: 0, patch: "+const b = 1;" },
    ]);
    expect(digest.files[0]).toMatchObject({ path: ".env.production", patch: null });
    expect(digest.files[1]).toMatchObject({ previousPath: ".env", patch: null });
    expect(digest.files[2].patch).toBe("+const b = 1;");
    expect(JSON.stringify(digest)).not.toContain("sk-live-123");
  });

  it("keeps diffs inside one shared budget and says what it cut", () => {
    const big = "+".repeat(DIGEST_LIMITS.patchPerFile + 50);
    const files = Array.from({ length: 12 }, (_, i) => ({ filename: `src/f${i}.ts`, status: "modified", additions: 1, deletions: 0, patch: big }));
    const digest = changedFilesDigest(files);
    expect(digest.files[0].patch).toHaveLength(DIGEST_LIMITS.patchPerFile + 1);
    expect(digest.files[0].patchNote).toMatch(/cut short/);
    const shown = digest.files.reduce((sum, file) => sum + (file.patch?.length ?? 0), 0);
    expect(shown).toBeLessThanOrEqual(DIGEST_LIMITS.patchTotal + digest.files.length);
    expect(digest.files.at(-1)).toMatchObject({ patch: null, patchNote: expect.stringMatching(/budget/) });
    expect(changedFilesDigest([{ filename: "logo.png", status: "added" }]).files[0].patchNote).toMatch(/No text diff/);
    expect(changedFilesDigest(Array.from({ length: DIGEST_LIMITS.files + 1 }, (_, i) => ({ filename: `f${i}` }))).more).toBe(true);
  });

  it("builds a pull request digest and names the parts that could not be read", () => {
    const digest = pullDigest({
      pull,
      files: [{ filename: "src/search.ts", status: "added", additions: 10, deletions: 0, patch: "+export const search = 1;" }],
      reviews: [{ user: { login: "lee" }, state: "CHANGES_REQUESTED", body: "Please add a test.", submitted_at: "2026-12-11T10:30:00Z" }, { user: { login: "me" }, state: "PENDING" }],
      reviewComments: null,
      comments: [{ user: { login: "ci-bot" }, body: "x".repeat(DIGEST_LIMITS.commentText + 10), created_at: "2026-12-11T10:40:00Z" }],
    });
    expect(digest).not.toBeNull();
    expect(digest!.pullRequest).toMatchObject({ number: 12, headSha: "abc", mergeableState: "clean", changedFiles: 2, body: "Adds a search box." });
    expect(digest!.reviews).toEqual([{ by: "lee", state: "changes_requested", body: "Please add a test.", at: "2026-12-11T10:30:00Z" }]);
    expect(digest!.comments[0].body).toHaveLength(DIGEST_LIMITS.commentText + 1);
    expect(digest!.unread).toEqual(["reviewComments"]);
    expect(digest!.moreFiles).toBe(true);
    expect(pullDigest({ pull: { message: "Not Found" }, files: null, reviews: null, reviewComments: null, comments: null })).toBeNull();
  });

  it("keeps the newest review comments with their file and line", () => {
    const comments = Array.from({ length: DIGEST_LIMITS.comments + 5 }, (_, i) => ({ user: { login: "lee" }, path: "src/a.ts", line: i + 1, body: `c${i}`, created_at: "t" }));
    const digest = pullDigest({ pull, files: [], reviews: [], reviewComments: comments, comments: [] })!;
    expect(digest.reviewComments).toHaveLength(DIGEST_LIMITS.comments);
    expect(digest.reviewComments.at(-1)).toMatchObject({ path: "src/a.ts", line: DIGEST_LIMITS.comments + 5, body: `c${DIGEST_LIMITS.comments + 4}` });
  });

  it("summarises commits by their first line", () => {
    const digest = commitListDigest([{ sha: "0123456789abcdef0123", commit: { message: "Fix login\n\nLong body", author: { name: "Dana", date: "2026-12-10T09:00:00Z" } }, author: { login: "dana" } }, { commit: {} }]);
    expect(digest).toEqual({ commits: [{ sha: "0123456789ab", message: "Fix login", author: "dana", at: "2026-12-10T09:00:00Z" }], more: false });
  });

  it("describes how one ref differs from another", () => {
    const digest = compareDigest({ status: "ahead", ahead_by: 2, behind_by: 0, total_commits: 2, commits: [{ sha: "a".repeat(40), commit: { message: "one", author: { name: "D" } } }, { sha: "b".repeat(40), commit: { message: "two", author: { name: "D" } } }], files: [{ filename: "src/a.ts", status: "modified", additions: 1, deletions: 1, patch: "-a\n+b" }] });
    expect(digest).toMatchObject({ status: "ahead", aheadBy: 2, behindBy: 0, totalCommits: 2, moreCommits: false, moreFiles: false });
    expect(digest.commits.map(commit => commit.message)).toEqual(["one", "two"]);
    expect(compareDigest({ total_commits: 400, commits: [{ sha: "c".repeat(40), commit: { message: "x" } }] }).moreCommits).toBe(true);
  });

  it("accepts ordinary refs and refuses ones that could change the request", () => {
    for (const ref of ["main", "v19/fix-login", "release-1.2", "0123abc", "feature/a_b"]) expect(isSafeGitRef(ref)).toBe(true);
    for (const ref of ["", "a..b", "a b", "/main", "main/", "-x", "a?b", "a:b", "a~1", "a^", "a*", "a[", "a\\b", "x".repeat(256)]) expect(isSafeGitRef(ref)).toBe(false);
  });
});
