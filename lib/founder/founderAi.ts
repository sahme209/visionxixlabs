/**
 * Reads AI usage records across every workspace for the founder's AI economics view. Read-only;
 * a failed read returns null so the page says so instead of guessing.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { aiEconomics, type AiEconomics } from "./aiEconomics";

const CAP = 100_000;

export async function readAiEconomics(now = new Date()): Promise<{ ai: AiEconomics; capped: boolean } | null> {
  try {
    const rows = await prisma.usageEvent.findMany({
      where: { createdAt: { gt: new Date(now.getTime() - 60 * 86_400_000) }, OR: [{ costCents: { gt: 0 } }, { billedCents: { gt: 0 } }, { model: { not: null } }] },
      select: { organizationId: true, model: true, createdAt: true, costCents: true, billedCents: true, billingStatus: true, inputTokens: true, outputTokens: true },
      orderBy: { createdAt: "desc" },
      take: CAP,
    });
    return {
      ai: aiEconomics(rows.map((r) => ({ org: r.organizationId, model: r.model, at: r.createdAt.toISOString(), costCents: r.costCents, billedCents: r.billedCents, status: r.billingStatus, tokens: r.inputTokens + r.outputTokens })), now),
      capped: rows.length >= CAP,
    };
  } catch {
    return null;
  }
}
