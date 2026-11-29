/** Adaptive Cards for Teams approval requests (pure). Uses Universal Actions (Action.Execute). */
import { isCodingAction } from "../chatApprovalService";
import { describeAction } from "../slackApprovalBlocks";

export const TEAMS_APPROVE = "v19_approve";
export const TEAMS_REJECT = "v19_reject";

export interface TeamsApprovalCard { approvalRequestId: string; title: string; action: string; riskLevel: string; requiredApprovers: number; openUrl: string; footer?: string; decided?: boolean }

export function teamsApprovalCard(c: TeamsApprovalCard): Record<string, unknown> {
  const coding = isCodingAction(c.action);
  const open = { type: "Action.OpenUrl", title: coding ? "Review in V19" : "Open in V19", url: c.openUrl };
  const actions = c.decided || coding ? [open] : [
    { type: "Action.Execute", title: "Approve", verb: TEAMS_APPROVE, style: "positive", data: { approvalRequestId: c.approvalRequestId } },
    { type: "Action.Execute", title: "Reject", verb: TEAMS_REJECT, style: "destructive", data: { approvalRequestId: c.approvalRequestId } },
    open,
  ];
  return {
    type: "AdaptiveCard", $schema: "http://adaptivecards.io/schemas/adaptive-card.json", version: "1.4",
    body: [
      { type: "TextBlock", text: `Approval needed: ${c.title}`, weight: "Bolder", wrap: true },
      { type: "FactSet", facts: [{ title: "What", value: describeAction(c.action) }, { title: "Risk", value: c.riskLevel }, { title: "Approvals needed", value: String(c.requiredApprovers) }] },
      { type: "TextBlock", text: c.footer ?? (coding ? "Coding changes are reviewed and approved in V19." : "Only linked V19 approvers can vote. Each vote counts once, here or in the app."), isSubtle: true, wrap: true, size: "Small" },
    ],
    actions,
  };
}
