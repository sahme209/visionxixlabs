import type { CodeCommitStat, CodePull } from "./forgejoCodeClient";

/**
 * Pure helpers for V19 Code: contributor activity from commits, release
 * notes from merged pull requests, and git's rules for branch and tag names.
 */

const DAY = 86_400_000;
const WEEK = 7 * DAY;

/** Monday 00:00 UTC of the week `at` falls in. */
export function weekStart(at: Date): Date {
  const day = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);
}

export interface ContributorRow {
  key: string;
  login: string | null;
  name: string;
  commits: number;
  additions: number;
  deletions: number;
  firstAt: string | null;
  lastAt: string | null;
  /** Commits per week, oldest first, over the same weeks as `weeks`. */
  weekly: number[];
}

export interface RepoActivity {
  /** Monday of each week shown, oldest first (YYYY-MM-DD). */
  weeks: string[];
  /** Commits per week across everyone. */
  weekly: number[];
  /** Commits by weekday, Monday first (UTC). */
  byWeekday: number[];
  contributors: ContributorRow[];
  commitsRead: number;
  /** Oldest commit date in what was read; activity before it isn't counted. */
  since: string | null;
}

/** Who committed how much, and when, over the last `weekCount` weeks (contributor totals cover every commit read). */
export function repoActivity(commits: CodeCommitStat[], now: Date, weekCount = 26): RepoActivity {
  const lastWeek = weekStart(now).getTime();
  const firstWeek = lastWeek - (weekCount - 1) * WEEK;
  const weeks = Array.from({ length: weekCount }, (_, index) => new Date(firstWeek + index * WEEK).toISOString().slice(0, 10));
  const weekly = new Array<number>(weekCount).fill(0);
  const byWeekday = new Array<number>(7).fill(0);
  const people = new Map<string, ContributorRow>();
  let since: string | null = null;
  for (const commit of commits) {
    const key = (commit.authorLogin ?? commit.authorName).trim().toLowerCase() || "unknown";
    const row = people.get(key) ?? { key, login: commit.authorLogin, name: commit.authorName, commits: 0, additions: 0, deletions: 0, firstAt: null, lastAt: null, weekly: new Array<number>(weekCount).fill(0) };
    row.commits += 1;
    row.additions += Math.max(0, commit.additions);
    row.deletions += Math.max(0, commit.deletions);
    const time = commit.date ? Date.parse(commit.date) : NaN;
    if (Number.isFinite(time)) {
      const iso = new Date(time).toISOString();
      if (!row.firstAt || iso < row.firstAt) row.firstAt = iso;
      if (!row.lastAt || iso > row.lastAt) row.lastAt = iso;
      if (!since || iso < since) since = iso;
      const index = Math.floor((weekStart(new Date(time)).getTime() - firstWeek) / WEEK);
      if (index >= 0 && index < weekCount) { weekly[index] += 1; row.weekly[index] += 1; }
      byWeekday[(new Date(time).getUTCDay() + 6) % 7] += 1;
    }
    people.set(key, row);
  }
  const contributors = [...people.values()].sort((a, b) => b.commits - a.commits || (b.additions + b.deletions) - (a.additions + a.deletions) || a.name.localeCompare(b.name));
  return { weeks, weekly, byWeekday, contributors, commitsRead: commits.length, since };
}

/**
 * Release notes in GitHub's shape: the pull requests merged into `target`
 * since the previous release, who wrote them, first-time contributors and a
 * link to the full comparison. Falls back to commit titles when nothing was
 * merged through a pull request.
 */
export function releaseNotes(input: {
  tag: string;
  target: string;
  previousTag: string | null;
  /** When the previous release's commit was made; pulls merged after it count. */
  since: string | null;
  pulls: CodePull[];
  commits: Array<{ title: string; sha: string }>;
  compareHref: string | null;
}): string {
  const sinceTime = input.since ? Date.parse(input.since) : -Infinity;
  const merged = input.pulls.filter((pull) => pull.state === "merged" && pull.mergedAt && pull.baseRef === input.target);
  const inRelease = merged
    .filter((pull) => Date.parse(pull.mergedAt as string) > sinceTime)
    .sort((a, b) => Date.parse(a.mergedAt as string) - Date.parse(b.mergedAt as string));
  const lines: string[] = ["## What's changed", ""];
  if (inRelease.length > 0) {
    for (const pull of inRelease) lines.push(`- ${pull.title.replace(/\s+/g, " ").trim()} by @${pull.authorLogin} in #${pull.number}`);
  } else if (input.commits.length > 0) {
    for (const commit of input.commits.slice(-100).reverse()) lines.push(`- ${commit.title.replace(/\s+/g, " ").trim()} (${commit.sha.slice(0, 7)})`);
  } else {
    lines.push("- No changes since the previous release.");
  }
  const earlier = new Set(merged.filter((pull) => Date.parse(pull.mergedAt as string) <= sinceTime).map((pull) => pull.authorLogin.toLowerCase()));
  const firsts = new Map<string, CodePull>();
  if (input.previousTag) {
    for (const pull of inRelease) {
      const login = pull.authorLogin.toLowerCase();
      if (!earlier.has(login) && !firsts.has(login)) firsts.set(login, pull);
    }
  }
  if (firsts.size > 0) {
    lines.push("", "## New contributors", "");
    for (const pull of firsts.values()) lines.push(`- @${pull.authorLogin} made their first contribution in #${pull.number}`);
  }
  if (input.previousTag && input.compareHref) lines.push("", `**Full changelog**: [${input.previousTag}...${input.tag}](${input.compareHref})`);
  return lines.join("\n");
}

/** Why a branch or tag name isn't allowed by git, or null when it's fine. */
export function refNameProblem(name: string): string | null {
  if (!name) return "Enter a name.";
  if (name.length > 200) return "Use 200 characters or fewer.";
  if (/\s/.test(name)) return "Names can't contain spaces.";
  if (/[~^:?*[\\\x00-\x1f\x7f]/.test(name)) return "Names can't contain ~ ^ : ? * [ or \\.";
  if (name.includes("..") || name.includes("@{") || name.includes("//")) return "Names can't contain .., @{ or //.";
  if (name === "@" || name.startsWith("-") || name.startsWith("/") || name.endsWith("/") || name.endsWith(".") || name.endsWith(".lock")) return "Names can't start with - or /, or end with /, . or .lock.";
  if (name.split("/").some((part) => part.startsWith("."))) return "No part of a name can start with a dot.";
  return null;
}
