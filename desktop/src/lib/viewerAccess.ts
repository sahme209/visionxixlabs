/**
 * One place for what a workspace viewer (Read only or Finance viewer) can't do, and the reason the
 * app shows next to each disabled control. Every surface uses the same wording so a viewer never
 * sees an enabled button that the server will refuse.
 */
export type WorkspaceRole = "owner" | "admin" | "operator" | "security_reviewer" | "finance_viewer" | "read_only";

export type ViewerRestrictedAction = "deploy" | "plan_release" | "runbook_draft";

export const VIEWER_ROLES: readonly WorkspaceRole[] = ["read_only", "finance_viewer"];

export function isViewerRole(role: WorkspaceRole | undefined): boolean {
  return role !== undefined && VIEWER_ROLES.includes(role);
}

const REASONS: Record<ViewerRestrictedAction, string> = {
  deploy: "Viewers can't start deployments. An owner, admin or operator can.",
  plan_release: "Viewers can't plan releases. An owner, admin or operator can.",
  runbook_draft: "Viewers can't create runbook drafts. An owner, admin or operator can.",
};

/** The reason to show next to a disabled control, or undefined when the role may use it. */
export function viewerRestriction(role: WorkspaceRole | undefined, action: ViewerRestrictedAction): string | undefined {
  return isViewerRole(role) ? REASONS[action] : undefined;
}
