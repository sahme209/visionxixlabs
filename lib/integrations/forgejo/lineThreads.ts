import type { CodeLineComment } from "./forgejoCodeClient";

/**
 * Review conversations on diff lines. Pure.
 *
 * The server stores each line comment on its own; a conversation is every
 * comment on the same line of the same file while that line read the same,
 * oldest first. Its first comment identifies it.
 *
 * Resolving: the server's API has no way to resolve a conversation, so
 * V19 keeps that state itself (in the audit trail, with who and when).
 * A conversation resolved on the server's own page shows as resolved too,
 * unless someone reopened it in V19 afterwards.
 */

export interface ThreadMark { rootId: number; resolved: boolean; byName: string | null; at: string }

export interface LineThread {
  rootId: number;
  path: string;
  side: "new" | "old";
  line: number;
  commitId: string | null;
  /** The line's text when the conversation started (null when the server didn't say). */
  lineText: string | null;
  comments: CodeLineComment[];
  resolved: boolean;
  /** Who resolved it in V19 (null when the server says resolved, or when open). */
  resolvedBy: string | null;
  createdAt: string | null;
}

export function groupLineThreads(comments: readonly CodeLineComment[], marks: readonly ThreadMark[] = []): LineThread[] {
  const groups = new Map<string, CodeLineComment[]>();
  const ordered = [...comments].sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "") || a.id - b.id);
  for (const comment of ordered) {
    const key = `${comment.path}\u0000${comment.side}\u0000${comment.line}\u0000${comment.lineText !== null ? `t:${comment.lineText}` : `c:${comment.commitId ?? ""}`}`;
    const group = groups.get(key);
    if (group) group.push(comment);
    else groups.set(key, [comment]);
  }
  // The latest V19 mark per conversation wins.
  const latest = new Map<number, ThreadMark>();
  for (const mark of [...marks].sort((a, b) => a.at.localeCompare(b.at))) latest.set(mark.rootId, mark);
  return [...groups.values()].map((group) => {
    const root = group[0];
    const mark = latest.get(root.id);
    const resolved = mark ? mark.resolved : group.some((comment) => comment.resolved);
    return {
      rootId: root.id,
      path: root.path,
      side: root.side,
      line: root.line,
      commitId: root.commitId,
      lineText: root.lineText,
      comments: group,
      resolved,
      resolvedBy: mark?.resolved ? mark.byName : null,
      createdAt: root.createdAt,
    };
  });
}

/**
 * Whether a conversation still sits on the line it was about: the line at
 * that number reads the same today (`currentText`, null when the diff
 * doesn't show it). Without the original text, only the same commit counts.
 */
export function isOnCurrentLine(thread: Pick<LineThread, "lineText" | "commitId">, currentText: string | null, headSha: string): boolean {
  if (thread.lineText !== null) return currentText !== null && currentText === thread.lineText;
  return thread.commitId === headSha;
}

/** Conversations nobody has resolved yet, including ones on earlier commits. */
export function unresolvedThreads(threads: readonly LineThread[]): LineThread[] {
  return threads.filter((thread) => !thread.resolved);
}
