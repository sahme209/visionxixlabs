/**
 * Opens the cockpit's Members page in the browser for the signed-in member, through the strict
 * workspace hand-off (the browser rechecks authentication, the exact workspace and the membership).
 * With template "approver" the invite form opens with the Approver role selected, which can
 * approve but not deploy, change settings or manage people. Grants nothing by itself.
 */
import { open } from "@tauri-apps/plugin-shell";
import { cockpitOrigin } from "./cockpitOrigin";
import { desktopClient, type WorkspaceMember } from "./desktopClient";
import { browserNavigationIntentPath, parseBrowserNavigationIntent } from "../../../lib/desktop/browserNavigationIntent";

type MembershipRead = { currentUserId: string; capabilities: string[]; members: WorkspaceMember[] };

/** The signed-in member, when they may manage people and their membership has both dates. */
export function manageMembership(read: MembershipRead | null | undefined) {
  if (!read?.capabilities?.includes("members:manage")) return undefined;
  const self = read.members.find(member => member.userId === read.currentUserId);
  return self?.acceptedAt && self.updatedAt ? self : undefined;
}

/** False when it could not be opened safely (nothing is opened then). */
export async function openWorkspaceMemberCockpit(organizationId: string, expectedUserId: string | null, owns: () => boolean, template?: "approver"): Promise<boolean> {
  if (!owns()) return false;
  const fresh = await desktopClient.listWorkspaceMembers();
  if (!owns() || !fresh.ok || (expectedUserId !== null && fresh.data.currentUserId !== expectedUserId)) return false;
  const currentMember = manageMembership(fresh.data);
  const now = Date.now();
  const hint = currentMember && parseBrowserNavigationIntent({
    destination: "members", expectedUserId: fresh.data.currentUserId, organizationId, membershipAcceptedAt: currentMember.acceptedAt,
    membershipUpdatedAt: currentMember.updatedAt, issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 300_000).toISOString(), ...(template ? { template } : {}),
  }, now);
  if (!hint || !owns()) return false;
  await open(`${cockpitOrigin()}${browserNavigationIntentPath(hint)}`);
  return true;
}

/** Home's "Invite an approver": the invite form with the Approver role chosen. */
export const openApproverInvite = (organizationId: string) => openWorkspaceMemberCockpit(organizationId, null, () => true, "approver");
