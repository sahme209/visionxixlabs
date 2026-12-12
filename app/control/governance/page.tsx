import { SectionTabs } from "@/components/cockpit/SectionTabs";
import { GovernanceGates } from "@/components/cockpit/GovernanceGates";
import { NewEnvironment } from "@/components/cockpit/NewEnvironment";
import { restartWorkflowSourceFromArgs } from "@/lib/tauri/agentRestartWorkflowSource";
import { StatusDot } from "@/components/cockpit/StatusDot";
import { EnvironmentApprovalSelect } from "@/components/cockpit/EnvironmentApprovalSelect";
import { DeployApprovalQueue, type QueueItem } from "@/components/cockpit/DeployApprovalQueue";
import { ApprovalHandoffPanel } from "@/components/cockpit/ApprovalHandoffPanel";
import type { QueueFacts, QueuePull } from "@/lib/releaseops/approvalQueue";
import { approvalUrgency, githubPullReviewPath, sortByUrgency, summarizeApproval, waitedFor } from "@/lib/releaseops/approvalQueueKernel";
import { Reach } from "@/components/cockpit/Reach";
import { ApproverGroupsPanel } from "@/components/cockpit/ApproverGroupsPanel";
import { ApproverCoverage } from "@/components/cockpit/ApproverCoverage";
import { ApprovalWaits } from "@/components/cockpit/ApprovalWaits";
import { approverCoverage } from "@/lib/releaseops/approverCoverage";
import { readApproverCoverageFacts } from "@/lib/releaseops/approverCoverageFacts";
import { approvalWaits } from "@/lib/releaseops/approvalWaits";
import { readApprovalWaitsFacts } from "@/lib/releaseops/approvalWaitsFacts";
import { ChangeTicketRuleSelect } from "@/components/cockpit/ChangeTicketRuleSelect";
import { githubPullRequestReviewFromArgs } from "@/lib/tauri/agentGithubPullRequestReview";
import { githubBranchReviewFromArgs } from "@/lib/tauri/agentGithubBranchReview";
import { redirect } from "next/navigation";

import { currentContext } from "@/lib/auth/currentContext";
import { canDecideApprovals } from "@/lib/auth/platformAdmin";
import { prisma } from "@/lib/db";
import { pullRequestProposalReview } from "@/lib/cockpit/pullRequestProposalReview";
import { fileProposalReview } from "@/lib/cockpit/fileProposalReview";
import { ProposalFileDiff } from "@/components/cockpit/ProposalFileDiff";
import { ApprovalDecisionButtons } from "./ApprovalDecisionButtons";
import { PolicyAsCodePanel } from "@/components/cockpit/PolicyAsCodePanel";
import { BranchDeployRulesPanel } from "@/components/cockpit/BranchDeployRulesPanel";
import { RuleCover } from "@/components/cockpit/RuleCover";
import { readRuleCover } from "@/lib/releaseops/ruleCoverRead";
import { AgentIdentitiesPanel } from "@/components/cockpit/AgentIdentitiesPanel";
import { PreviewWindowPanel } from "@/components/cockpit/PreviewWindowPanel";
import { DeployCalendarPanel } from "@/components/cockpit/DeployCalendarPanel";
import { listPreviewVisits } from "@/lib/preview/previewStore";
import { visitSentence } from "@/lib/preview/previewKernel";
import { buildLifecycles, describeFinding } from "@/lib/releaseops/promotionLifecycle";

