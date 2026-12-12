import { describe, expect, it } from "vitest";
import { autoRequestDue, isReactionSubject, MAX_REVIEW_REQUESTS, ownersToRequest, reactionsBySubject, reviewerSentence, reviewerSummary, savedReplyRefusal, summarizeReactions } from "../reviewRequests";

const owners = (files: Array<[string, string[]]>, complete = true) => ({ fileFound: true, complete, files: files.map(([path, list]) => ({ path, owners: list })) });

describe("ownersToRequest", () => {
  it("asks every owner of a changed file once, never the author, V19 or anyone already asked or who reviewed", () => {
    const result = ownersToRequest({
      owners: owners([["a.ts", ["dana", "lee", "author"]], ["b.ts", ["Dana", "sam", "v19-bot", "kim"]]]),
      author: "Author",
      botLogin: "v19-bot",
      alreadyRequested: ["sam"],
      reviewed: ["KIM"],
    });
    expect(result).toEqual(["dana", "lee"]);
  });
  it("asks nobody when the owners couldn't be read in full or there's no CODEOWNERS file", () => {
    expect(ownersToRequest({ owners: owners([["a.ts", ["dana"]]], false), author: "x", botLogin: null, alreadyRequested: [], reviewed: [] })).toEqual([]);
    expect(ownersToRequest({ owners: { fileFound: false, complete: true, files: [] }, author: "x", botLogin: null, alreadyRequested: [], reviewed: [] })).toEqual([]);
    expect(ownersToRequest({ owners: null, author: "x", botLogin: null, alreadyRequested: [], reviewed: [] })).toEqual([]);
  });
  it("caps the request at GitHub's 15 people and drops anything that isn't a login", () => {
    const many = Array.from({ length: 30 }, (_, i) => `user${i}`);
    expect(ownersToRequest({ owners: owners([["a", [...many, "bad login!"]]]), author: "x", botLogin: null, alreadyRequested: [], reviewed: [] })).toHaveLength(MAX_REVIEW_REQUESTS);
  });
});

describe("autoRequestDue", () => {
  const now = Date.parse("2026-12-12T10:00:00Z");
  it("is due only for open, non-draft pull requests opened in the last 15 minutes", () => {
    expect(autoRequestDue({ state: "open", draft: false, createdAt: "2026-12-12T09:50:00Z" }, now)).toBe(true);
    expect(autoRequestDue({ state: "open", draft: false, createdAt: "2026-12-12T09:40:00Z" }, now)).toBe(false);
    expect(autoRequestDue({ state: "open", draft: true, createdAt: "2026-12-12T09:55:00Z" }, now)).toBe(false);
    expect(autoRequestDue({ state: "closed", draft: false, createdAt: "2026-12-12T09:55:00Z" }, now)).toBe(false);
    expect(autoRequestDue({ state: "open", draft: false, createdAt: null }, now)).toBe(false);
    expect(autoRequestDue({ state: "open", draft: false, createdAt: "2026-12-12T10:05:00Z" }, now)).toBe(false);
  });
});

describe("reviewerSummary", () => {
  it("keeps each reviewer's deciding answer, shows who is still waiting and puts change requests first", () => {
    const lines = reviewerSummary({
      requested: ["kim", "lee"],
      reviews: [
        { login: "dana", state: "APPROVED", stale: false },
        { login: "dana", state: "COMMENT", stale: false },
        { login: "sam", state: "REQUEST_CHANGES", stale: false },
        { login: "lee", state: "APPROVED", stale: true },
        { login: "author", state: "COMMENT", stale: false },
        { login: "kim", state: "REQUEST_REVIEW", stale: false },
      ],
      owners: ["dana", "kim"],
      author: "Author",
    });
    expect(lines.map((line) => [line.login, line.state, line.owner])).toEqual([
      ["sam", "changes_requested", false],
      ["kim", "waiting", true],
      ["lee", "waiting", false],
      ["dana", "approved", true],
    ]);
    expect(reviewerSentence(lines, ["zoe"])).toBe("1 asked for changes, 2 still to answer, 1 approved, 1 code owner hasn't been asked.");
  });
  it("says so when nobody has been asked", () => {
    expect(reviewerSentence([], [])).toBe("Nobody has been asked for a review yet.");
    expect(reviewerSentence(reviewerSummary({ requested: [], reviews: [{ login: "a", state: "COMMENT", stale: false }], owners: [], author: "x" }), [])).toBe("Only comments so far.");
  });
});

describe("reactions", () => {
  it("accepts only pull, issue and comment subjects", () => {
    expect(isReactionSubject("pull:12")).toBe(true);
    expect(isReactionSubject("comment:345")).toBe(true);
    expect(isReactionSubject("issue:0")).toBe(false);
    expect(isReactionSubject("repo:1")).toBe(false);
    expect(isReactionSubject("pull:1;drop")).toBe(false);
  });
  it("counts per reaction in GitHub's order and marks the viewer's own", () => {
    const counts = summarizeReactions([
      { emoji: "rocket", userId: "u1", userName: "Dana" },
      { emoji: "+1", userId: "u2", userName: "Lee" },
      { emoji: "+1", userId: "u1", userName: "Dana" },
    ], "u1");
    expect(counts.map((c) => [c.key, c.count, c.mine])).toEqual([["+1", 2, true], ["rocket", 1, true]]);
    expect(counts[0].names).toEqual(["Lee", "Dana"]);
    const grouped = reactionsBySubject([{ subject: "pull:1", emoji: "eyes", userId: "u2", userName: "Lee" }], "u1");
    expect(grouped["pull:1"][0]).toMatchObject({ key: "eyes", count: 1, mine: false });
  });
});

describe("savedReplyRefusal", () => {
  it("needs a short name and a body", () => {
    expect(savedReplyRefusal(" ", "x")).toBe("title_required");
    expect(savedReplyRefusal("x".repeat(81), "x")).toBe("title_too_long");
    expect(savedReplyRefusal("Thanks", "  ")).toBe("body_required");
    expect(savedReplyRefusal("Thanks", "x".repeat(10_001))).toBe("body_too_long");
    expect(savedReplyRefusal("Thanks", "Thanks for the fix!")).toBeNull();
  });
});
