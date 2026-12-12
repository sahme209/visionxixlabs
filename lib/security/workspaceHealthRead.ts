/**
 * Workspace health for a caller outside the cockpit Audit & security page (the desktop app): reads the
 * audit trail through its own reader and kernel, then every other area through readWorkspaceHealthInput,
 * and makes each line's link a full cockpit path. An audit trail that can't be read is "Not known right
 * now", like any other area. Owners and admins only; the caller checks the role.
 */
import { readAuditTrailHealthFacts } from "@/lib/audit/auditTrailHealthFacts";
import { auditTrailHealth } from "@/lib/audit/auditTrailHealth";
import { readWorkspaceHealthInput } from "./workspaceHealthFacts";
import { cockpitPath, workspaceHealth, type WorkspaceHealthScene } from "./workspaceHealth";

export async function readWorkspaceHealth(organizationId: string, now = new Date()): Promise<WorkspaceHealthScene> {
  const trailFacts = await readAuditTrailHealthFacts(organizationId, now).catch(() => null);
  const trail = trailFacts ? auditTrailHealth(trailFacts, now) : null;
  const scene = workspaceHealth(await readWorkspaceHealthInput(organizationId, trail, now));
  return { ...scene, lines: scene.lines.map((l) => ({ ...l, href: cockpitPath(l.href) })) };
}
