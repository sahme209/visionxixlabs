/**
 * Audit writer for agent connector calls. The attempt record must be written before the call runs
 * (a failure refuses the call); the result record is best-effort inside callWorkspaceMcpTool.
 * Arguments are never stored: only the server, the tool, whether a person approved it and the
 * argument size.
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { recordRequiredAudit } from "@/lib/audit/requiredAudit";
import { id } from "@/lib/domain/ids";
import type { CallDeps } from "@/lib/integrations/mcp/workspaceMcpCall";

export function connectorCallAudit(organizationId: string, actorUserId?: string): NonNullable<CallDeps["audit"]> {
  const correlationId = id.correlation(`conn_${randomUUID()}`);
  return async (phase, detail, outcome) => {
    await recordRequiredAudit({
      organizationId: id.organization(organizationId),
      ...(actorUserId ? { actorUserId: id.user(actorUserId), actorKind: "user" as const } : { actorKind: "system" as const }),
      action: "connector.tool_call",
      outcome,
      entityRef: `connector:${String(detail.server ?? "unknown")}`,
      correlationId,
      source: "live",
      detail: { phase, ...detail },
    });
  };
}
