import "server-only";

/**
 * IO for the Agent's `offer_approval_handoff` tool: read the deploys waiting for an approval and the facts
 * the grant rules need, then let handoffOffer.ts decide. Read only: it never creates a hand-off.
 */
import { prisma } from "@/lib/db";
import { approvalsOf } from "@/lib/releaseops/deployApprovals";
import { FRESH_TAP_TAG } from "./handoffKernel";
import { handoffsSwitchedOn, mayApproveEnvironment } from "./handoffServer";
import { parseOfferArgs, requestOffer, standingOffer, type HandoffOffer, type OfferCandidate } from "./handoffOffer";

/** At most this many waiting requests are read for one offer. */
const MAX_WAITING = 50;

export async function offerApprovalHandoff(ctx: { organizationId: string; userId: string }, args: Record<string, unknown>, now = new Date()): Promise<{ ok: true; result: HandoffOffer } | { ok: false; error: string }> {
  const parsed = parseOfferArgs(args);
  if (!parsed.ok) return parsed;
  let switchOn = false;
  try { switchOn = await handoffsSwitchedOn(ctx.organizationId); } catch { return { ok: false, error: "handoffs_unavailable" }; }

  if (parsed.value.mode === "standing") {
    const name = parsed.value.environment;
    const envs = await prisma.environment.findMany({ where: { organizationId: ctx.organizationId, OR: [{ id: name }, { name: { equals: name, mode: "insensitive" } }] }, select: { id: true, name: true, tags: true }, take: 2 });
    const env = envs.length === 1 ? envs[0] : null;
    const may = env ? await mayApproveEnvironment(ctx.organizationId, env.id, ctx.userId) : { may: false };
    return { ok: true, result: standingOffer(env ? { id: env.id, name: env.name, freshTap: env.tags.includes(FRESH_TAP_TAG) } : null, parsed.value, { switchOn, mayApprove: may.may }) };
  }

  const rows = await prisma.deployApprovalRequest.findMany({
    where: { organizationId: ctx.organizationId, status: "pending", kind: "deploy", expiresAt: { gt: now }, ...(parsed.value.requestId ? { id: parsed.value.requestId } : {}) },
    orderBy: { createdAt: "desc" }, take: MAX_WAITING,
    select: { id: true, environmentId: true, repositoryFullName: true, commitSha: true, requestedBy: true, kind: true, status: true, approvals: true, expiresAt: true },
  });
  const envIds = [...new Set(rows.map((r) => r.environmentId))];
  const [envs, users, handed] = await Promise.all([
    prisma.environment.findMany({ where: { organizationId: ctx.organizationId, id: { in: envIds } }, select: { id: true, name: true, tags: true } }),
    prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requestedBy))] } }, select: { id: true, name: true, email: true } }).catch(() => []),
    prisma.approvalHandoff.findMany({ where: { organizationId: ctx.organizationId, grantedBy: ctx.userId, status: "active", requestId: { in: rows.map((r) => r.id) } }, select: { requestId: true } }),
  ]);
  const mayByEnv = new Map<string, boolean>();
  for (const id of envIds) mayByEnv.set(id, (await mayApproveEnvironment(ctx.organizationId, id, ctx.userId)).may);
  const candidates: OfferCandidate[] = rows.flatMap((r) => {
    const env = envs.find((e) => e.id === r.environmentId);
    if (!env) return [];
    const u = users.find((x) => x.id === r.requestedBy);
    return [{
      id: r.id, environmentId: r.environmentId, environmentName: env.name, repositoryFullName: r.repositoryFullName, commitSha: r.commitSha,
      requestedBy: r.requestedBy, requesterName: r.requestedBy === ctx.userId ? "you" : u?.name ?? u?.email ?? null, kind: r.kind, status: r.status,
      expiresAt: r.expiresAt, approvals: approvalsOf(r.approvals), freshTap: env.tags.includes(FRESH_TAP_TAG), mayApprove: mayByEnv.get(r.environmentId) === true,
      alreadyHanded: handed.some((h) => h.requestId === r.id),
    }];
  });
  return { ok: true, result: requestOffer(candidates, parsed.value, { switchOn, userId: ctx.userId, now }) };
}
