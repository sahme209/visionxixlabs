/** Words for Kubernetes live status. No imports, so the cockpit can use them in the browser. */
export type KubeHealth = "healthy" | "progressing" | "degraded" | "unknown";
export const KUBE_HEALTH_LABEL: Record<KubeHealth, string> = { healthy: "Healthy", progressing: "Progressing", degraded: "Degraded", unknown: "Unknown" };

export type KubeDrift = "in_sync" | "drifted" | "not_approved" | "missing" | "not_checked";
export const KUBE_DRIFT_LABEL: Record<KubeDrift, string> = {
  in_sync: "Matches what V19 approved",
  drifted: "Differs from what V19 approved",
  not_approved: "No approved manifest",
  missing: "Approved but not in the cluster",
  not_checked: "Not checked",
};

export type RevisionState = "approved" | "other_revision" | "no_gate" | "not_known";
export const REVISION_LABEL: Record<RevisionState, string> = { approved: "Runs a revision V19 approved", other_revision: "Runs a revision V19 did not approve", no_gate: "No V19 gate for it", not_known: "Revision not reported" };
