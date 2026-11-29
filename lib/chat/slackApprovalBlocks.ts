/** Slack Block Kit messages for approval requests (pure). Text is escaped; nothing here comes from the chat request. */
import { isCodingAction } from "./chatApprovalService";

export const APPROVE_ACTION = "v19_approve";
export const REJECT_ACTION = "v19_reject";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export interface ApprovalCard { approvalRequestId: string; title: string; action: string; riskLevel: string; requiredApprovers: number; openUrl: string }

/** Readable name for a snapshot action such as `pipeline_stage:deploy:prod_gate`. */
export function describeAction(action: string): string {
  const m = /^pipeline_stage:([^:]+):([^:]+)/.exec(action);
  if (m) return `${m[1].replace(/_/g, " ")} pipeline, ${m[2].replace(/_/g, " ")} stage`;
  return action.replace(/[_:]/g, " ");
}

export function approvalRequestBlocks(card: ApprovalCard): { text: string; blocks: Record<string, unknown>[] } {
  const text = `Approval needed: ${card.title}`;
  const fields = [
    { type: "mrkdwn", text: `*What*\n${esc(describeAction(card.action))}` },
    { type: "mrkdwn", text: `*Risk*\n${esc(card.riskLevel)}` },
    { type: "mrkdwn", text: `*Approvals needed*\n${card.requiredApprovers}` },
  ];
  const coding = isCodingAction(card.action);
  const actions = coding
    ? [{ type: "button", text: { type: "plain_text", text: "Review in V19" }, url: card.openUrl, action_id: "v19_open" }]
    : [
        { type: "button", style: "primary", text: { type: "plain_text", text: "Approve" }, action_id: APPROVE_ACTION, value: card.approvalRequestId,
          confirm: { title: { type: "plain_text", text: "Approve?" }, text: { type: "mrkdwn", text: `Your vote is recorded as your V19 account.` }, confirm: { type: "plain_text", text: "Approve" }, deny: { type: "plain_text", text: "Cancel" } } },
        { type: "button", style: "danger", text: { type: "plain_text", text: "Reject" }, action_id: REJECT_ACTION, value: card.approvalRequestId },
        { type: "button", text: { type: "plain_text", text: "Open in V19" }, url: card.openUrl, action_id: "v19_open" },
      ];
  return {
    text,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*${esc(text)}*` } },
      { type: "section", fields },
      { type: "actions", block_id: `v19_approval`, elements: actions },
      { type: "context", elements: [{ type: "mrkdwn", text: coding ? "Coding changes are reviewed and approved in V19." : "Only linked V19 approvers can vote. Each vote counts once, here or in the app." }] },
    ],
  };
}

/** The line added under the request after a vote, so the channel sees progress. */
export function voteProgressText(input: { userMention: string; decision: "approved" | "rejected"; status: string; approvedCount: number; requiredApprovers: number; isTerminal: boolean }): string {
  const verb = input.decision === "approved" ? "approved" : "rejected";
  if (input.isTerminal) return `${input.userMention} ${verb}. This request is now *${input.status}*.`;
  return `${input.userMention} ${verb} (${input.approvedCount} of ${input.requiredApprovers} approvals).`;
}
