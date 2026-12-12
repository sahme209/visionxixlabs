/**
 * Runs the scheduled connector re-check (rules in connectorRecheck.ts): checks each due server with its
 * saved sign-in, stores the result (keeping per-tool rules), writes connector.recheck to the audit log
 * and emails the workspace's owners and admins when a connection breaks or works again.
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { recordRequiredAudit } from "@/lib/audit/requiredAudit";
import { id } from "@/lib/domain/ids";
import { isSandboxWorkspace } from "@/lib/workspace/workspaceKind";
import { connectorsPageUrl, emailConnectorAdmins } from "./connectorEmail.server";
import { connectorPolicyKey } from "./connectorPolicy";
import { recheckServer, type ConnectorRepo, type ServerRow, type ServiceDeps } from "./connectorService";
import { dueForRecheck, recheckChange, recheckEmail } from "./connectorRecheck";

const select = {
  id: true, organizationId: true, registryName: true, title: true, remoteUrl: true, transport: true, enabled: true, catalogId: true, authKind: true,
  credentialCiphertext: true, credentialSetAt: true, lastCheckAt: true, lastCheckOutcome: true, lastCheckDetail: true,
  toolNames: true, allowedTools: true, readOnlyTools: true, askTools: true, createdAt: true,
} as const;

export async function runConnectorRechecks(now = new Date(), signal?: AbortSignal, deps: Pick<ServiceDeps, "check" | "refreshOAuth"> = {}): Promise<{ checked: number; broke: number; recovered: number; failed: number }> {
  const rows = (await prisma.workspaceMcpServer.findMany({
    where: { lastCheckOutcome: { not: null }, NOT: { lastCheckOutcome: "pending_sign_in" } },
    select, orderBy: { lastCheckAt: "asc" }, take: 400,
  })) as unknown as ServerRow[];
  const blockedKeys = new Set((await prisma.workspaceConnectorPolicy.findMany({ where: { mode: "blocked" }, select: { organizationId: true, connectorKey: true }, take: 2000 })).map((p) => `${p.organizationId}|${p.connectorKey}`));
  const due = dueForRecheck(rows.map((r) => ({ ...r, organizationId: r.organizationId ?? "" })), now.getTime(), (r) => blockedKeys.has(`${r.organizationId}|${connectorPolicyKey(r)}`) || isSandboxWorkspace(r.organizationId));
  const repo = prisma as unknown as ConnectorRepo;
  const link = connectorsPageUrl();
  let checked = 0, broke = 0, recovered = 0, failed = 0;
  for (const row of due) {
    if (signal?.aborted) break;
    try {
      const result = await recheckServer(repo, row.organizationId, row, deps);
      if (!result) continue;
      checked++;
      const change = recheckChange(row.lastCheckOutcome, result.outcome);
      await recordRequiredAudit({
        organizationId: id.organization(row.organizationId), actorKind: "system", action: "connector.recheck", outcome: result.outcome === "ok" ? "success" : "failure",
        entityRef: `workspace_mcp_server:${row.id}`, correlationId: id.correlation(`conn_${randomUUID()}`), source: "live",
        detail: { connector: row.catalogId ?? row.registryName, outcome: result.outcome, change, tools: result.tools.length },
      }).catch(() => {});
      if (change === "unchanged") continue;
      if (change === "broke") broke++; else recovered++;
      const mail = recheckEmail(change, { title: row.title, outcome: result.outcome, link });
      await emailConnectorAdmins(row.organizationId, mail.subject, mail.text);
    } catch { failed++; }
  }
  return { checked, broke, recovered, failed };
}
