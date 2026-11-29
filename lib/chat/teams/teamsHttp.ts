/** Handles activities sent to the V19 Teams bot: link/unlink commands, choosing the channel, and card button presses. */
import "server-only";
import { consumeLinkCode, decideFromChat, refusalText, type ChatActor, type ChatApprovalDeps } from "../chatApprovalService";
import { TEAMS_APPROVE, TEAMS_REJECT, teamsApprovalCard } from "./teamsCards";

export interface TeamsActivity {
  type?: string; name?: string; text?: string; id?: string; serviceUrl?: string; channelId?: string;
  from?: { id?: string; aadObjectId?: string; name?: string };
  conversation?: { id?: string; tenantId?: string; conversationType?: string };
  channelData?: { tenant?: { id?: string } };
  value?: { action?: { type?: string; verb?: string; data?: { approvalRequestId?: unknown } } };
}

export interface TeamsIo {
  reply(activity: TeamsActivity, text: string): Promise<void>;
  /** Saves this Teams channel as where approval requests are posted. */
  saveChannel(organizationId: string, userId: string, conversationId: string, serviceUrl: string): Promise<void>;
  snapshotCard(approvalRequestId: string): Promise<{ title: string; action: string; riskLevel: string; requiredApprovers: number } | null>;
  openUrl(approvalRequestId: string): string;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Microsoft tenant and Entra user of the sender, or null if the activity does not state both consistently. */
export function teamsActor(a: TeamsActivity): ChatActor | null {
  const tenant = a.channelData?.tenant?.id ?? a.conversation?.tenantId;
  if (a.channelData?.tenant?.id && a.conversation?.tenantId && a.channelData.tenant.id !== a.conversation.tenantId) return null;
  const user = a.from?.aadObjectId;
  if (a.channelId !== "msteams" || !tenant || !user || !GUID.test(tenant) || !GUID.test(user)) return null;
  return { provider: "teams", externalTenantId: tenant.toLowerCase(), externalUserId: user.toLowerCase() };
}

/** Removes "<at>V19</at>" mentions and markup Teams adds around the bot's name. */
export const commandText = (t: string | undefined) => (t ?? "").replace(/<at>[^<]*<\/at>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").trim();

const HELP = "V19 commands: link CODE (get the code in the V19 app under Settings, Approve from chat), unlink, and post approvals here (owners and admins, in a channel).";

export async function handleTeamsMessage(a: TeamsActivity, deps: ChatApprovalDeps, io: TeamsIo): Promise<void> {
  const actor = teamsActor(a);
  if (!actor) return;
  const [verb, ...rest] = commandText(a.text).split(/\s+/);
  const v = (verb ?? "").toLowerCase();
  if (v === "link") {
    const r = await consumeLinkCode(deps, actor, rest.join(""));
    const msg: Record<typeof r, string> = {
      linked: "Linked. Approvals you vote on here are recorded as your V19 account.",
      invalid_code: "That code is not valid. Create a new one in the V19 app under Settings, Approve from chat.",
      expired: "That code has expired. Create a new one in the V19 app.",
      wrong_workspace: "This Microsoft tenant is not the one linked to your V19 workspace.",
      needs_admin_first: "A V19 workspace owner or admin must link Teams first. That sets which Microsoft tenant the workspace accepts.",
      not_member: "Your V19 access to that workspace is not active.",
      owned_by_other: "This Teams account is already linked to a different V19 account. Send unlink first.",
    };
    return io.reply(a, msg[r]);
  }
  if (v === "unlink") return io.reply(a, (await deps.revokeLink(actor)) ? "Unlinked. You can no longer vote on V19 approvals from this Teams account." : "This Teams account is not linked.");
  if (v === "post" && /^approvals\s+here$/i.test(rest.join(" "))) {
    const link = await deps.findLink(actor);
    if (!link || link.revokedAt) return io.reply(a, refusalText("not_linked"));
    if ((await deps.connectedTenant(link.organizationId, "teams")) !== actor.externalTenantId) return io.reply(a, refusalText("wrong_workspace"));
    const role = (await deps.memberRole(link.organizationId, link.userId))?.toLowerCase();
    if (role !== "owner" && role !== "admin") return io.reply(a, "Only a V19 workspace owner or admin can choose where approval requests are posted.");
    if (a.conversation?.conversationType !== "channel" || !a.conversation.id || !a.serviceUrl) return io.reply(a, "Send this in the Teams channel where approval requests should appear.");
    await io.saveChannel(link.organizationId, link.userId, a.conversation.id, a.serviceUrl);
    return io.reply(a, "Approval requests for your V19 workspace will be posted in this channel.");
  }
  return io.reply(a, HELP);
}

type InvokeResponse = { statusCode: number; type: string; value: unknown };
const message = (text: string): InvokeResponse => ({ statusCode: 200, type: "application/vnd.microsoft.activity.message", value: text });

/** Card button press (Action.Execute). The response replaces the card for the person who pressed. */
export async function handleTeamsInvoke(a: TeamsActivity, deps: ChatApprovalDeps, io: TeamsIo): Promise<InvokeResponse> {
  const actor = teamsActor(a);
  const act = a.value?.action;
  if (a.name !== "adaptiveCard/action" || act?.type !== "Action.Execute" || !actor) return message("This action is not supported.");
  if (act.verb !== TEAMS_APPROVE && act.verb !== TEAMS_REJECT) return message("This action is not supported.");
  const id = act.data?.approvalRequestId;
  if (typeof id !== "string" || !id || id.length > 200) return message("This approval could not be read.");
  const decision = act.verb === TEAMS_APPROVE ? "approved" : "rejected";
  const r = await decideFromChat(deps, actor, id, decision);
  if (r.kind === "refused") return message(refusalText(r.reason));
  const info = await io.snapshotCard(id);
  if (!info) return message(`Vote recorded: ${decision}.`);
  const footer = r.isTerminal ? `You ${decision}. This request is now ${r.status}.` : `You ${decision} (${r.approvedCount} of ${r.requiredApprovers} approvals).`;
  return { statusCode: 200, type: "application/vnd.microsoft.card.adaptive", value: teamsApprovalCard({ approvalRequestId: id, ...info, openUrl: io.openUrl(id), footer, decided: true }) };
}
