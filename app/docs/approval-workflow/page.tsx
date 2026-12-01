import type { Metadata } from "next";
import { Callout, DocFeedback, DocFooterNav, DocHeader, DocSection, TrustGrid, DocFigure } from "@/components/docs/DocPrimitives";
import { PipeFlow } from "@/components/marketing/pipeKit/PipeFlow";
import { APPROVAL_FLOW_STAGES } from "@/lib/marketing/approvalFlowModel";

export const metadata: Metadata = {
  title: "Approval workflow — V19 Documentation",
  description: "How V19 separates Agent proposals, independent human review, execution, and audit evidence.",
};

export default function ApprovalWorkflowPage() {
  return (
    <>
      <DocHeader
        kicker="Governance · Approvals"
        title="A write starts as a proposal."
        summary="For registered Agent tools, low-risk context can be inspected inline; medium- and high-risk changes become proposals that require explicit human approval."
      />

      <Callout title="Preview workflow reference">
        Separate requester execution is a local preview and is not production-activated. Your installed version may not include an Execute control. Check the controls and release guidance for your installed version; approval status alone does not prove that an action ran.
      </Callout>

      <section aria-labelledby="approval-flow" className="my-10">
        <h2 id="approval-flow" className="text-xl font-medium text-zinc-100">How a write moves through V19</h2>
        <p className="mt-2 text-[15px] leading-7 text-zinc-400">Five stages, each passing something specific to the next. If a stage refuses, the request stops there and the decision is recorded.</p>
        <div className="mt-6"><PipeFlow stages={APPROVAL_FLOW_STAGES} label="How a write moves through V19" /></div>
      </section>

      <Callout variant="safe" title="Proposal approval boundary">
        Medium- and high-risk tool calls do not execute inside the decision loop. An authorized independent human reviewer must approve the exact persisted proposal. Approval permission is distinct from execution permission.
      </Callout>

      <DocFigure src="/docs/desktop/deployments.webp" alt="The Deployments view in the V19 desktop app with a release selected" caption="Deployments with a selected release and its recorded approvals, shown with synthetic example records." />
      <DocSection id="risk" title="Risk classification" kicker="01">
        <ul className="ml-1 list-inside list-disc space-y-1.5 text-zinc-400">
          <li><strong>Low risk:</strong> read-only checks can execute inline and are still recorded.</li>
          <li><strong>Medium risk:</strong> reversible configuration or repository changes require approval.</li>
          <li><strong>High risk:</strong> deployments and sensitive configuration require approval.</li>
          <li><strong>Production context:</strong> risk can only escalate; it is never reduced for convenience.</li>
        </ul>
      </DocSection>

      <DocSection id="decision" title="Approve or reject" kicker="02">
        <p>The proposal shows the requested tool, arguments, risk, workspace, and status. Approval and rejection use separate authenticated endpoints. The Agent cannot approve its own request.</p>
      </DocSection>

      <DocSection id="desktop-release-review" title="Execution requirements and View release review in desktop Deployments">
        <p>In desktop versions with this Overview, open <strong>Deployments</strong> and select the exact submitted release version. Below <strong>Readiness</strong>, the <strong>Execution requirements</strong> panel explains that exact approvals and verified evidence are required before execution.</p>
        <p>When <strong>View release review</strong> is available, it opens the merge review for that same release version. Find the button below the scrolling evidence in the wide inspector, or in the toolbar beneath the section tabs in a compact window. Use Tab to reach the button after the section tabs. Opening review records no approval and runs no operation.</p>
        <p>If <strong>View release review</strong> is unavailable while the release is refreshing or its version cannot be verified, wait for the refresh or use <strong>Refresh</strong> before opening review. A draft, closed release or release with no pull request required does not offer this merge review shortcut. A recorded readiness decision of <strong>Ready for human review</strong> means a reviewer can inspect the request. It is not an approval, it doesn&apos;t run anything, and it says nothing about application health.</p>
      </DocSection>

      <DocSection id="slack" title="Approve from Slack">
        <p>Approvers can vote on approval requests from Slack. A workspace owner or admin connects Slack under <strong>Integrations</strong> and chooses a channel in <strong>Settings</strong>, under <strong>Approve from chat</strong>. New approval requests are then posted there with <strong>Approve</strong>, <strong>Reject</strong> and <strong>Open in V19</strong> buttons.</p>
        <p>Each person links their own Slack account once: in <strong>Settings</strong>, under <strong>Approve from chat</strong>, select <strong>Create link code</strong>, then type the command it shows, such as <code>/v19 link ABCDE-FGH23</code>, in Slack. The code works once and expires after ten minutes. <code>/v19 unlink</code> removes the link.</p>
        <p>Every press is checked again: the request must come from the Slack workspace connected to your V19 workspace, and your V19 account must still be an accepted member with an approver role (owner, admin, operator or security reviewer). The vote is recorded as your V19 account, so it counts once whether you vote in Slack or in V19, and it appears in the audit log. Coding changes are not approved from Slack; they must be reviewed in V19.</p>
      </DocSection>

      <DocSection id="teams" title="Approve from Microsoft Teams">
        <p>Add the V19 bot to your team. In the desktop app, under <strong>Settings</strong>, <strong>Approve from chat</strong>, select <strong>Create Teams link code</strong> and send the command it shows, such as <code>link ABCDE-FGH23</code>, to the V19 bot. The first person to link must be a V19 workspace owner or admin; their link sets which Microsoft tenant the workspace accepts, and later links must come from that tenant.</p>
        <p>To choose where approval requests appear, a linked owner or admin sends <code>post approvals here</code> to the V19 bot in that channel. Requests then arrive as cards with <strong>Approve</strong>, <strong>Reject</strong> and <strong>Open in V19</strong>. The same checks as Slack apply on every press, and the vote counts once across Teams, Slack and V19. Send <code>unlink</code> to the bot to remove your link.</p>
      </DocSection>

      <DocSection id="execution" title="Execution and recovery" kicker="03">
        <p>In the separate-execution preview, approval records review only. The original requester must use a separate execution step for a supported action; current authorization, exact proposal and target checks still apply. An AWS ECS request depends on a separately configured tenant-owned workflow. Approval or dispatch acceptance does not verify ECS execution, service health or rollback; each requires independent outcome evidence. The website preview grants no execution authority.</p>
      </DocSection>

      <DocSection id="audit" title="Audit evidence" kicker="04">
        <p>Every tool call receives an action record, including low-risk reads. The record distinguishes proposed, approved, rejected, executed, and failed states so observation is as reviewable as mutation.</p>
      </DocSection>

      <DocSection id="trust" title="Trust questions">
        <TrustGrid items={[
          { question: "Can the Agent write without approval?", answer: "Not through registered medium- and high-risk Agent tools. The separate-execution preview also requires independent review and requester execution." },
          { question: "Can production lower the risk?", answer: "No. Production context raises risk; it never lowers it." },
          { question: "Who approves?", answer: "An independent human reviewer with current approval permission, authenticated through the desktop-session path." },
          { question: "Are reads recorded?", answer: "Yes. Low-risk tool calls receive executed action records." },
          { question: "Does approval prove success?", answer: "No. Approval is one requirement; execution must pass current checks. The external result and validation provide outcome evidence." },
          { question: "Is every rollback universal?", answer: "No. Automatic ECS rollback is not verified by this preview or by approval. Recovery depends on the configured tenant-owned workflow and independently observed evidence." },
        ]} />
      </DocSection>

      <DocFooterNav prev={{ href: "/docs/releaseops", label: "ReleaseOps overview" }} next={{ href: "/docs/security-model", label: "Security model" }} />
      <DocFeedback />
    </>
  );
}
