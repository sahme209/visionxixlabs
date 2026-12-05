/**
 * POST /api/desktop/agent/app-control/[id]/report
 *
 * The desktop reports what actually happened when the Agent operated the app: how many steps
 * ran and whether the run completed, was stopped by the person, failed or was declined. Only
 * the person who asked for the run can report it, once. The report is recorded on the run and
 * in the audit log; it grants nothing.
 */

import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { APP_CONTROL_TOOL, parseAppRunReport } from "@/lib/axiom/agentRuntime/appControl";
import type { Prisma } from "@/lib/prismaClient";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS_FOR_OUTCOME = { completed: "executed", stopped: "failed", failed: "failed", declined: "rejected" } as const;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "POST /api/desktop/agent/app-control/[id]/report",
    allowApiKey: false,
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });

  const { id } = await params;
  const report = parseAppRunReport(await request.json().catch(() => null));
  if (!report) return NextResponse.json({ ok: false, error: "invalid_app_run_report" }, { status: 400 });

  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  const status = STATUS_FOR_OUTCOME[report.outcome];
  const now = new Date();
  // One conditional update: right workspace, right person, an app-control run, still open.
  const updated = await prisma.agentActionProposal.updateMany({
    where: { id, organizationId, proposedByUserId: userId, toolName: APP_CONTROL_TOOL, status: "awaiting_app" },
    data: {
      status,
      resultJson: report as unknown as Prisma.InputJsonValue,
      ...(report.outcome === "completed" ? { executedAt: now } : {}),
      ...(report.outcome === "completed" ? {} : { errorMessage: report.detail ?? `App run ${report.outcome}` }),
      decidedByUserId: userId,
      decidedAt: now,
    },
  });
  if (updated.count !== 1) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  const run = await prisma.agentActionProposal.findFirst({ where: { id, organizationId }, select: { conversationId: true } });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId, actorUserId: userId, correlationId: request.headers.get("x-correlation-id") ?? `app_run_${id}`,
    kind: `agent.app_control_${report.outcome}`, subjectKind: "agent_conversation", subjectId: run?.conversationId ?? id,
    summary: `Agent app run ${report.outcome}: ${report.done} of ${report.total} steps`,
    detailJson: { runId: id, ...report },
  }).catch(() => undefined);
  return NextResponse.json({ ok: true, data: { id, status } });
}
