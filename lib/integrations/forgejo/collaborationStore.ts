import "server-only";

import { prisma } from "@/lib/db";
import { isReaction, isReactionSubject, MAX_SAVED_REPLIES, reactionsBySubject, savedReplyRefusal, type ReactionCount, type ReactionKey, type SavedReplyRefusal } from "./reviewRequests";

/**
 * Reactions and saved replies for V19 Code, kept in V19's own database: the
 * server only knows V19's own account, so a reaction stored there would say
 * nothing about who gave it.
 */

const MISSING_TABLE = "P2021";
function missingTable(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === MISSING_TABLE;
}

/** Reactions on the given subjects of one repository, or null when they can't be read (never shown as none). */
export async function readReactions(organizationId: string, repositoryId: string, subjects: string[], me: string): Promise<Record<string, ReactionCount[]> | null> {
  const wanted = [...new Set(subjects.filter(isReactionSubject))].slice(0, 500);
  if (!wanted.length) return {};
  try {
    const rows = await prisma.codeReaction.findMany({
      where: { organizationId, repositoryId, subject: { in: wanted } },
      orderBy: { createdAt: "asc" },
      select: { subject: true, emoji: true, userId: true, userName: true },
      take: 5000,
    });
    return reactionsBySubject(rows, me);
  } catch {
    return null;
  }
}

export type ReactionRefusal = "reaction_unknown" | "subject_invalid" | "reactions_not_installed" | "reactions_unavailable";

/** Gives or takes back one reaction. Returns the subject's counts afterwards. */
export async function toggleReaction(input: { organizationId: string; repositoryId: string; subject: string; emoji: string; userId: string; userName: string; on: boolean }): Promise<{ ok: true; reactions: ReactionCount[] } | { ok: false; error: ReactionRefusal }> {
  if (!isReaction(input.emoji)) return { ok: false, error: "reaction_unknown" };
  if (!isReactionSubject(input.subject)) return { ok: false, error: "subject_invalid" };
  const emoji: ReactionKey = input.emoji;
  const key = { organizationId: input.organizationId, repositoryId: input.repositoryId, subject: input.subject, userId: input.userId, emoji };
  try {
    if (input.on) {
      await prisma.codeReaction.upsert({
        where: { organizationId_repositoryId_subject_userId_emoji: key },
        create: { ...key, userName: input.userName.slice(0, 120) },
        update: {},
      });
    } else {
      await prisma.codeReaction.deleteMany({ where: key });
    }
  } catch (error) {
    return { ok: false, error: missingTable(error) ? "reactions_not_installed" : "reactions_unavailable" };
  }
  const read = await readReactions(input.organizationId, input.repositoryId, [input.subject], input.userId);
  return read ? { ok: true, reactions: read[input.subject] ?? [] } : { ok: false, error: "reactions_unavailable" };
}

export interface SavedReply { id: string; title: string; body: string; updatedAt: string }

/** A person's saved replies, newest first; null when unreadable. */
export async function listSavedReplies(organizationId: string, userId: string): Promise<SavedReply[] | null> {
  try {
    const rows = await prisma.codeSavedReply.findMany({
      where: { organizationId, userId },
      orderBy: { updatedAt: "desc" },
      select: { id: true, title: true, body: true, updatedAt: true },
      take: MAX_SAVED_REPLIES,
    });
    return rows.map((row) => ({ id: row.id, title: row.title, body: row.body, updatedAt: row.updatedAt.toISOString() }));
  } catch {
    return null;
  }
}

export type SavedReplyError = SavedReplyRefusal | "too_many_replies" | "reply_not_found" | "replies_not_installed" | "replies_unavailable";

/** Saves a new reply, or changes one of the person's own when `id` is given. */
export async function saveReply(input: { organizationId: string; userId: string; id?: string; title: string; body: string }): Promise<{ ok: true; reply: SavedReply } | { ok: false; error: SavedReplyError }> {
  const refusal = savedReplyRefusal(input.title, input.body);
  if (refusal) return { ok: false, error: refusal };
  const title = input.title.trim();
  try {
    if (input.id) {
      const updated = await prisma.codeSavedReply.updateMany({ where: { id: input.id, organizationId: input.organizationId, userId: input.userId }, data: { title, body: input.body } });
      if (updated.count === 0) return { ok: false, error: "reply_not_found" };
      const row = await prisma.codeSavedReply.findFirst({ where: { id: input.id, organizationId: input.organizationId, userId: input.userId }, select: { id: true, title: true, body: true, updatedAt: true } });
      if (!row) return { ok: false, error: "reply_not_found" };
      return { ok: true, reply: { id: row.id, title: row.title, body: row.body, updatedAt: row.updatedAt.toISOString() } };
    }
    const count = await prisma.codeSavedReply.count({ where: { organizationId: input.organizationId, userId: input.userId } });
    if (count >= MAX_SAVED_REPLIES) return { ok: false, error: "too_many_replies" };
    const row = await prisma.codeSavedReply.create({ data: { organizationId: input.organizationId, userId: input.userId, title, body: input.body }, select: { id: true, title: true, body: true, updatedAt: true } });
    return { ok: true, reply: { id: row.id, title: row.title, body: row.body, updatedAt: row.updatedAt.toISOString() } };
  } catch (error) {
    return { ok: false, error: missingTable(error) ? "replies_not_installed" : "replies_unavailable" };
  }
}

/** Deletes one of the person's own saved replies. */
export async function deleteReply(input: { organizationId: string; userId: string; id: string }): Promise<{ ok: true } | { ok: false; error: "reply_not_found" | "replies_unavailable" }> {
  try {
    const removed = await prisma.codeSavedReply.deleteMany({ where: { id: input.id, organizationId: input.organizationId, userId: input.userId } });
    return removed.count ? { ok: true } : { ok: false, error: "reply_not_found" };
  } catch {
    return { ok: false, error: "replies_unavailable" };
  }
}
