/**
 * Approve from chat (Slack now, Microsoft Teams next).
 *
 * A chat button press is only a request. Before any vote is recorded we check, on every press:
 *  1. the chat workspace that signed the request is the one connected to the V19 workspace (no cross-tenant),
 *  2. the chat user has linked their own V19 account with a one-time code, and the link is not revoked,
 *  3. that V19 user is a current, accepted member with an approver role (owner, admin, operator, security reviewer),
 *  4. the approval belongs to that workspace.
 * The vote is then recorded as that V19 user through the same quorum writer the web and desktop use,
 * so a person who votes in Slack cannot vote again in the app. Coding changes are never approved from
 * chat: they require reviewing the exact artifact in V19.
 *
 * All I/O is injected so the rules are tested without a database or Slack.
 */
import { LINK_CODE_TTL_MS, hashLinkCode, newLinkCode, normalizeLinkCode } from "./linkCode";

export type ChatProvider = "slack" | "teams";
export type ChatDecision = "approved" | "rejected";
const APPROVER_ROLES = new Set(["owner", "admin", "operator", "security_reviewer"]);
const ADMIN_ROLES = new Set(["owner", "admin"]);

export interface ChatActor { provider: ChatProvider; externalTenantId: string; externalUserId: string }
export interface LinkRow { organizationId: string; userId: string; revokedAt: Date | null }
export interface CodeRow { id: string; organizationId: string; userId: string; provider: string; expiresAt: Date; consumedAt: Date | null }
export interface SnapshotInfo { organizationId: string; action: string; status: string; requiredApprovers: number }
export type VoteOutcome =
  | { kind: "accepted"; status: string; approvedCount: number; rejectedCount: number; requiredApprovers: number; isTerminal: boolean }
  | { kind: "reject"; reason: string };

export interface ChatApprovalDeps {
  now(): Date;
  /** The external tenant (Slack team id / Microsoft tenant id) the workspace accepts, or null when none is set. */
  connectedTenant(organizationId: string, provider: ChatProvider): Promise<string | null>;
  /**
   * Teams only: records the tenant on the first link by an owner or admin and returns the bound tenant
   * (the existing one if another request bound it first). Slack is bound by its connection instead.
   */
  bindTenant?(organizationId: string, provider: ChatProvider, externalTenantId: string, userId: string): Promise<string>;
  /** Current accepted membership role, or null for a removed, suspended or never-accepted member. */
  memberRole(organizationId: string, userId: string): Promise<string | null>;
  findLink(actor: ChatActor): Promise<LinkRow | null>;
  /** Creates the link, or re-activates the same person's revoked link. Must refuse a link owned by someone else. */
  saveLink(actor: ChatActor, organizationId: string, userId: string): Promise<"saved" | "owned_by_other">;
  revokeLink(actor: ChatActor): Promise<boolean>;
  storeCode(row: { codeHash: string; organizationId: string; userId: string; provider: ChatProvider; expiresAt: Date }): Promise<void>;
  /** Atomically marks the code consumed and returns it; null when missing or already consumed. */
  consumeCode(codeHash: string, at: Date): Promise<CodeRow | null>;
  snapshot(approvalRequestId: string): Promise<SnapshotInfo | null>;
  /** Records the vote as `userId` and, when terminal, resumes the pipeline and writes the audit trail. */
  vote(input: { approvalRequestId: string; organizationId: string; userId: string; decision: ChatDecision; via: ChatProvider }): Promise<VoteOutcome>;
}

export async function createLinkCode(deps: ChatApprovalDeps, input: { organizationId: string; userId: string; provider: ChatProvider }) {
  const code = newLinkCode();
  const expiresAt = new Date(deps.now().getTime() + LINK_CODE_TTL_MS);
  await deps.storeCode({ codeHash: hashLinkCode(code), organizationId: input.organizationId, userId: input.userId, provider: input.provider, expiresAt });
  return { code, expiresAt };
}

export type LinkResult = "linked" | "invalid_code" | "expired" | "wrong_workspace" | "needs_admin_first" | "not_member" | "owned_by_other";

