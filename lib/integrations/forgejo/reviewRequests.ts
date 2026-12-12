import type { CodeOwnersEvidence } from "./mergeCheck";

/**
 * Review collaboration on V19 Code pull requests: who to ask for a review
 * (the code owners, never the author), who has answered, reactions and saved
 * replies. Pure rules only; the server side lives in reviewRequestServer.ts
 * and collaborationStore.ts.
 */

/** Most people V19 asks for a review on one pull request at once (GitHub's own limit is 15). */
export const MAX_REVIEW_REQUESTS = 15;
/** A pull request opened this recently gets its code owners asked automatically by the merge check run. */
export const AUTO_REQUEST_WINDOW_MS = 15 * 60_000;

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})$/;

export function isLogin(value: unknown): value is string {
  return typeof value === "string" && LOGIN.test(value);
}

/**
 * The code owners still to ask for a review: every owner of a changed file,
 * minus the author, V19's own account, anyone already asked and anyone who
 * already reviewed. Empty when the owners couldn't be read in full, so V19
 * never asks a partial list as if it were all of them.
 */
export function ownersToRequest(input: {
  owners: CodeOwnersEvidence | null;
  author: string;
  botLogin: string | null;
  alreadyRequested: readonly string[];
  reviewed: readonly string[];
}): string[] {
  if (!input.owners || !input.owners.fileFound || !input.owners.complete) return [];
  const skip = new Set([input.author, input.botLogin ?? "", ...input.alreadyRequested, ...input.reviewed].map((login) => login.toLowerCase()));
  const out: string[] = [];
  for (const file of input.owners.files) {
    for (const owner of file.owners) {
      const login = owner.toLowerCase();
      if (!isLogin(login) || skip.has(login) || out.includes(login)) continue;
      out.push(login);
    }
  }
  return out.slice(0, MAX_REVIEW_REQUESTS);
}

/** Whether the merge check run should ask a pull request's code owners now. */
export function autoRequestDue(pull: { createdAt: string | null; draft: boolean; state: string }, now: number): boolean {
  if (pull.state !== "open" || pull.draft || !pull.createdAt) return false;
  const created = Date.parse(pull.createdAt);
  return Number.isFinite(created) && now - created >= 0 && now - created <= AUTO_REQUEST_WINDOW_MS;
}

export type ReviewerState = "approved" | "changes_requested" | "commented" | "waiting";

export interface ReviewerLine {
  login: string;
  state: ReviewerState;
  /** An approval or change request left on an earlier commit. */
  stale: boolean;
  requested: boolean;
  owner: boolean;
}

const STATE_ORDER: Record<ReviewerState, number> = { changes_requested: 0, waiting: 1, approved: 2, commented: 3 };

/**
 * One line per reviewer: their latest answer (an approval or change request
 * wins over a later plain comment, like GitHub), or waiting when they were
 * asked and haven't answered. Change requests first, then waiting, then approvals.
 */
export function reviewerSummary(input: {
  requested: readonly string[];
  reviews: ReadonlyArray<{ login: string; state: string; stale: boolean }>;
  owners: readonly string[];
  author: string;
}): ReviewerLine[] {
  const owners = new Set(input.owners.map((login) => login.toLowerCase()));
  const requested = new Set(input.requested.map((login) => login.toLowerCase()));
  const author = input.author.toLowerCase();
  const lines = new Map<string, ReviewerLine>();
  for (const review of input.reviews) {
    const login = review.login.toLowerCase();
    if (login === author) continue;
    const state = review.state.toUpperCase();
    const decided: ReviewerState | null = state === "APPROVED" ? "approved" : state === "REQUEST_CHANGES" ? "changes_requested" : state === "COMMENT" ? "commented" : null;
    if (!decided) continue;
    const previous = lines.get(login);
    if (decided === "commented" && previous && previous.state !== "commented") continue;
    lines.set(login, { login, state: decided, stale: decided === "commented" ? false : review.stale, requested: requested.has(login), owner: owners.has(login) });
  }
  for (const login of requested) {
    const previous = lines.get(login);
    // Asked again after answering: the earlier answer no longer counts as the latest word.
    if (!previous || previous.state === "commented" || previous.stale) lines.set(login, { login, state: "waiting", stale: false, requested: true, owner: owners.has(login) });
  }
  return [...lines.values()].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.login.localeCompare(b.login));
}

