import type { VerifiedDesktopIdentity } from "./desktopClient";

/**
 * The one label every screen shows for the current workspace: the server's display label (its name,
 * else "Personal workspace" or "Shared workspace · …"), or "Workspace" when an older server sends none.
 */
export const UNLABELLED_WORKSPACE = "Workspace";
export function workspaceLabel(identity: Pick<VerifiedDesktopIdentity, "workspaceName">): string {
  return identity.workspaceName?.trim() || UNLABELLED_WORKSPACE;
}
