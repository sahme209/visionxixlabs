import { NextResponse, type NextRequest } from "next/server";
import type { Prisma } from "@/lib/prismaClient";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { assertNoGovernanceEnrollmentForMutation } from "@/lib/governance/intelligence/enrollmentMetadata";
import { loadBatchScheduler } from "@/lib/integrations/batch/batchConnection";
import { isBatchProvider } from "@/lib/integrations/batch/batchProviders";
import { parseBatchActionInput, runBatchAction } from "@/lib/integrations/batch/batchActions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Governed run now / pause / resume on a batch scheduler job.
 * Same authority as an Airflow DAG trigger (deploy:execute, paired desktop
 * session, no API keys), plus: the connection must allow actions, a reason is
 * required, and an evidence record is written before the provider is called.
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ provider: string }> }): Promise<Response> {
  const { provider } = await ctx.params;
  if (!isBatchProvider(provider)) return NextResponse.json({ ok: false, error: "unknown_provider" }, { status: 404 });
  const authority = { requiredScope: "pipeline:trigger", requiredCapability: "deploy:execute", requireWorkspaceMembership: true, allowApiKey: false } as const;
  const session = await resolveRequestDesktopSession(request, { ...authority, route: `POST /api/desktop/batch/${provider}/actions` });
  if (session?.credentialKind !== "desktop_session") return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const input = parseBatchActionInput(await request.json().catch(() => null));
  if (!input) return NextResponse.json({ ok: false, error: "batch_action_invalid" }, { status: 400 });
  const identity = Object.freeze({ id: session.id, userId: String(session.userId), organizationId: String(session.organizationId) });

  // Runs right before the provider write: same person, same session, still allowed, not enrolled.
  const guard = async () => {
    request.signal.throwIfAborted();
    const current = await resolveRequestDesktopSession(request, { ...authority, recordHeartbeat: false, route: "Batch scheduler action current authority" });
    if (current?.credentialKind !== "desktop_session" || current.id !== identity.id || String(current.userId) !== identity.userId || String(current.organizationId) !== identity.organizationId || !current.capabilities.includes("deploy:execute")) throw new Error("batch_action_authority_unavailable");
    const persisted = await prisma.desktopSessionRecord.findUnique({ where: { id: identity.id }, select: { userId: true, organizationId: true, expiresAt: true, revokedAt: true } });
    if (!persisted || persisted.userId !== identity.userId || persisted.organizationId !== identity.organizationId || persisted.revokedAt !== null || !(persisted.expiresAt instanceof Date) || persisted.expiresAt.getTime() <= Date.now()) throw new Error("batch_action_authority_unavailable");
    await assertNoGovernanceEnrollmentForMutation(prisma, identity.organizationId, request.signal);
    request.signal.throwIfAborted();
  };

  const result = await runBatchAction({
    organizationId: identity.organizationId, actorUserId: identity.userId, provider, input, guard,
    evidence: { create: ({ data }) => prisma.auditEvent.create({ data: { ...data, detailJson: data.detailJson as Prisma.InputJsonValue } }) },
    load: (g) => loadBatchScheduler(identity.organizationId, provider, g),
  });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error, ...(result.correlationId ? { correlationId: result.correlationId } : {}) }, { status: result.status });
  return NextResponse.json({ ok: true, data: { provider, jobId: input.jobId, action: input.action, ...result } }, { status: input.action === "trigger" ? 201 : 200 });
}