export default async function GovernancePage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/governance");
  if (!context.roles.length) return <p role="alert" className="text-sm text-zinc-300">A current workspace membership is required. Refresh to verify access.</p>;
  const organizationId = String(context.organizationId);
  // Agent gateway requests (Claude Code, Cursor, Copilot, MCP agents) are decided on Agent gateway;
  // count them here too so Governance never says nothing is waiting while they are.
  const gatewayPending = await Promise.resolve().then(() => prisma.agentGatewayRequest.count({ where: { organizationId, status: "pending" } })).catch(() => 0);
  const [members, environments, proposals] = await Promise.all([
    prisma.orgMembership.groupBy({ by: ["role"], where: { organizationId, acceptedAt: { not: null } }, _count: { _all: true } }),
    prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, slug: true, tier: true, approvalPolicyId: true, approverGroupId: true, changeTicketRule: true }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }] }),
    prisma.agentActionProposal.findMany({ where: { organizationId, status: "proposed" }, select: { id: true, toolName: true, argsJson: true, riskLevel: true, createdAt: true, approvalExpiresAt: true, actionDigest: true, proposedByUserId: true }, orderBy: { createdAt: "asc" }, take: 20 }),
  ]);
  // Read-only lifecycle view; a read failure hides the section instead of blocking Governance.
  const ruleCover = await readRuleCover(organizationId);
  const branchPolicies = await (async () => prisma.branchEnvironmentPolicy.findMany({ where: { organizationId }, take: 500, select: { repositoryId: true, environmentId: true, branchPattern: true, requirePromotionFromEnvironmentId: true, enabled: true, repository: { select: { remoteOwner: true, remoteName: true } } } }))().catch(() => null);
  const lifecycles = branchPolicies ? buildLifecycles(environments.map((e) => ({ id: e.id, name: e.name, tier: e.tier })), branchPolicies.map((p) => ({ repositoryId: p.repositoryId, repositoryName: `${p.repository.remoteOwner}/${p.repository.remoteName}`, environmentId: p.environmentId, branchPattern: p.branchPattern, requirePromotionFromEnvironmentId: p.requirePromotionFromEnvironmentId, enabled: p.enabled }))) : null;
  // A read failure shows every environment as having no rule rather than blocking the page.
  const policyLevels = await Promise.resolve().then(() => prisma.axiomApprovalPolicy.findMany({ where: { organizationId, id: { in: environments.flatMap((e) => (e.approvalPolicyId ? [e.approvalPolicyId] : [])) } }, select: { id: true, requiredApprovals: true, enabled: true } })).catch(() => [] as Array<{ id: string; requiredApprovals: number; enabled: boolean }>);
  const approvalLevel = (policyId: string | null) => { const p = policyId ? policyLevels.find((x) => x.id === policyId) : undefined; return p?.enabled ? p.requiredApprovals : 0; };
  const isOwner = context.roles.includes("owner");
  const canManage = isOwner || context.roles.includes("admin");
  const ownersAndAdmins = members.filter((m) => m.role === "owner" || m.role === "admin").reduce((sum, m) => sum + m._count._all, 0);
  // Merge requests whose GitHub pull request was merged, closed or pushed past close themselves first, and the
  // queue learns each pull request's title, link and author (lib/releaseops/approvalQueue.ts).
  // Loaded on demand: a page that can't reach GitHub still lists every request.
  const approvalQueue = await import("@/lib/releaseops/approvalQueue").catch(() => null);
  const queuePulls = approvalQueue ? await approvalQueue.reconcileGithubMergeApprovals(organizationId, { withWriters: true, actorUserId: null }).catch(() => new Map<string, QueuePull>()) : new Map<string, QueuePull>();
  // Deploy approval requests waiting for a decision (environments with an approval rule).
  const deployApprovals = await Promise.resolve().then(() => prisma.deployApprovalRequest.findMany({ where: { organizationId, status: "pending", expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, environmentId: true, repositoryFullName: true, commitSha: true, reason: true, requestedBy: true, requiredApprovals: true, approvals: true, createdAt: true, expiresAt: true, approverGroupId: true, kind: true } })).catch(() => [] as Array<{ id: string; environmentId: string; repositoryFullName: string; commitSha: string; reason: string; requestedBy: string; requiredApprovals: number; approvals: unknown; createdAt: Date; expiresAt: Date; approverGroupId: string | null; kind: string }>);
  // Approver groups (e.g. a change advisory board): their members decide deploys where an environment names them.
  // Looks at the release in the desktop preview window, recorded on the approval they were made for.
  const previewVisits = deployApprovals.length ? await listPreviewVisits(organizationId, String(context.userId), 200).catch(() => []) : [];
  const approverGroups = await Promise.resolve().then(() => prisma.approverGroup.findMany({ where: { organizationId }, orderBy: { slug: "asc" }, take: 50, select: { id: true, slug: true, name: true, memberUserIds: true } })).catch(() => [] as Array<{ id: string; slug: string; name: string; memberUserIds: string[] }>);
  // Approver coverage (owners and admins): can each approval rule be met by the people here now? Unread → hidden.
  const coverageFacts = canManage ? await readApproverCoverageFacts(organizationId) : null;
  const coverageScene = coverageFacts ? approverCoverage(coverageFacts, new Date()) : null;
  // Approval waits (owners and admins): lapsed, long-waiting and slow approvals, one person carrying them. Unread → hidden.
  const waitsFacts = canManage ? await readApprovalWaitsFacts(organizationId) : null;
  const waitsScene = waitsFacts ? approvalWaits(waitsFacts, new Date()) : null;
  const groupById = (id: string | null) => (id ? approverGroups.find((g) => g.id === id) : undefined);
  const userId = String(context.userId);
  // People who can be put in a group: accepted workspace members, shown by name or email.
  const people = await Promise.resolve().then(async () => {
    const rows = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, select: { userId: true }, take: 500 });
    const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true, email: true } });
    return users.map((u) => ({ id: u.id, label: u.name ? `${u.name} (${u.email})` : u.email })).sort((a, b) => a.label.localeCompare(b.label));
  }).catch(() => [] as Array<{ id: string; label: string }>);
  const envName = (id: string) => environments.find((e) => e.id === id)?.name ?? "an unknown environment";
  const canDecide = canDecideApprovals({ email: context.email, roles: context.roles });
  const queueFacts = approvalQueue ? await approvalQueue.describeQueue(organizationId, deployApprovals, queuePulls, context.email ?? null).catch(() => new Map<string, QueueFacts>()) : new Map<string, QueueFacts>();
  // Reach's glance for the first 20, read here so the riskiest request is listed first (rows past 20 read their own).
  const glances = deployApprovals.length ? await import("@/lib/reach/reachRoute").then((m) => m.readGlances(organizationId, deployApprovals.map((a) => a.id))).catch(() => null) : null;
  const queueNow = new Date();
  const queueItems: QueueItem[] = sortByUrgency(deployApprovals, (a) => ({ tone: glances?.[a.id]?.glance.tone ?? null, expiresAt: a.expiresAt, createdAt: a.createdAt }), queueNow).map((a) => {
    const facts = queueFacts.get(a.id);
    const requester = facts?.requester ?? "A member";
    const summary = summarizeApproval({ kind: a.kind, repositoryFullName: a.repositoryFullName, commitSha: a.commitSha, reason: a.reason }, envName(a.environmentId), requester);
    const [owner, repo] = summary.repository.split("/");
    const number = facts?.pull?.number ?? summary.number;
    const github = a.kind === "merge" && a.repositoryFullName.startsWith("github:");
    const mayDecide = a.approverGroupId ? Boolean(groupById(a.approverGroupId)?.memberUserIds.includes(userId)) : canManage;
    return {
      id: a.id, kind: summary.kind, title: facts?.pull?.title ?? summary.title, number, repository: summary.repository, targetBranch: facts?.pull?.targetBranch ?? summary.targetBranch,
      environment: envName(a.environmentId), commitSha: a.commitSha, requester, automatic: facts?.automatic ?? false, waited: waitedFor(a.createdAt), approvals: Array.isArray(a.approvals) ? a.approvals.length : 0, required: a.requiredApprovals,
      expires: a.expiresAt.toISOString().slice(0, 16).replace("T", " ") + " UTC", soon: approvalUrgency({ expiresAt: a.expiresAt }, queueNow).expiresSoon, approving: summary.approving, wroteIt: facts?.wroteIt === true, isRequester: a.requestedBy === userId,
      decidedBy: mayDecide ? null : a.approverGroupId ? `Members of ${groupById(a.approverGroupId)?.name ?? "the approver group"} decide.` : "Owners and admins decide.",
      reviewHref: github && owner && repo && number ? githubPullReviewPath(owner, repo, number) : null, githubUrl: github ? facts?.pull?.url ?? null : null,
    };
  });
  const queueExtras = Object.fromEntries(deployApprovals.map((a) => [a.id, <div key={a.id}>{previewVisits.filter((v) => v.approvalId === a.id).slice(0, 3).map((v) => <p key={v.id} className="mt-1 text-xs text-zinc-400">{visitSentence(v)}</p>)}<Reach subject={{ approval: a.id }} glanced={glances?.[a.id]} /></div>]));
  const reviewTime = new Date();
  const unavailable = proposals.filter(p => !p.actionDigest || p.approvalExpiresAt && p.approvalExpiresAt <= reviewTime).length;
  const own = proposals.filter(p => p.proposedByUserId === String(context.userId)).length;

  const nothingWaiting = !proposals.length && !gatewayPending && !deployApprovals.length;
  return (
    <div className="w-full min-w-0">

      <h1 className="text-2xl font-medium">Governance</h1>
      <p className="mt-1 text-sm leading-6 text-zinc-400">Decide what is waiting, choose who may approve, and set the rules each environment enforces.</p>

      <GovernanceGates
        gates={environments.map((e) => ({ id: e.id, name: e.name, tier: e.tier, approvals: approvalLevel(e.approvalPolicyId), group: groupById(e.approverGroupId ?? null)?.name ?? null, waiting: deployApprovals.filter((a) => a.environmentId === e.id).map((a) => ({ id: a.id, label: a.repositoryFullName.split("/").pop() ?? a.repositoryFullName, approvals: Array.isArray(a.approvals) ? a.approvals.length : 0, required: a.requiredApprovals })) }))}
        risks={{ high: proposals.filter((p) => p.riskLevel === "high").length, medium: proposals.filter((p) => p.riskLevel === "medium").length, low: proposals.filter((p) => p.riskLevel !== "high" && p.riskLevel !== "medium").length }}
        gateway={gatewayPending}
      />

      <SectionTabs label="Governance sections" keepMounted items={[{ id: "approvals", label: "Approvals", count: deployApprovals.length + proposals.length, tone: proposals.some((p) => p.riskLevel === "high") ? "red" : "amber", content: nothingWaiting ? <section aria-labelledby="deploy-approvals-heading" className="cockpit-allclear">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5.5c0 4.4-2.9 7.9-7 9.5-4.1-1.6-7-5.1-7-9.5V6l7-3z" /><path d="M9 12l2.2 2.2L15.2 10" /></svg>
        <h2 id="deploy-approvals-heading" className="scroll-mt-28">Nothing is waiting for a decision</h2>
        <p id="pending-approvals-heading" className="scroll-mt-28">Deployment approvals and Agent actions appear here the moment someone asks. Each approval is bound to the exact action, expires after 24 hours and needs a reviewer other than the person who asked.</p>
      </section> : <>
      <section aria-label="Governance next step" className="cockpit-card">
        <p className="text-sm leading-6 text-zinc-300">{canDecide ? "Inspect the target, content and current review below before deciding. Each action needs its own independent decision." : "An authorized independent reviewer handles the decisions below. You can inspect workspace roles and environment policies."}</p>
        {unavailable > 0 && <p role="status" className="mt-3 text-xs leading-5 text-amber-300">{unavailable} displayed {unavailable === 1 ? "proposal has" : "proposals have"} expired or lack an integrity binding. Request a fresh proposal; an old approval cannot restore it.</p>}
        {own > 0 && <p className="mt-2 text-xs leading-5 text-zinc-400">{own} displayed {own === 1 ? "proposal is" : "proposals are"} yours and must be decided by a different authorized reviewer.</p>}
        <details className="mt-3 text-xs leading-5 text-zinc-400"><summary className="cursor-pointer py-1">After a decision</summary><p className="mt-2">Approval can execute the exact Agent action shown below. Check its saved result before treating it as complete. If the outcome is uncertain, inspect its history before preparing another action; approval alone is not proof of success.</p><p className="mt-2">This inbox shows up to 20 pending Agent actions. Release, ticket and connected-app reviews remain in their exact workflows; this is not a complete approval or outcome history.</p></details>
      </section>

      <section aria-labelledby="deploy-approvals-heading" className="border-t border-white/8 py-6">
        <h2 id="deploy-approvals-heading" className="scroll-mt-28 text-base font-medium">Deployments and merges waiting for approval</h2>
        {deployApprovals.length === 0 ? <p className="cockpit-empty mt-3" data-tone="green">No deployment is waiting for approval.</p> : <div className="mt-4"><DeployApprovalQueue items={queueItems} extras={queueExtras} /></div>}
      </section>

      <section aria-labelledby="pending-approvals-heading" className="border-t border-white/8 py-6">
        <h2 id="pending-approvals-heading" className="scroll-mt-28 text-base font-medium">Agent actions waiting for approval</h2>
        {gatewayPending > 0 && <p className="mt-3 text-sm text-zinc-300">Agent gateway: {gatewayPending} waiting. <a href="/control/agent-gateway" className="underline">Review on Agent gateway</a></p>}
        {proposals.length === 0 ? (
          <p className="cockpit-empty mt-3" data-tone="green">{gatewayPending > 0 ? "No desktop Agent actions await approval." : "No Agent actions currently await approval."}</p>
        ) : (
          <div className="mt-4 divide-y divide-white/[0.07] border-y border-white/[0.07]">
            {proposals.map((proposal) => {
              const args = proposal.argsJson && typeof proposal.argsJson === "object" && !Array.isArray(proposal.argsJson) ? proposal.argsJson as Record<string, unknown> : {};
              const review = args._review && typeof args._review === "object" && !Array.isArray(args._review) ? args._review as Record<string, unknown> : null;
              const branchReview = proposal.toolName === "create_github_branch" ? githubBranchReviewFromArgs(args) : null;
              const isFileWrite = proposal.toolName === "commit_github_file" || proposal.toolName === "commit_github_files";
              const fileReview = fileProposalReview(proposal.toolName, args);
              const isPullRequest = proposal.toolName === "open_github_pull_request";
              const pullSource = isPullRequest ? githubPullRequestReviewFromArgs(args) : null;
              const restartSource = proposal.toolName === "trigger_aws_deploy" ? restartWorkflowSourceFromArgs(args) : null;
              const pullReview = isPullRequest ? pullRequestProposalReview(args) : null;
              return (
              <div key={proposal.id} className="grid gap-4 py-4 md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-center">
                <div className={(isFileWrite && fileReview) || (isPullRequest && pullReview) ? "min-w-0 md:col-span-3" : "min-w-0"}><p className="text-sm text-zinc-200">{proposal.toolName.replaceAll("_", " ")}</p><p className="mt-1 font-mono text-[12px] text-zinc-600">{proposal.id}</p>
                  {proposal.toolName === "create_github_branch" && <div className="mt-3 space-y-1 break-all text-xs text-zinc-400">
                    {branchReview ? <><p>Repository: {String(args.repositoryFullName)}</p><p>Create {branchReview.newBranchName} from {branchReview.baseBranch}.</p><p>Reviewed base commit: <span className="font-mono">{branchReview.baseSha}</span></p><p>Approval records your decision only; it does not create a branch. The requester executes separately at this exact commit; a changed base needs a fresh proposal.</p></> : <p role="alert" className="text-amber-300">No bound branch source. Request a new proposal before approval.</p>}
                  </div>}
                  {isFileWrite && (fileReview ? <details className="mt-3 min-w-0 text-xs text-zinc-400">
                    <summary className="cursor-pointer text-zinc-200">Review file changes</summary>
                    <p className="mt-3 break-all">Repository: {fileReview.repository} · Branch: {fileReview.branch}</p>
                    <p className="mt-2 text-zinc-300">{fileReview.message}</p>
                    <p className="mt-2">Approval records your decision only. The requester must execute this exact proposal separately. Tests have not been run by this review screen.</p>
                    <div className="mt-4 space-y-4">{fileReview.files.map(file => <section key={file.path} className="min-w-0">
                      <h3 className="mb-2 break-all font-mono text-zinc-200">{file.path}</h3>
                      <p className="mb-2 break-all text-[12px] text-zinc-500">Reviewed base: {file.baseSha ?? "New file"}</p>
                      <ProposalFileDiff before={file.before} after={file.after} label={`Proposed diff for ${file.path}`} />
                    </section>)}</div>
                  </details> : <p role="alert" className="mt-3 text-amber-300">File review is unavailable. Request a new proposal before approval.</p>)}
                  {isPullRequest && pullSource && <div className="mt-3 space-y-1 break-all text-xs text-zinc-400"><p>Reviewed head commit: <span className="font-mono">{pullSource.headSha}</span></p><p>Reviewed base commit: <span className="font-mono">{pullSource.baseSha}</span></p><p>Creation checks this pair but does not freeze the branches. A changed or unconfirmed result needs review; it is never automatically retried.</p></div>}
                  {isPullRequest && (pullReview && pullSource ? <details className="mt-3 min-w-0 text-xs text-zinc-400">
                    <summary className="cursor-pointer text-zinc-200">Review pull request</summary>
                    <p className="mt-3 break-all">Repository: {pullReview.repository}</p>
                    <p className="mt-1 break-all">Head: {pullReview.head}</p><p className="mt-1 break-all">Base: {pullReview.base}</p>
                    <p className="mt-2 wrap-break-word text-zinc-200">{pullReview.title}</p>
                    <p className="mt-2 whitespace-pre-wrap wrap-break-word">{pullReview.body || "No description provided."}</p>
                    <p className="mt-2">Approval records your decision only; it does not open, merge or deploy this pull request. The requester must execute separately after current access and source checks. Branch contents can change; inspect the current changes on GitHub before approving.</p>
                  </details> : <p role="alert" className="mt-3 text-amber-300">No bound pull-request source or valid metadata. Request a new proposal before approval.</p>)}
                  {proposal.toolName === "trigger_aws_deploy" && <div className="mt-3 space-y-1 break-all text-xs text-zinc-400">
                    <p className="text-amber-300">Restart the current task definition. Mutable image tags and application health are not verified.</p>
                    <p>Repository: {typeof args.repositoryFullName === "string" ? args.repositoryFullName : "Unavailable"} · Workflow ref: {typeof args.sourceRef === "string" ? args.sourceRef : "main"}</p>
                    {restartSource ? <div className="my-2 space-y-1 break-all"><p>Reviewed workflow tag: {restartSource.ref}</p><p>Reviewed source commit: <span className="font-mono">{restartSource.sourceCommitSha}</span></p><p>Workflow content digest: <span className="font-mono">{restartSource.workflowContentSha256}</span></p><p>Review only; the requester executes separately after fresh source and authority checks.</p></div> : <p role="alert">No bound workflow source. Request a new proposal before approval; rejection remains available.</p>}
                    {review?.kind === "ecs_restart_target" ? [["Environment", review.environmentId], ["Tier", review.environmentTier], ["Role", review.roleArn], ["Region", review.region], ["Cluster", review.ecsCluster], ["Service", review.ecsService], ["Target revision", review.targetUpdatedAt]].map(([label, value]) => <p key={String(label)}>{String(label)}: {typeof value === "string" ? value : "Unavailable"}</p>) : <p>No target review is bound. Request a new proposal.</p>}
                  </div>}
                </div>
                <div className="text-left sm:text-right"><p className="text-xs uppercase tracking-[0.12em] text-zinc-300">{proposal.riskLevel} risk</p><time className="mt-1 block text-xs text-zinc-600">{proposal.createdAt.toLocaleString()}</time></div>
                <ApprovalDecisionButtons proposalId={proposal.id} ownProposal={proposal.proposedByUserId === String(context.userId)} approveDisabledReason={proposal.toolName === "create_github_branch" && !branchReview ? "No bound branch source. Request a new proposal before approval." : isPullRequest && (!pullReview || !pullSource) ? "No bound pull-request source or valid metadata. Request a new proposal before approval." : isFileWrite && !fileReview ? "File review is unavailable. Request a new proposal before approval." : proposal.toolName === "trigger_aws_deploy" && (review?.kind !== "ecs_restart_target" || !restartSource) ? "No bound target review. Request a new proposal before approval; rejection remains available." : undefined} disabledReason={!canDecide ? "An authorized approver role is required." : !proposal.actionDigest ? "This legacy proposal has no integrity binding and cannot be decided in the browser." : proposal.approvalExpiresAt && proposal.approvalExpiresAt <= new Date() ? "This proposal has expired." : undefined} />
              </div>
            ); })}
          </div>
        )}
        <p className="mt-4 text-xs leading-5 text-zinc-600">Approvals are bound to the exact action, expire after 24 hours, require a separate authorized reviewer, and are claimed once before backend execution.</p>
      </section>
      </> }, { id: "approvers", label: "Approvers", content: <>
      {coverageScene ? <ApproverCoverage scene={coverageScene} /> : null}
      {waitsScene ? <ApprovalWaits scene={waitsScene} /> : null}
      <section aria-labelledby="approver-groups-heading" className="border-t border-white/8 py-6">
        <h2 id="approver-groups-heading" className="text-base font-medium">Approver groups</h2>
        <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">A named set of people, such as a change advisory board. When an environment uses a group, only its members can approve deployments there, whatever their role. An approval stops counting if its approver leaves the group or the workspace. Owners and admins create groups and add people; only owners remove people or delete a group.</p>
        <ApproverGroupsPanel groups={approverGroups.map((g) => ({ slug: g.slug, name: g.name, memberUserIds: g.memberUserIds }))} people={people} canEdit={canManage} isOwner={isOwner} />
      </section>

      <section aria-labelledby="organization-roles-heading" className="border-t border-white/8 py-6">
        <h2 id="organization-roles-heading" className="text-base font-medium">Organization roles</h2>
        <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">How many people hold each role in this workspace. <a href="/control/members" className="cockpit-link">Manage members</a></p>
        {members.length === 0 ? <p className="cockpit-empty-line mt-3">No accepted organization memberships were found.</p> : (
          <dl className="mt-3 flex flex-wrap gap-2">{members.map((entry) => <div key={entry.role} className="flex items-baseline gap-2 rounded-full bg-white/5 px-3 py-1.5"><dt className="text-xs capitalize text-zinc-400">{entry.role.replaceAll("_", " ")}</dt><dd className="text-sm tabular-nums text-zinc-100">{entry._count._all}</dd></div>)}</dl>
        )}
      </section>
      </> }, { id: "rules", label: "Environment rules", content: <>
      <section aria-labelledby="environment-approvals-heading" className="border-t border-white/8 py-6">
        <NewEnvironment canManage={canManage} environmentCount={environments.length} heading={<h2 id="environment-approvals-heading" className="scroll-mt-28 text-base font-medium">Environment approvals</h2>} intro={<p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">How many people, other than the person who asked, must approve a deployment to each environment (up to 5), and who may approve: owners and admins, or a named approver group such as a change advisory board. The person deploying requests approval from the desktop app; approve it on the Approvals tab. Owners and admins can add or raise a rule; only owners can lower or remove one. Every change is in the audit log.</p>} />
        {environments.length === 0 ? <p className="cockpit-empty mt-3">{canManage ? "No environments yet. Create the first one above, or import them from Harness, Octopus or Jenkins under Import." : "No environments yet. An owner or admin creates them here or in the desktop app under Settings → Environments."}</p> : (
          <div className="mt-4 divide-y divide-white/[0.07] border-y border-white/[0.07]">{environments.map((environment) => <div key={environment.id} data-env-slug={environment.slug} className="cockpit-env-row flex items-center justify-between gap-4 py-4"><div><p className="text-sm">{environment.name}</p><p className="mt-1 font-mono text-[12px] text-zinc-500">{environment.slug}</p></div><div className="cockpit-env-controls"><span className="cockpit-env-tier rounded-full bg-white/5 px-2 py-0.5 text-[12px] text-zinc-300">{environment.tier}</span><EnvironmentApprovalSelect environmentId={environment.id} environmentName={environment.name} level={approvalLevel(environment.approvalPolicyId)} canEdit={canManage} isOwner={isOwner} ownersAndAdmins={ownersAndAdmins} groups={approverGroups.map((g) => ({ slug: g.slug, name: g.name, size: g.memberUserIds.length }))} group={groupById(environment.approverGroupId ?? null)?.slug ?? null} /><ChangeTicketRuleSelect environmentId={environment.id} environmentName={environment.name} provider={(() => { const r = environment.changeTicketRule as { provider?: string; verify?: string } | null; return r?.provider ? (r.verify === "servicenow" ? "servicenow-verified" : r.provider) : null; })()} canEdit={canManage} isOwner={isOwner} />{environment.tier === "prod" && !approvalLevel(environment.approvalPolicyId) && <StatusDot tone="attention" label="Production without an approval rule" />}</div></div>)}</div>
        )}
      </section>
      <section aria-labelledby="branch-rules-heading" className="border-t border-white/8 py-6">
        <h2 id="branch-rules-heading" className="scroll-mt-28 text-base font-medium">Branch deploy rules</h2>
        <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">Which branches may deploy to each environment, and what every deploy must show first. Both the desktop app and the cockpit enforce the same rules; removing the last production rule makes production deploys refuse. Every change is in the audit log.</p>
        {ruleCover ? <RuleCover data={ruleCover} readAt={new Date().toISOString()} rulesAnchor="branch-rules-list" canAdd={canManage} /> : null}
        <div id="branch-rules-list" className="scroll-mt-28"><BranchDeployRulesPanel /></div>
      </section>
      <section aria-labelledby="agent-identities-heading" className="border-t border-white/8 py-6">
        <h2 id="agent-identities-heading" className="scroll-mt-28 text-base font-medium">AI coding agents</h2>
        <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">How V19 tells that Copilot, Codex, Cursor, Devin, Jules, Claude Code or your own agent worked on a change, whichever vendor it is. Every match shows the mark it came from, so a reviewer can see why.</p>
        <AgentIdentitiesPanel />
      </section>
      <section aria-labelledby="lifecycles-heading" className="border-t border-white/8 py-6">
        <h2 id="lifecycles-heading" className="text-base font-medium">Promotion lifecycles</h2>
        <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">The order releases move through environments for each repository, derived from enabled branch deploy rules that require promotion from an earlier environment. Environments in the same box have no promotion order between them. Deployment checks enforce these rules; this view only shows them.</p>
        {lifecycles === null ? <p role="status" className="cockpit-empty mt-3" data-tone="amber">Branch deploy rules could not be read. Refresh to try again.</p>
          : lifecycles.length === 0 ? <p className="cockpit-empty mt-3">No enabled branch deploy rules yet. Add them above (or in the desktop app under Settings → Environments) to define how releases are promoted.</p>
          : <ul className="mt-4 space-y-4">{lifecycles.map((l) => (
            <li key={l.repositoryId} className="rounded-xl border border-white/8 bg-[#111111] p-4">
              <p className="font-mono text-xs text-zinc-300">{l.repositoryName}</p>
              <ol aria-label={`Promotion order for ${l.repositoryName}`} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                {l.phases.map((phase, i) => <li key={i} className="flex items-center gap-2">{i > 0 && <span aria-hidden="true" className="text-zinc-500">→</span>}<span className="rounded-md border border-white/10 px-2.5 py-1 text-zinc-100">{phase.map(envName).join(" · ")}</span></li>)}
              </ol>
              {l.findings.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-5 text-amber-300">{l.findings.map((f, i) => <li key={i}>{describeFinding(f, envName)}</li>)}</ul>}
            </li>))}</ul>}
      </section>
      </> }, { id: "preview", label: "Preview window", content: <section aria-labelledby="preview-window-heading" className="border-t border-white/8 py-6">
        <h2 id="preview-window-heading" className="scroll-mt-28 text-base font-medium">Preview window</h2>
        <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">A window in the desktop app that shows a release running before someone approves it. It opens only this workspace&apos;s registered addresses, keeps no sign-ins, downloads nothing, and records each look on the approval. It is not a browser.</p>
        <PreviewWindowPanel organizationId={organizationId} />
      </section> }, { id: "handoffs", label: "Agent hand-offs", content: <section aria-labelledby="agent-handoffs-heading" className="border-t border-white/8 py-6">
        <h2 id="agent-handoffs-heading" className="scroll-mt-28 text-base font-medium">Agent hand-offs</h2>
        <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">An approver who would otherwise sit and wait hands their approval of a deploy to the V19 Agent. It approves for them once every condition holds and records it as approved by the Agent on their behalf. It counts as that person&apos;s approval, never a second person&apos;s.</p>
        <ApprovalHandoffPanel />
      </section> }, { id: "calendar", label: "Deploy calendar", content: <section aria-labelledby="deploy-calendar-heading" className="border-t border-white/8 py-6">
        <h2 id="deploy-calendar-heading" className="scroll-mt-28 text-base font-medium">Deploy calendar</h2>
        <p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-400">People book when they plan to deploy in the desktop app, Deployments → Calendar. V19 checks every slot against the release gate&apos;s change windows and freezes and against the other slots, and afterwards records whether the deploy went out on time, late or not at all. A slot never lets a deploy past the gate.</p>
        <DeployCalendarPanel />
      </section> }, { id: "policy", label: "Policy as code", content: canManage ? <PolicyAsCodePanel ownersAndAdmins={ownersAndAdmins} /> : <section aria-labelledby="policy-as-code-heading" className="border-t border-white/8 py-6"><h2 id="policy-as-code-heading" className="text-base font-medium">Policy as code</h2><p className="cockpit-empty mt-3">Owners and admins can download the workspace policy file and review change requests here.</p></section> }]} />
    </div>
  );
}
