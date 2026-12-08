/** A V19 deployment run's outcome in the linked-release vocabulary the desktop ticket view reads. Pure. */
export function deploymentRunStatus(run: { status: string; conclusion: string | null; rollbackStatus?: string | null }): "deploying" | "deployed" | "failed" | "rolled_back" | "unknown" {
  if (run.rollbackStatus === "succeeded") return "rolled_back";
  if (run.status !== "completed") return run.status === "reserved" || run.status === "queued" || run.status === "in_progress" ? "deploying" : "unknown";
  if (run.conclusion === "success") return "deployed";
  return ["failure", "timed_out", "cancelled", "startup_failure", "source_mismatch"].includes(String(run.conclusion)) ? "failed" : "unknown";
}
