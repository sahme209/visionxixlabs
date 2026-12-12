/**
 * "Resolve every conversation before merging" for V19 Code. Pure.
 *
 * Gitea and Forgejo have no such branch protection setting, so V19 enforces
 * it in its own merge check (`v19/merge-check`) and again when it merges.
 * The rule is a tag on the environment a branch deploys to: every pull
 * request into a branch with a deploy rule for that environment needs each
 * review conversation on its diff lines resolved, on the server's page or in
 * V19. When V19 can't read every conversation it doesn't pass the check.
 */

import { unresolvedThreads, type LineThread } from "./lineThreads";

export const CONVERSATIONS_TAG = "merge:conversations-resolved" as const;

/** At most this many unresolved conversations are named in the check's evidence. */
export const MAX_NAMED_CONVERSATIONS = 20;

export function conversationRuleOn(tags: readonly string[]): boolean {
  return tags.includes(CONVERSATIONS_TAG);
}

/** The environment's tags with the rule switched on or off; other tags untouched. */
export function withConversationTag(tags: readonly string[], on: boolean): string[] {
  const rest = tags.filter((tag) => tag !== CONVERSATIONS_TAG);
  return on ? [...rest, CONVERSATIONS_TAG] : rest;
}

/** What V19 read of a pull request's review conversations. */
export interface ConversationEvidence {
  /** False when V19 couldn't read every review, comment or resolve mark; then nothing passes. */
  complete: boolean;
  unresolved: number;
  /** "path:line" of unresolved conversations, at most MAX_NAMED_CONVERSATIONS. */
  where: string[];
}

export const UNREADABLE_CONVERSATIONS: ConversationEvidence = { complete: false, unresolved: 0, where: [] };

export function conversationEvidence(threads: readonly LineThread[]): ConversationEvidence {
  const open = unresolvedThreads(threads);
  return { complete: true, unresolved: open.length, where: open.slice(0, MAX_NAMED_CONVERSATIONS).map((thread) => `${thread.path}:${thread.line}`) };
}

/** One sentence for the pull request page. */
export function conversationLine(evidence: ConversationEvidence): string {
  if (!evidence.complete) return "V19 couldn't read every review conversation, so it can't tell whether they are all resolved";
  if (evidence.unresolved === 0) return "Every review conversation is resolved";
  return evidence.unresolved === 1 ? "1 review conversation is still open" : `${evidence.unresolved} review conversations are still open`;
}
