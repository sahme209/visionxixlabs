import "server-only";

import { prisma } from "@/lib/db";
import { isFlagEnabled } from "@/lib/flags/featureFlagStore";
import { activeFreezes, type FreezeEnvironment } from "./deploymentFreeze";
import { applyDeploymentFreeze } from "./deploymentFreezeStore";
import { appendAuditEvent, type AuditEventRepo } from "./auditEventResponder";
import { INCIDENT_AUTO_FREEZE, autoFreezeAction, type IncidentSignal } from "./incidentAutoFreeze";

/**
 * Applies incident auto-freeze for one workspace after its signed incident webhook was accepted.
 * Best-effort and never throws: a failure here must not reject the incident webhook. Repeated
 * "triggered" deliveries for an incident that is already frozen add nothing.
 */
export async function applyIncidentAutoFreeze(organizationId: string, incidents: readonly IncidentSignal[], now = new Date()): Promise<Array<{ incident: string; outcome: string }>> {
  const results: Array<{ incident: string; outcome: string }> = [];
  try {
    if (!await isFlagEnabled({ organizationId, key: INCIDENT_AUTO_FREEZE.flag })) return results;
    for (const incident of incidents) {
      const action = autoFreezeAction(incident);
      if (action.kind === "none") continue;
      const envs = await prisma.environment.findMany({ where: { organizationId }, take: 100, select: { id: true, name: true, tier: true, changeWindowRuleJson: true } }) as unknown as FreezeEnvironment[];
      const active = activeFreezes(envs, now).freezes.filter((f) => f.reason.startsWith(action.prefix));
      if (action.kind === "start") {
        if (active.length) { results.push({ incident: action.prefix, outcome: "already_frozen" }); continue; }
        const out = await applyDeploymentFreeze(organizationId, { action: "start", scope: INCIDENT_AUTO_FREEZE.scope, hours: INCIDENT_AUTO_FREEZE.maxHours, reason: action.reason }, now);
        results.push({ incident: action.prefix, outcome: out.ok ? "frozen" : out.error });
        if (out.ok) await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "environment.freeze", subjectKind: "environment", subjectId: `incident-freeze:${action.prefix}`, summary: `Auto-froze ${out.environments.join(", ")} until ${out.endsAt}: ${action.reason}`, actorUserId: null, detailJson: { source: "incident_auto_freeze", reason: action.reason, environments: out.environments, endsAt: out.endsAt } });
      } else {
        for (const f of active) {
          const out = await applyDeploymentFreeze(organizationId, { action: "end", reason: f.reason }, now);
          results.push({ incident: action.prefix, outcome: out.ok ? "ended" : out.error });
          if (out.ok) await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "environment.freeze_end", subjectKind: "environment", subjectId: `incident-freeze:${action.prefix}`, summary: `Incident resolved; ended freeze on ${out.environments.join(", ")}: ${f.reason}`, actorUserId: null, detailJson: { source: "incident_auto_freeze", reason: f.reason, environments: out.environments } });
        }
        if (!active.length) results.push({ incident: action.prefix, outcome: "nothing_to_end" });
      }
    }
  } catch {
    results.push({ incident: "*", outcome: "auto_freeze_unavailable" });
  }
  return results;
}
