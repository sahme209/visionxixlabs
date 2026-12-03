/**
 * The workspace audit export shared by the cockpit (GET /api/control/audit-security/export) and the
 * desktop app (GET /api/desktop/audit/export): the last 1, 7, 30 or 90 days, newest first, up to
 * AUDIT_EXPORT_MAX_ROWS rows. The export itself is audited.
 */
import { randomUUID } from "node:crypto";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";
import { AUDIT_EXPORT_DAYS, AUDIT_EXPORT_MAX_ROWS, mergeAuditExportRows, serializeAuditExport, workflowEventExportRow, type AuditExportFormat, type AuditExportRow } from "@/lib/audit/auditExport";

export type WorkspaceAuditExport = { ok: true; body: string; contentType: string; filename: string; truncated: boolean } | { ok: false; error: "invalid_query" | "audit_export_unavailable" };

export function parseAuditExportQuery(params: URLSearchParams): { days: number; format: AuditExportFormat } | null {
  const days = Number(params.get("days") ?? "30");
  const format = (params.get("format") ?? "csv") as AuditExportFormat;
  if (!(AUDIT_EXPORT_DAYS as readonly number[]).includes(days) || (format !== "csv" && format !== "ndjson")) return null;
  return { days, format };
}

export async function buildWorkspaceAuditExport(organizationId: string, actorUserId: string, days: number, format: AuditExportFormat, source: "cockpit" | "desktop"): Promise<WorkspaceAuditExport> {
  try {
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await prisma.secureAuditRecord.findMany({
      where: { organizationId, occurredAt: { gte: since } },
      orderBy: { occurredAt: "desc" },
      take: AUDIT_EXPORT_MAX_ROWS + 1,
      select: { id: true, occurredAt: true, action: true, outcome: true, actorKind: true, actorUserId: true, entityRef: true, correlationId: true, source: true, errorCode: true },
    });
    const events = await Promise.resolve().then(() => prisma.auditEvent.findMany({
      where: { organizationId, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: AUDIT_EXPORT_MAX_ROWS + 1,
      select: { id: true, createdAt: true, kind: true, outcome: true, subjectKind: true, subjectId: true, actorUserId: true, correlationId: true },
    })).catch(() => []);
    const merged = mergeAuditExportRows(rows as unknown as AuditExportRow[], events.map(workflowEventExportRow), AUDIT_EXPORT_MAX_ROWS);
    const body = serializeAuditExport(merged.rows, format);
    try { await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: actorUserId as UserId, action: "governance.update", outcome: "success", entityRef: "audit_export", correlationId: randomUUID() as CorrelationId, detail: { kind: "audit.export", days, format, rows: merged.rows.length, truncated: merged.truncated, ...(source === "desktop" ? { source } : {}) } }); } catch { /* best-effort */ }
    const stamp = new Date().toISOString().slice(0, 10);
    return { ok: true, body, truncated: merged.truncated, contentType: format === "csv" ? "text/csv; charset=utf-8" : "application/x-ndjson; charset=utf-8", filename: `v19-audit-${days}d-${stamp}.${format === "csv" ? "csv" : "ndjson"}` };
  } catch {
    return { ok: false, error: "audit_export_unavailable" };
  }
}
