/** Slack HTTP handling for slash commands and button presses. Every request must carry a valid Slack signature. */
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { consumeLinkCode, decideFromChat, refusalText, type ChatActor, type ChatApprovalDeps } from "./chatApprovalService";
import { verifySlackSignature } from "./slackSignature";
import { APPROVE_ACTION, REJECT_ACTION, voteProgressText } from "./slackApprovalBlocks";

const MAX_BODY = 64 * 1024;
const ephemeral = (text: string) => NextResponse.json({ response_type: "ephemeral", text });

/** Reads the raw body (needed for the signature) and verifies it. Returns the body or a refusal response. */
export async function readSignedSlackBody(request: NextRequest, nowSeconds = Math.floor(Date.now() / 1000)): Promise<{ ok: true; body: string } | { ok: false; response: NextResponse }> {
  const body = await request.text();
  if (body.length > MAX_BODY) return { ok: false, response: NextResponse.json({ ok: false }, { status: 413 }) };
  const v = verifySlackSignature({ signingSecret: process.env.SLACK_SIGNING_SECRET, timestamp: request.headers.get("x-slack-request-timestamp"), signature: request.headers.get("x-slack-signature"), rawBody: body, nowSeconds });
  if (!v.ok) return { ok: false, response: NextResponse.json({ ok: false, error: v.reason === "not_configured" ? "slack_approvals_not_configured" : "invalid_slack_signature" }, { status: v.reason === "not_configured" ? 503 : 401 }) };
  return { ok: true, body };
}

const HELP = "V19 commands: `/v19 link CODE` links your V19 account (get the code in the V19 app under Settings, Approve from chat). `/v19 unlink` removes the link.";

export async function handleSlackCommand(body: string, deps: ChatApprovalDeps): Promise<NextResponse> {
  const f = new URLSearchParams(body);
  const team = f.get("team_id") ?? "", user = f.get("user_id") ?? "";
  if (!team || !user) return ephemeral("This request is missing the Slack workspace or user.");
  const actor: ChatActor = { provider: "slack", externalTenantId: team, externalUserId: user };
  const [verb, ...rest] = (f.get("text") ?? "").trim().split(/\s+/);
  switch ((verb ?? "").toLowerCase()) {
    case "link": {
      const r = await consumeLinkCode(deps, actor, rest.join(""));
      const msg: Record<typeof r, string> = {
        linked: "Linked. Approvals you vote on here are recorded as your V19 account.",
        invalid_code: "That code is not valid. Create a new one in the V19 app under Settings, Approve from chat.",
        expired: "That code has expired. Create a new one in the V19 app.",
        wrong_workspace: "This Slack workspace is not the one connected to your V19 workspace.",
        needs_admin_first: "A V19 workspace owner or admin must link first.",
        not_member: "Your V19 access to that workspace is not active.",
        owned_by_other: "This Slack account is already linked to a different V19 account. Run /v19 unlink first.",
      };
      return ephemeral(msg[r]);
    }
    case "unlink":
      return ephemeral((await deps.revokeLink(actor)) ? "Unlinked. You can no longer vote on V19 approvals from this Slack account." : "This Slack account is not linked.");
    default:
      return ephemeral(HELP);
  }
}

interface BlockActionsPayload { type?: string; team?: { id?: string }; user?: { id?: string }; actions?: { action_id?: string; value?: string }[]; response_url?: string; message?: { blocks?: unknown[] } }

/** Slack only accepts responses on its own hooks host; anything else is ignored. */
export const isSlackResponseUrl = (u: unknown): u is string => typeof u === "string" && /^https:\/\/hooks\.slack\.com\/actions\//.test(u);

export async function handleSlackInteraction(body: string, deps: ChatApprovalDeps, respond: (url: string, message: Record<string, unknown>) => Promise<void>): Promise<void> {
  let p: BlockActionsPayload;
  try { p = JSON.parse(new URLSearchParams(body).get("payload") ?? "") as BlockActionsPayload; } catch { return; }
  if (p.type !== "block_actions" || !isSlackResponseUrl(p.response_url)) return;
  const a = p.actions?.[0];
  if (!a || (a.action_id !== APPROVE_ACTION && a.action_id !== REJECT_ACTION) || typeof a.value !== "string" || a.value.length > 200) return;
  const team = p.team?.id, user = p.user?.id;
  if (!team || !user) return;
  const decision = a.action_id === APPROVE_ACTION ? "approved" : "rejected";
  const r = await decideFromChat(deps, { provider: "slack", externalTenantId: team, externalUserId: user }, a.value, decision);
  if (r.kind === "refused") {
    await respond(p.response_url, { response_type: "ephemeral", replace_original: false, text: refusalText(r.reason) });
    return;
  }
  const line = { type: "context", elements: [{ type: "mrkdwn", text: voteProgressText({ userMention: `<@${user}>`, decision, status: r.status, approvedCount: r.approvedCount, requiredApprovers: r.requiredApprovers, isTerminal: r.isTerminal }) }] };
  const original = Array.isArray(p.message?.blocks) ? (p.message!.blocks as Record<string, unknown>[]) : [];
  const kept = r.isTerminal ? original.filter((b) => b?.type !== "actions") : original;
  await respond(p.response_url, { replace_original: true, text: `Vote recorded: ${decision}`, blocks: [...kept, line].slice(-50) });
}

export async function postToSlackResponseUrl(url: string, message: Record<string, unknown>): Promise<void> {
  if (!isSlackResponseUrl(url)) return;
  try {
    await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(message), signal: AbortSignal.timeout(5000), redirect: "error" });
  } catch { /* best-effort: the vote is already recorded */ }
}
