import "server-only";

import { prisma } from "@/lib/db";
import { readForgejoConnectionStatus } from "./forgejoConnection";
import { buildCodePath, type CodePath, type MoveEvent } from "./codePath";

const MOVE_KINDS: MoveEvent["kind"][] = ["code.repo_move_started", "code.repo_move_checked", "code.repo_move_rehearsed", "code.repo_moved"];

function targetOf(detail: unknown): string | null {
  if (!detail || typeof detail !== "object") return null;
  const target = (detail as { target?: unknown }).target;
  return typeof target === "string" && target.length <= 201 ? target : null;
}

/**
 * The facts behind the V19 Code path, read from V19's own records (no call to the server or GitHub,
 * so the page stays fast). Returns null when the records can't be read, so the page shows nothing
 * rather than a guess.
 */
export async function readCodePath(organizationId: string, now = new Date()): Promise<CodePath | null> {
  try {
    const [connection, githubRepositories, codeRepositories, codeRepositoriesWithRules, events] = await Promise.all([
      readForgejoConnectionStatus(organizationId),
      prisma.repository.count({ where: { organizationId, provider: "github" } }),
      prisma.repository.count({ where: { organizationId, provider: "forgejo" } }),
      prisma.repository.count({ where: { organizationId, provider: "forgejo", branchEnvironmentPolicies: { some: { enabled: true } } } }),
      prisma.auditEvent.findMany({
        where: { organizationId, kind: { in: MOVE_KINDS } },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { kind: true, outcome: true, summary: true, detailJson: true, createdAt: true },
      }),
    ]);
    return buildCodePath({
      connection: { status: connection.status, login: connection.login, baseUrl: connection.baseUrl, lastValidatedAt: connection.lastValidatedAt },
      githubRepositories,
      codeRepositories,
      codeRepositoriesWithRules,
      moves: events.map((e) => ({ kind: e.kind as MoveEvent["kind"], outcome: e.outcome, summary: e.summary, target: targetOf(e.detailJson), at: e.createdAt.toISOString() })),
      now,
    });
  } catch {
    return null;
  }
}
