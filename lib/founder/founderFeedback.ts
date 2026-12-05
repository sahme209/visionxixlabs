/**
 * Reads in-app feedback across every workspace for the founder's feedback page (last 12 weeks).
 * Read-only; a failed read returns null so the page says so instead of guessing.
 */
import "server-only";
import { prisma } from "@/lib/db";
import type { FeedbackItem } from "./feedbackReview";

const CAP = 5_000;

export async function readFeedback(now = new Date()): Promise<{ rows: FeedbackItem[]; capped: boolean } | null> {
  try {
    const rows = await prisma.feedbackRecord.findMany({
      where: { createdAt: { gte: new Date(now.getTime() - 84 * 86_400_000) } },
      orderBy: { createdAt: "desc" },
      select: { id: true, organizationId: true, email: true, sentiment: true, pagePath: true, message: true, createdAt: true },
      take: CAP,
    });
    return {
      rows: rows.map((r) => ({ id: r.id, org: r.organizationId, email: r.email, sentiment: r.sentiment, page: r.pagePath, message: r.message.slice(0, 4_000), at: r.createdAt.toISOString() })),
      capped: rows.length >= CAP,
    };
  } catch {
    return null;
  }
}
