import "server-only";

import { prisma } from "@/lib/db";
import { MAX_LINE_COMMENT_REVIEWS, type ForgejoCodeClient } from "./forgejoCodeClient";
import { groupLineThreads, type ThreadMark } from "./lineThreads";
import { conversationEvidence, UNREADABLE_CONVERSATIONS, type ConversationEvidence } from "./conversationRule";

export const THREAD_RESOLVED_KIND = "forgejo.pull_thread_resolved";
export const THREAD_REOPENED_KIND = "forgejo.pull_thread_reopened";
const MAX_MARKS = 1000;

/** V19's resolve/reopen marks for one pull request's line conversations, oldest first. Throws when unreadable. */
export async function readThreadMarks(organizationId: string, repositoryId: string, number: number): Promise<{ marks: ThreadMark[]; complete: boolean }> {
  const rows = await prisma.auditEvent.findMany({
    where: { organizationId, subjectKind: "repository", subjectId: repositoryId, kind: { in: [THREAD_RESOLVED_KIND, THREAD_REOPENED_KIND] }, detailJson: { path: ["number"], equals: number } },
    orderBy: { createdAt: "asc" },
    select: { kind: true, detailJson: true, actorUserId: true, createdAt: true },
    take: MAX_MARKS + 1,
  });
  const kept = rows.slice(0, MAX_MARKS);
  const userIds = [...new Set(kept.map((row) => row.actorUserId).filter((id): id is string => Boolean(id)))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
  const marks = kept.flatMap((row) => {
    const detail = row.detailJson as { rootId?: unknown } | null;
    if (typeof detail?.rootId !== "number") return [];
    const user = users.find((entry) => entry.id === row.actorUserId);
    return [{ rootId: detail.rootId, resolved: row.kind === THREAD_RESOLVED_KIND, byName: user?.name || user?.email || null, at: row.createdAt.toISOString() }];
  });
  return { marks, complete: rows.length <= MAX_MARKS };
}

const REVIEW_PAGE = 50;

/**
 * Reads every review conversation on one pull request and V19's resolve marks.
 * Anything V19 can't read in full (a failed request, a full page of reviews,
 * more reviews than it reads comments for, too many marks) is "not complete".
 */
export async function loadConversationEvidence(
  organizationId: string,
  client: Pick<ForgejoCodeClient, "listReviews" | "listLineComments">,
  repositoryId: string,
  number: number,
): Promise<ConversationEvidence> {
  try {
    const reviews = await client.listReviews(number);
    if (reviews.length >= REVIEW_PAGE || reviews.length > MAX_LINE_COMMENT_REVIEWS) return UNREADABLE_CONVERSATIONS;
    const ids = reviews.map((review) => review.id);
    if (ids.some((id) => id <= 0)) return UNREADABLE_CONVERSATIONS;
    const comments = ids.length ? await client.listLineComments(number, ids, Object.fromEntries(reviews.map((review) => [review.id, review.commitId]))) : [];
    const { marks, complete } = await readThreadMarks(organizationId, repositoryId, number);
    if (!complete) return UNREADABLE_CONVERSATIONS;
    return conversationEvidence(groupLineThreads(comments, marks));
  } catch {
    return UNREADABLE_CONVERSATIONS;
  }
}
