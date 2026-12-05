import { describe, expect, it } from "vitest";
import { refNameProblem, releaseNotes, repoActivity, weekStart } from "../repoActivity";
import type { CodeCommitStat, CodePull } from "../forgejoCodeClient";

const commit = (over: Partial<CodeCommitStat>): CodeCommitStat => ({ sha: "a".repeat(40), title: "t", authorLogin: null, authorName: "Someone", date: null, additions: 0, deletions: 0, ...over } as CodeCommitStat);
const pull = (number: number, over: Partial<CodePull>): CodePull => ({ number, title: `PR ${number}`, state: "merged", authorLogin: "lee", baseRef: "main", mergedAt: "2026-12-01T00:00:00Z", ...over } as CodePull);

describe("weekStart", () => {
  it("returns Monday 00:00 UTC", () => {
    expect(weekStart(new Date("2026-12-05T18:00:00Z")).toISOString()).toBe("2026-11-30T00:00:00.000Z"); // Saturday
    expect(weekStart(new Date("2026-11-30T00:00:00Z")).toISOString()).toBe("2026-11-30T00:00:00.000Z"); // Monday
    expect(weekStart(new Date("2026-12-06T23:59:00Z")).toISOString()).toBe("2026-11-30T00:00:00.000Z"); // Sunday
  });
});

describe("repoActivity", () => {
  const now = new Date("2026-12-05T12:00:00Z");
  it("counts weekly, by weekday and per person, newest week last", () => {
    const activity = repoActivity([
      commit({ authorLogin: "lee", authorName: "Lee", date: "2026-12-04T10:00:00Z", additions: 10, deletions: 2 }),
      commit({ authorLogin: "LEE", authorName: "Lee K", date: "2026-11-24T10:00:00Z", additions: 5 }),
      commit({ authorLogin: null, authorName: "Ana", date: "2026-12-01T09:00:00Z", additions: 100, deletions: -4 }),
      commit({ authorLogin: null, authorName: "  ", date: "bad-date" }),
      commit({ authorLogin: "old", authorName: "Old", date: "2024-01-01T00:00:00Z" }),
    ], now, 4);
    expect(activity.weeks).toEqual(["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"]);
    expect(activity.weekly).toEqual([0, 0, 1, 2]);
    expect(activity.byWeekday).toEqual([1, 2, 0, 0, 1, 0, 0]);
    expect(activity.commitsRead).toBe(5);
    expect(activity.since).toBe("2024-01-01T00:00:00.000Z");
    const lee = activity.contributors[0];
    expect(lee).toMatchObject({ key: "lee", login: "lee", commits: 2, additions: 15, deletions: 2, firstAt: "2026-11-24T10:00:00.000Z", lastAt: "2026-12-04T10:00:00.000Z", weekly: [0, 0, 1, 1] });
    expect(activity.contributors.find((row) => row.name === "Ana")).toMatchObject({ commits: 1, additions: 100, deletions: 0 });
    expect(activity.contributors.find((row) => row.key === "unknown")).toMatchObject({ commits: 1, firstAt: null });
    expect(activity.contributors.find((row) => row.key === "old")?.weekly).toEqual([0, 0, 0, 0]);
  });
  it("sorts ties by lines changed, then name", () => {
    const activity = repoActivity([commit({ authorName: "Bo", additions: 1 }), commit({ authorName: "Al", additions: 1 }), commit({ authorName: "Cy", additions: 9 })], now);
    expect(activity.contributors.map((row) => row.name)).toEqual(["Cy", "Al", "Bo"]);
    expect(activity.since).toBeNull();
  });
});

describe("releaseNotes", () => {
  it("lists pulls merged into the target since the previous release, and first-time contributors", () => {
    const notes = releaseNotes({
      tag: "v1.2.0", target: "main", previousTag: "v1.1.0", since: "2026-11-20T00:00:00Z", compareHref: "/control/code/acme/api/compare/v1.1.0...v1.2.0",
      pulls: [
        pull(3, { title: "Add  search\n", mergedAt: "2026-12-02T00:00:00Z" }),
        pull(2, { authorLogin: "ana", mergedAt: "2026-11-25T00:00:00Z" }),
        pull(1, { mergedAt: "2026-11-01T00:00:00Z" }),
        pull(4, { baseRef: "dev", authorLogin: "kim" }),
        pull(5, { state: "closed", mergedAt: null, authorLogin: "zed" }),
      ],
      commits: [],
    });
    expect(notes).toBe([
      "## What's changed", "",
      "- PR 2 by @ana in #2",
      "- Add search by @lee in #3",
      "", "## New contributors", "",
      "- @ana made their first contribution in #2",
      "", "**Full changelog**: [v1.1.0...v1.2.0](/control/code/acme/api/compare/v1.1.0...v1.2.0)",
    ].join("\n"));
  });
  it("falls back to commit titles, newest first, then to no changes", () => {
    const commits = [{ title: "first", sha: "1".repeat(40) }, { title: "second", sha: "2".repeat(40) }];
    expect(releaseNotes({ tag: "v1", target: "main", previousTag: null, since: null, pulls: [], commits, compareHref: null })).toBe("## What's changed\n\n- second (2222222)\n- first (1111111)");
    expect(releaseNotes({ tag: "v1", target: "main", previousTag: "v0", since: null, pulls: [], commits: [], compareHref: null })).toBe("## What's changed\n\n- No changes since the previous release.");
  });
  it("names no new contributors on a first release", () => {
    expect(releaseNotes({ tag: "v1", target: "main", previousTag: null, since: null, pulls: [pull(1, {})], commits: [], compareHref: null })).not.toContain("New contributors");
  });
});

describe("refNameProblem", () => {
  it("accepts normal names", () => {
    for (const name of ["v1.2.0", "release/2026-12", "feature/x_y", "v1.0.0-rc.1"]) expect(refNameProblem(name)).toBeNull();
  });
  it("refuses what git refuses", () => {
    for (const name of ["", "a b", "a~1", "a^", "a:b", "a?", "a*", "a[", "a\\b", "a..b", "a@{1}", "a//b", "@", "-x", "/x", "x/", "x.", "x.lock", ".hidden", "a/.b", "x".repeat(201)]) expect(refNameProblem(name), name).not.toBeNull();
  });
});
