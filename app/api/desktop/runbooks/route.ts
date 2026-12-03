/** Read-only for the desktop app's Runbooks screen: the workspace's runbooks and their recent runs. Members can read. */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { MAX_RUNBOOKS, approvalSummary, runbookFromRow, validateRunbook } from "@/lib/releaseops/runbookLibrary";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { headers: { "Cache-Control": "no-store" } } as const;

export async function GET(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/runbooks", allowApiKey: false, requiredCapability: "workspace:read" });
  if (!principal) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, ...noStore });
  const organizationId = principal.organizationId;
  try {
    const rows = await prisma.workspaceRunbook.findMany({ where: { organizationId }, orderBy: { key: "asc" }, take: MAX_RUNBOOKS,
      select: { id: true, key: true, title: true, trigger: true, steps: true, enabled: true, version: true, updatedAt: true, repositoryFullName: true, workflowFile: true, executionRef: true, environmentSlugs: true } });
    const runs = await Promise.resolve().then(() => prisma.runbookRun.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, runbookId: true, status: true, reason: true, createdAt: true } })).catch(() => null);
    const runbooks = rows.map((row) => {
      const recentRuns = runs === null ? undefined : runs.filter((r) => r.runbookId === row.id).slice(0, 5).map((r) => ({ id: r.id, status: r.status, reason: r.reason.slice(0, 200), createdAt: r.createdAt.toISOString() }));
      const valid = validateRunbook(runbookFromRow(row));
      // A stored runbook that no longer validates is listed by name only, so it can be fixed in the cockpit.
      if (!valid.ok) return { key: row.key, title: row.title, trigger: row.trigger, enabled: row.enabled, version: row.version, updatedAt: row.updatedAt.toISOString(), invalid: true, steps: [], approvals: null, execution: null, recentRuns };
      const spec = valid.runbook;
      return {
        key: spec.key, title: spec.title, trigger: spec.trigger, enabled: spec.enabled, version: row.version, updatedAt: row.updatedAt.toISOString(), invalid: false,
        steps: spec.steps.map((s) => ({ title: s.title, approval: s.approval })), approvals: approvalSummary(spec),
        execution: spec.execution ? { repository: spec.execution.repository, workflowFile: spec.execution.workflowFile, environments: spec.execution.environments } : null,
        recentRuns,
      };
    });
    return NextResponse.json({ ok: true, data: { runbooks } }, noStore);
  } catch {
    return NextResponse.json({ ok: false, error: "runbooks_unavailable" }, { status: 503, ...noStore });
  }
}
