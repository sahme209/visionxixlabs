/**
 * V19 access transparency (data security round 2).
 *
 * When someone at V19 opens or changes a customer's workspace from the back
 * office, a record is written into THAT customer's own audit trail, so the
 * customer can see who at V19 touched their data, when and through what.
 * The record names the person's V19 email and the surface; it never carries
 * the data that was looked at.
 */
import { record as recordAudit, type AuditAction } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";

export type V19AccessSurface = "workspace_profile" | "api_key_minted" | "webhook_endpoint_created" | "webhook_endpoint_revoked"
  | "webhook_deliveries_viewed" | "pipeline_run_viewed" | "run_budget_viewed" | "run_budget_changed";

/** Looks, as opposed to changes: recorded once per person, workspace and UTC day. */
const VIEW_SURFACES: ReadonlySet<V19AccessSurface> = new Set(["workspace_profile", "webhook_deliveries_viewed", "pipeline_run_viewed", "run_budget_viewed"]);

const ACTION: Record<V19AccessSurface, AuditAction> = {
  workspace_profile: "v19_access.workspace_viewed",
  api_key_minted: "v19_access.api_key_minted",
  webhook_endpoint_created: "v19_access.webhook_endpoint_changed",
  webhook_endpoint_revoked: "v19_access.webhook_endpoint_changed",
  webhook_deliveries_viewed: "v19_access.workspace_viewed",
  pipeline_run_viewed: "v19_access.workspace_viewed",
  run_budget_viewed: "v19_access.workspace_viewed",
  run_budget_changed: "v19_access.setting_changed",
};

export const V19_ACCESS_ACTIONS: readonly AuditAction[] = [
  "v19_access.workspace_viewed",
  "v19_access.api_key_minted",
  "v19_access.webhook_endpoint_changed",
  "v19_access.setting_changed",
];

export const V19_ACCESS_WINDOW_DAYS = 90;

/** Plain words for one record, shown to the customer. */
export function v19AccessLabel(surface: unknown): string {
  switch (surface) {
    case "workspace_profile": return "Opened this workspace's account summary";
    case "api_key_minted": return "Created an API key for this workspace";
    case "webhook_endpoint_created": return "Added a webhook endpoint";
    case "webhook_endpoint_revoked": return "Removed a webhook endpoint";
    case "webhook_deliveries_viewed": return "Looked at a webhook endpoint's delivery history";
    case "pipeline_run_viewed": return "Looked at a pipeline run's timings and cost";
    case "run_budget_viewed": return "Looked at this workspace's run budget";
    case "run_budget_changed": return "Changed this workspace's run budget";
    default: return "Reached this workspace from V19's back office";
  }
}

/** Only V19 addresses are shown by name; anything else is shown as "V19 staff". */
export function v19AccessWho(by: unknown): string {
  if (typeof by === "string" && /^[^@\s]+@visionxixlabs\.com$/i.test(by)) return by.toLowerCase();
  return "V19 staff";
}

export function v19AccessCorrelation(surface: V19AccessSurface, by: string, day: string): string {
  return `v19_access_${surface}_${day}_${by.toLowerCase()}`;
}

export interface V19AccessRow { at: Date; who: string; what: string; ref: string | null }

export function v19AccessRows(records: ReadonlyArray<{ createdAt: Date; detail: unknown; entityRef: string | null }>): V19AccessRow[] {
  return records.map((r) => {
    const d = (r.detail && typeof r.detail === "object" ? r.detail : {}) as Record<string, unknown>;
    return { at: r.createdAt, who: v19AccessWho(d.by), what: v19AccessLabel(d.surface), ref: r.entityRef };
  });
}

/**
 * Best-effort: never blocks the back-office action. A page view is recorded
 * once per person per workspace per UTC day, so reloading the page does not
 * flood the customer's log. Changes (keys, endpoints) are always recorded.
 */
export async function recordV19Access(input: {
  organizationId: string;
  by: string;
  surface: V19AccessSurface;
  entityRef?: string;
  now?: Date;
}): Promise<void> {
  try {
    const day = (input.now ?? new Date()).toISOString().slice(0, 10);
    const correlationId = v19AccessCorrelation(input.surface, input.by, day);
    if (VIEW_SURFACES.has(input.surface)) {
      const seen = await prisma.secureAuditRecord.findFirst({
        where: { correlationId, organizationId: input.organizationId },
        select: { id: true },
      });
      if (seen) return;
    }
    await recordAudit({
      organizationId: idFactory.organization(input.organizationId),
      actorKind: "external",
      action: ACTION[input.surface],
      outcome: "success",
      entityRef: input.entityRef,
      correlationId: idFactory.correlation(correlationId),
      source: "live",
      detail: { by: input.by, surface: input.surface },
    });
  } catch { /* best-effort */ }
}