/** One sentence for the Reviewers card. */
export function reviewerSentence(lines: readonly ReviewerLine[], ownersMissing: readonly string[]): string {
  const changes = lines.filter((line) => line.state === "changes_requested").length;
  const waiting = lines.filter((line) => line.state === "waiting").length;
  const approved = lines.filter((line) => line.state === "approved" && !line.stale).length;
  if (lines.length === 0 && ownersMissing.length === 0) return "Nobody has been asked for a review yet.";
  const parts: string[] = [];
  if (changes) parts.push(`${changes} asked for changes`);
  if (waiting) parts.push(`${waiting} still to answer`);
  if (approved) parts.push(`${approved} approved`);
  if (ownersMissing.length) parts.push(`${ownersMissing.length} code owner${ownersMissing.length === 1 ? " hasn't" : "s haven't"} been asked`);
  return parts.length ? `${capitalize(parts.join(", "))}.` : "Only comments so far.";
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ── Reactions ────────────────────────────────────────────────────────────────

/** GitHub's eight reactions, in GitHub's order. */
export const REACTIONS = [
  { key: "+1", emoji: "👍", label: "Thumbs up" },
  { key: "-1", emoji: "👎", label: "Thumbs down" },
  { key: "laugh", emoji: "😄", label: "Laugh" },
  { key: "hooray", emoji: "🎉", label: "Hooray" },
  { key: "confused", emoji: "😕", label: "Confused" },
  { key: "heart", emoji: "❤️", label: "Heart" },
  { key: "rocket", emoji: "🚀", label: "Rocket" },
  { key: "eyes", emoji: "👀", label: "Eyes" },
] as const;
export type ReactionKey = (typeof REACTIONS)[number]["key"];

export function isReaction(value: unknown): value is ReactionKey {
  return REACTIONS.some((reaction) => reaction.key === value);
}

/**
 * What a reaction is on: a pull request's description ("pull:12"), an
 * issue's ("issue:7") or a comment ("comment:345", the server's comment id).
 */
const SUBJECT = /^(pull|issue|comment):([1-9]\d{0,11})$/;
export function isReactionSubject(value: unknown): value is string {
  return typeof value === "string" && SUBJECT.test(value);
}

export interface ReactionCount {
  key: ReactionKey;
  emoji: string;
  label: string;
  count: number;
  mine: boolean;
  /** Up to 10 names, for the tooltip. */
  names: string[];
}

/** Counts per reaction on one subject, in GitHub's order, leaving out reactions nobody gave. */
export function summarizeReactions(rows: ReadonlyArray<{ emoji: string; userId: string; userName: string }>, me: string): ReactionCount[] {
  return REACTIONS.map((reaction) => {
    const given = rows.filter((row) => row.emoji === reaction.key);
    return { key: reaction.key, emoji: reaction.emoji, label: reaction.label, count: given.length, mine: given.some((row) => row.userId === me), names: given.slice(0, 10).map((row) => row.userName) };
  }).filter((reaction) => reaction.count > 0);
}

/** Groups reaction rows by subject, then summarizes each. */
export function reactionsBySubject(rows: ReadonlyArray<{ subject: string; emoji: string; userId: string; userName: string }>, me: string): Record<string, ReactionCount[]> {
  const grouped = new Map<string, Array<{ emoji: string; userId: string; userName: string }>>();
  for (const row of rows) {
    const list = grouped.get(row.subject) ?? [];
    list.push(row);
    grouped.set(row.subject, list);
  }
  return Object.fromEntries([...grouped].map(([subject, list]) => [subject, summarizeReactions(list, me)]));
}

// ── Saved replies ────────────────────────────────────────────────────────────

export const MAX_SAVED_REPLIES = 100;
export const MAX_SAVED_REPLY_TITLE = 80;
export const MAX_SAVED_REPLY_BODY = 10_000;

export type SavedReplyRefusal = "title_required" | "title_too_long" | "body_required" | "body_too_long";

export function savedReplyRefusal(title: string, body: string): SavedReplyRefusal | null {
  if (!title.trim()) return "title_required";
  if (title.trim().length > MAX_SAVED_REPLY_TITLE) return "title_too_long";
  if (!body.trim()) return "body_required";
  if (body.length > MAX_SAVED_REPLY_BODY) return "body_too_long";
  return null;
}
