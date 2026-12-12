/**
 * Delete my account (data security round 6). Pure rules; the database work is in
 * workspaceDeletionServer.ts, which reuses the workspace deletion pipeline for the person's
 * personal workspace and then removes the account itself.
 *
 * A person types their own email to confirm. Refused while they are the only owner of a shared
 * workspace that still has other members (hand it over or delete it first), while a legal hold is
 * active on their personal workspace, or while their personal plan will bill again. Nothing is
 * removed for 7 days and they can cancel until then. Afterwards their personal workspace is deleted
 * table by table, then their memberships elsewhere, their own chats and AI history, and the sign-in
 * account itself. Shared workspaces keep what the person did in them (deploys, approvals, audit).
 */

export type AccountRefusal =
  | "confirm_mismatch"
  | "already_scheduled"
  | "sole_owner"
  | "legal_hold_active"
  | "plan_unreadable"
  | "cancel_plan_first";

export interface AccountRequestFacts {
  email: string;
  confirm: string;
  open: boolean;
  /** Shared workspaces where this person is the only owner and someone else is still a member. */
  soleOwnerOf: string[];
  /** Active legal holds on the personal workspace. */
  activeLegalHolds: number;
  /** The personal workspace's plan: "unreadable" when the lookup failed. */
  planStillBills: boolean | "unreadable";
}

export function accountDeletionRefusal(f: AccountRequestFacts): AccountRefusal | null {
  if (f.confirm.trim().toLowerCase() !== f.email.trim().toLowerCase()) return "confirm_mismatch";
  if (f.open) return "already_scheduled";
  if (f.soleOwnerOf.length > 0) return "sole_owner";
  if (f.activeLegalHolds > 0) return "legal_hold_active";
  if (f.planStillBills === "unreadable") return "plan_unreadable";
  if (f.planStillBills) return "cancel_plan_first";
  return null;
}

export const ACCOUNT_REFUSAL_TEXT: Record<AccountRefusal, string> = {
  confirm_mismatch: "Type your sign-in email exactly to confirm.",
  already_scheduled: "Deleting your account is already scheduled.",
  sole_owner: "You are the only owner of a shared workspace that still has other members. Make someone else an owner, or delete that workspace, first.",
  legal_hold_active: "A legal hold is active on your personal workspace's audit log. Release it first.",
  plan_unreadable: "V19 couldn't check your plan just now. Try again in a minute.",
  cancel_plan_first: "Your personal workspace has a paid plan that will bill again. Cancel it in Usage & billing first.",
};

/**
 * Shared workspaces this person would leave without an owner while others still use them.
 * `memberships` are the accepted memberships of every workspace where the person is an owner.
 */
export function soleOwnedSharedWorkspaces(
  memberships: ReadonlyArray<{ organizationId: string; userId: string; role: string }>,
  userId: string,
  personalWorkspaceId: string,
): string[] {
  const byOrg = new Map<string, Array<{ userId: string; role: string }>>();
  for (const m of memberships) {
    if (m.organizationId === personalWorkspaceId) continue;
    const list = byOrg.get(m.organizationId) ?? [];
    list.push(m);
    byOrg.set(m.organizationId, list);
  }
  const out: string[] = [];
  for (const [org, list] of byOrg) {
    const mine = list.some((m) => m.userId === userId && m.role === "owner");
    if (!mine) continue;
    const otherOwners = list.some((m) => m.userId !== userId && m.role === "owner");
    const others = list.some((m) => m.userId !== userId);
    if (others && !otherOwners) out.push(org);
  }
  return out.sort();
}

/**
 * The person's own rows outside any workspace, removed after their personal workspace: chats with
 * the Agent, AI call history, old execution logs and readiness reports, enterprise admin flags,
 * desktop sessions and memberships in other workspaces. The sign-in account goes last
 * (its cascades remove sign-in links, email tokens and legacy bots).
 */
export const ACCOUNT_USER_TABLES: readonly string[] = [
  "DesktopSessionRecord",
  "OrgMembership",
  "AxiomConversation",
  "AIInvocation",
  "ExecutionLog",
  "MultiCloudReadinessReport",
  "TerraformExecutionJob",
  "EnterpriseAdmin",
  "CodeSavedReply",
  // The person's own Cloud Operator sign-up record (email, linked account); its scores and schedules go with it.
  "Lead",
];

/** Receipt keys for account rows, so they never collide with workspace table names. */
export function accountKey(table: string): string {
  return `account:${table}`;
}

export const ACCOUNT_KEPT: readonly string[] = [
  "What you did in shared workspaces (deploys, approvals, tickets and their audit records), which belong to those workspaces.",
  "Approval requests and votes you cast, which are part of other people's records.",
];

export function accountScheduledEmail(input: { email: string; at: Date; link: string }): { subject: string; text: string } {
  return {
    subject: `Your V19 account will be deleted on ${input.at.toISOString().slice(0, 10)}`,
    text: [
      `You asked V19 to delete your account (${input.email}), your personal workspace and its data.`,
      "",
      `Nothing is removed until ${input.at.toUTCString()}. You can cancel before then:`,
      input.link,
      "",
      "After that, your data is removed, you can no longer sign in, and you get a receipt at this address.",
      "",
      "If you did not ask for this, cancel it and change your password.",
      "",
      "Sent by V19.",
    ].join("\n"),
  };
}
