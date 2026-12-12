/**
 * V19 Secrets: words shared by the cockpit and the desktop app. Browser-safe, no I/O.
 */

export const SECRETS_ERRORS: Record<string, string> = {
  workspace_admin_required: "Only owners and admins change secrets.",
  secrets_switched_off: "V19 Secrets is switched off on this V19 server. Secrets can still be saved under Services.",
  action_invalid: "That request couldn't be read. Nothing was changed.",
  reason_required: "Say why in at least 10 characters; approvers and the audit log see it.",
  invalid_name: "Use a name of letters, digits, dots, dashes and underscores, starting with a letter or digit (up to 63 characters).",
  invalid_value: "Enter a value.",
  value_too_short: "A secret is at least 4 characters.",
  value_too_large: "A secret can be at most 32 KB.",
  value_unchanged: "That is already the current value.",
  version_invalid: "Pick a version to restore.",
  version_not_found: "That version doesn't exist.",
  version_leaked: "That version was marked as leaked, so it can't be restored. Set a new value instead.",
  leak_note_required: "Say what happened in at least 10 characters; the audit log keeps it.",
  not_marked_leaked: "That secret isn't marked as leaked.",
  version_purged: "That version is too old to restore: earlier values are kept for 30 days after they're replaced.",
  environment_not_found: "That environment no longer exists.",
  secret_not_found: "That secret no longer exists.",
  limit: "This workspace has the most secrets allowed. Delete one first.",
  request_not_open: "That request has already finished.",
  rotate_days_invalid: "Use whole days from 1 to 730, or leave it empty for no reminder.",
  secrets_unavailable: "Secrets couldn't be read right now. Try again.",
  workspace_membership_required: "Sign in to a workspace to see its secrets.",
  desktop_session_required: "Sign in again to see secrets.",
};

export function secretsErrorText(code: string | undefined | null): string {
  return (code && SECRETS_ERRORS[code]) || "Secrets couldn't be read right now. Try again.";
}

export function requestStatusLabel(status: string): string {
  switch (status) {
    case "awaiting_approval": return "Waiting for approval";
    case "applied": return "Applied";
    case "blocked": return "Refused";
    case "canceled": return "Canceled";
    default: return status.replace(/_/g, " ");
  }
}

export function requestActionLabel(action: string, rollbackToVersion?: number | null): string {
  return action === "delete" ? "Delete" : action === "rollback" ? `Restore version ${rollbackToVersion ?? ""}`.trim() : "New value";
}

const BLOCKED: Record<string, string> = {
  approval_rejected: "an approver rejected it",
  approval_expired: "nobody approved it in time",
  deployment_freeze_active: "a deployment freeze is on",
  outside_change_window: "outside the environment's change window",
  change_ticket_required: "the environment needs a change ticket",
  requester_not_member: "the requester is no longer a member",
  environment_not_found: "its environment was removed",
};
export function blockedText(reason: string | null | undefined, detail?: string | null): string {
  if (!reason) return detail ?? "";
  return BLOCKED[reason] ?? (detail || reason.replace(/_/g, " "));
}

export function rotationLabel(rotation: { status: string; dueAt: string | null; daysLeft: number | null }): string {
  switch (rotation.status) {
    case "overdue": return `Rotation overdue since ${formatDay(rotation.dueAt)}`;
    case "due_soon": return rotation.daysLeft !== null && rotation.daysLeft <= 0 ? "Rotation due today" : `Rotation due in ${rotation.daysLeft} day${rotation.daysLeft === 1 ? "" : "s"}`;
    case "ok": return `Next rotation ${formatDay(rotation.dueAt)}`;
    default: return "No rotation reminder";
  }
}

export function consumerKindLabel(kind: string): string {
  return kind === "deployment" ? "Deployment" : kind === "hosting" ? "Hosting app" : kind === "batch" ? "Batch flow" : kind === "runner" ? "Test runner" : kind;
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { dateStyle: "medium" });
}

export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
