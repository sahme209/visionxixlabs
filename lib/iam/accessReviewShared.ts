/**
 * The parts of access review campaigns that the cockpit and desktop screens need in the browser: the role
 * list and the plain-language error text. No Node APIs here.
 */
import { reviewScheduleErrorText } from "./accessReviewSchedule";

export const BUILT_IN_ROLES = ["owner", "admin", "operator", "security_reviewer", "finance_viewer", "read_only"] as const;
export type BuiltInRole = (typeof BUILT_IN_ROLES)[number];

export function isBuiltInRole(value: unknown): value is BuiltInRole {
  return typeof value === "string" && (BUILT_IN_ROLES as readonly string[]).includes(value);
}

/** Plain-language text for campaign error codes, shared by the cockpit and the desktop app. */
export function accessReviewErrorText(error: string | undefined): string {
  switch (error) {
    case "name_required": return "Give the review a name (3 to 120 characters).";
    case "invalid_due_date": return "Pick a due date within the next year.";
    case "invalid_unused_days": return "Choose between 7 and 365 days for unused access.";
    case "campaign_already_open": return "Finish or cancel the open review before starting another.";
    case "campaign_not_found": return "That review wasn't found.";
    case "campaign_not_open": return "This review is already completed or cancelled.";
    case "item_not_found": return "That person isn't in this review.";
    case "self_review_refused": return "You can't review your own access. Another owner or admin has to.";
    case "reviewer_not_admin": return "Only workspace owners and admins can review access.";
    case "owner_decision_requires_owner": return "Only an owner can decide about an owner, or make someone an owner.";
    case "invalid_decision": return "Choose keep, revoke or change.";
    case "invalid_new_role": return "Choose a different role.";
    case "note_required": return "Add a short note saying why access is revoked or changed.";
    case "decisions_pending": return "Decide on everyone before completing the review.";
    case "would_remove_last_owner": return "This would leave the workspace without an owner. Keep at least one owner.";
    case "workspace_admin_required": return "Only workspace owners and admins can do that.";
    case "invalid_cadence": case "invalid_due_days": case "due_after_next_review": return reviewScheduleErrorText(error);
    default: return "Access reviews are unavailable right now. Try again shortly.";
  }
}
