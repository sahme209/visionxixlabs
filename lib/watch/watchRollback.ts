import "server-only";
/**
 * The rollback V19 Watch starts for a failing release: the same governed rollback as the cockpit and desktop
 * Rollback buttons, acting as the member who turned automatic rollback on. Their deploy rights are checked again
 * now; approvals, change tickets, freezes and blocked releases all still apply. The emergency bypass never does.
 */
import type { NextRequest } from "next/server";
import { runGovernedRollback } from "@/lib/releaseops/governedRollback";
import { createCockpitGithubWriteGuard, resolveCockpitDeployActor } from "@/lib/hosting/cockpitDeployAuthority";
import type { Rollback } from "./watchStore";

export const governedWatchRollback: Rollback = async ({ organizationId, userId, executionId, idempotencyKey }) => {
  const actor = await resolveCockpitDeployActor(organizationId, userId);
  if (!actor.ok) return { outcome: "actor_unavailable", detail: actor.error, rollbackExecutionId: null };
  const inner = new Request("https://v19.internal/api/control/watch/rollback", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    signal: AbortSignal.timeout(55_000),
    body: JSON.stringify({ executionId }),
  }) as unknown as NextRequest;
  const res = await runGovernedRollback(inner, { organizationId, userId, source: "dashboard" }, () => createCockpitGithubWriteGuard(inner, { organizationId, userId }));
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { execution?: { id?: unknown } | null } } | null;
  const id = typeof body?.data?.execution?.id === "string" ? body.data.execution.id : null;
  if (body?.ok) return { outcome: "rollback_started", detail: null, rollbackExecutionId: id };
  const error = typeof body?.error === "string" ? body.error.slice(0, 80) : `http_${res.status}`;
  return { outcome: error === "deploy_approval_required" ? "rollback_waiting_approval" : "rollback_refused", detail: error, rollbackExecutionId: id };
};
