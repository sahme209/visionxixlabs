/** HTTP status for a Watch store refusal, shared by cockpit Watch and /api/v1/watch. Pure. */
export function watchApiStatus(error: string): number {
  if (error === "not_found" || error.endsWith("_not_found")) return 404;
  if (error === "incident_not_saved" || error === "incidents_not_installed" || error === "heartbeats_not_installed" || error === "heartbeat_not_saved") return 503;
  if (["changed_meanwhile", "already_resolved", "slug_taken", "too_many", "too_many_metrics", "too_many_heartbeats"].includes(error)) return 409;
  if (error === "rollback_owner_required") return 403;
  return 400;
}