export async function consumeLinkCode(deps: ChatApprovalDeps, actor: ChatActor, typed: string): Promise<LinkResult> {
  const code = normalizeLinkCode(typed);
  if (!code) return "invalid_code";
  const now = deps.now();
  const row = await deps.consumeCode(hashLinkCode(code), now);
  if (!row || row.provider !== actor.provider) return "invalid_code";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  const role = await deps.memberRole(row.organizationId, row.userId);
  if (!role) return "not_member";
  let tenant = await deps.connectedTenant(row.organizationId, actor.provider);
  if (tenant === null && deps.bindTenant) {
    if (!ADMIN_ROLES.has(role.toLowerCase())) return "needs_admin_first";
    tenant = await deps.bindTenant(row.organizationId, actor.provider, actor.externalTenantId, row.userId);
  }
  if (tenant !== actor.externalTenantId) return "wrong_workspace";
  return (await deps.saveLink(actor, row.organizationId, row.userId)) === "saved" ? "linked" : "owned_by_other";
}

export type DecideResult =
  | { kind: "recorded"; decision: ChatDecision; status: string; approvedCount: number; requiredApprovers: number; isTerminal: boolean }
  | { kind: "refused"; reason: "not_linked" | "wrong_workspace" | "not_member" | "forbidden_role" | "not_found" | "review_in_v19" | "already_decided" | "already_voted" | "vote_failed" | string };

export async function decideFromChat(deps: ChatApprovalDeps, actor: ChatActor, approvalRequestId: string, decision: ChatDecision): Promise<DecideResult> {
  const refuse = (reason: string): DecideResult => ({ kind: "refused", reason });
  const link = await deps.findLink(actor);
  if (!link || link.revokedAt) return refuse("not_linked");
  if ((await deps.connectedTenant(link.organizationId, actor.provider)) !== actor.externalTenantId) return refuse("wrong_workspace");
  const role = await deps.memberRole(link.organizationId, link.userId);
  if (!role) return refuse("not_member");
  if (!APPROVER_ROLES.has(role.toLowerCase())) return refuse("forbidden_role");
  const snap = await deps.snapshot(approvalRequestId);
  if (!snap || snap.organizationId !== link.organizationId) return refuse("not_found");
  if (isCodingAction(snap.action)) return refuse("review_in_v19");
  if (snap.status !== "pending") return refuse("already_decided");
  let out: VoteOutcome;
  try {
    out = await deps.vote({ approvalRequestId, organizationId: link.organizationId, userId: link.userId, decision, via: actor.provider });
  } catch {
    return refuse("vote_failed");
  }
  if (out.kind === "reject") return refuse(out.reason);
  return { kind: "recorded", decision, status: out.status, approvedCount: out.approvedCount, requiredApprovers: out.requiredApprovers, isTerminal: out.isTerminal };
}

/** Coding changes need the exact artifact reviewed in V19 (digest-bound); chat cannot show it. */
export const isCodingAction = (action: string) => action.startsWith("pipeline_stage:ai_coding:");

/** Plain words for each refusal, shown only to the person who pressed the button. */
export function refusalText(reason: string): string {
  switch (reason) {
    case "not_linked": return "Link your V19 account first: in the V19 app open Settings, Approve from chat, and type the code here with /v19 link CODE.";
    case "wrong_workspace": return "This chat workspace is not the one connected to your V19 workspace.";
    case "not_member": return "Your V19 access to this workspace is not active.";
    case "forbidden_role": return "Your V19 role cannot approve. Ask an owner, admin, operator or security reviewer.";
    case "not_found": return "This approval was not found in your V19 workspace.";
    case "review_in_v19": return "Coding changes must be reviewed in V19 before they can be approved.";
    case "already_decided": return "This approval has already been decided.";
    case "already_voted": return "You have already voted on this approval.";
    case "approval_actor_provenance_required": return "This approval must be replaced in V19 before anyone can vote.";
    default: return "Your vote was not recorded. Try again, or decide in V19.";
  }
}
