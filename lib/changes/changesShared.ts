/** Client-safe pieces of the production-changes API (no database imports), shared by the cockpit and desktop. */
export const ACKNOWLEDGE_NOTE_MIN = 10;

/** Plain words for every error either route can return, shared by both apps. */
export function changesErrorText(error: string | undefined): string {
  switch (error) {
    case "note_required": return `Say what you found (at least ${ACKNOWLEDGE_NOTE_MIN} characters).`;
    case "workspace_admin_required": return "Only an owner or admin can record a review.";
    case "observed_change_not_open": return "Someone already reviewed this change, or it is now explained. Refresh to see it.";
    case "desktop_session_required": case "workspace_membership_required": return "Sign in to this workspace again to see its changes.";
    default: return "Changes could not be read right now. Try again in a moment.";
  }
}

export const CHANGE_PROVIDER_LABEL: Record<string, string> = { aws_cloudtrail: "AWS CloudTrail", azure_activity: "Azure Activity Log", gcp_audit: "Google Cloud Audit Logs", kubernetes_audit: "Kubernetes audit", launchdarkly_audit: "LaunchDarkly audit log", cloudflare_audit: "Cloudflare audit log", github_audit: "GitHub audit log" };
export const GOVERNED_CHANGE_STATUS_LABEL: Record<string, string> = { allowed: "Allowed", awaiting_approval: "Waiting for approval", blocked: "Refused", applied: "Applied", failed: "Failed", rolled_back: "Rolled back", halted: "Halted by health check" };

/** An unexplained change nobody has reviewed yet: what an owner or admin is asked to act on. */
export function needsReview(o: { explained: boolean; acknowledgedAt: string | null }): boolean { return !o.explained && !o.acknowledgedAt; }
