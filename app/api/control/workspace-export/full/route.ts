import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";
import { streamWorkspaceExport, type ExportDb } from "@/lib/compliance/workspaceFullExport";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * GET: every record of the workspace as a ZIP of newline-delimited JSON, with no row cap, for
 * owners who are leaving V19, moving data into another system or handing it to an auditor.
 * Streams as it reads, so large workspaces do not run out of memory. Audited when it starts and
 * again when it completes with the manifest's SHA-256.
 */
export async function GET(): Promise<Response> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  if (!c.roles.includes("owner")) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });
  const organizationId = String(c.organizationId);
  const actorUserId = String(c.userId) as UserId;
  const correlationId = randomUUID() as CorrelationId;
  const audit = (outcome: "success" | "failure", detail: Record<string, unknown>) =>
    auditRecord({ organizationId: organizationId as OrganizationId, actorUserId, action: "governance.update", outcome, entityRef: "workspace_export_full", correlationId, detail: { kind: "workspace.export_full", ...detail } }).catch(() => undefined);

  await audit("success", { stage: "started" });
  const now = new Date();
  const { stream, done } = streamWorkspaceExport(prisma as unknown as ExportDb, organizationId, now);
  done.then(
    (r) => audit("success", { stage: "completed", manifestSha256: r.manifestSha256, rows: Object.values(r.rowCounts).reduce((a, b) => a + b, 0) }),
    (err) => {
      console.error("[workspace-export-full] failed", { correlationId, error: err instanceof Error ? err.message : String(err) });
      return audit("failure", { stage: "failed" });
    },
  );
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="v19-workspace-export-${now.toISOString().slice(0, 10)}.zip"`,
      "Cache-Control": "private, no-store",
      "X-V19-Export-Correlation": correlationId,
    },
  });
}
