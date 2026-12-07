import "server-only";

import { prisma } from "@/lib/db";
import { listChangeWriters } from "@/lib/connectors/github/githubWriteClient";
import { decideIndependentApproval, rolesOf, type IndependentApprovalDecision, type WriterIdentity } from "./independentApproval";
import { describeAgents, detectAgents, normalizeAgentIdentity, type AgentIdentityRule, type DetectedAgent } from "./agentAuthorship";

/**
 * IO for the separation-of-duties deploy rules on GitHub-hosted repositories:
 *   independent approver  nobody who wrote, committed or opened the change approves it (independentApproval.ts)
 *   agent changes         the same, whenever an AI coding agent worked on the change (agentAuthorship.ts)
 * The change is the commits from the environment's last successful deploy of this repository to the
 * commit being deployed, and the merged pull request that produced it.
 */

export interface SeparationRules { independentApprover: boolean; agentChanges: boolean }
export interface ChangeRead { complete: boolean; writers: WriterIdentity[]; agents: DetectedAgent[] }

/** The workspace's own agent identities, added to the built-in list. */
export async function workspaceAgentIdentities(organizationId: string): Promise<AgentIdentityRule[]> {
  const rows = await prisma.agentIdentity.findMany({ where: { organizationId }, select: { kind: true, value: true, vendor: true }, take: 200 });
  return rows.map((r) => normalizeAgentIdentity(r)).filter((r): r is AgentIdentityRule => r !== null);
}

export async function readChange(input: { organizationId: string; environmentId: string; owner: string; repo: string; commitSha: string; installationToken: string }): Promise<ChangeRead | null> {
  try {
    const last = await prisma.deploymentExecution.findFirst({
      where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: `${input.owner}/${input.repo}`, status: "completed", conclusion: "success", sourceCommitSha: { not: null } },
      orderBy: { createdAt: "desc" }, select: { sourceCommitSha: true },
    });
    const base = last?.sourceCommitSha && /^[a-f0-9]{40}$/.test(last.sourceCommitSha) ? last.sourceCommitSha : null;
    const r = await listChangeWriters({ owner: input.owner, repo: input.repo, head: input.commitSha, base, installationToken: input.installationToken });
    if (!r.ok) return null;
    const extra = await workspaceAgentIdentities(input.organizationId);
    return { complete: r.data.complete, writers: r.data.writers, agents: detectAgents(r.data.facts, extra) };
  } catch {
    return null;
  }
}

async function approverIdentities(userIds: string[]) {
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, name: true } });
  return userIds.map((id) => {
    const u = users.find((x) => x.id === id);
    return { userId: id, email: u?.email ?? null, label: u?.name || u?.email || "An approver" };
  });
}

/** Does this change need an approver who stood apart from it? Null when V19 can't tell (fail closed). */
export function independenceNeeded(rules: SeparationRules, change: ChangeRead | null): boolean | null {
  if (rules.independentApprover) return true;
  if (!rules.agentChanges) return false;
  if (!change) return null;
  if (change.agents.length) return true;
  // An incomplete list might hide an agent's commit.
  return change.complete ? false : null;
}

export type SeparationDecision = (IndependentApprovalDecision & { agents?: DetectedAgent[] })
  | { ok: true; notRequired: true; agents: DetectedAgent[] }
  | { ok: false; error: "independent_approval_rule_missing"; message: string; agents: DetectedAgent[] };

const UNVERIFIABLE = "This environment requires an approver who didn't work on the change (or on changes AI coding agents wrote), and V19 couldn't read the whole change from GitHub (it reads up to 250 commits). Nothing was dispatched; try again, or deploy a smaller change.";

/** Deploy-time check against the approval being used. */
export async function checkSeparation(input: { organizationId: string; environmentId: string; owner: string; repo: string; commitSha: string; rules: SeparationRules; approverUserIds: string[]; requiredApprovals: number; installationToken: string }): Promise<SeparationDecision> {
  const change = await readChange(input);
  const needed = independenceNeeded(input.rules, change);
  if (needed === null) return { ok: false, error: "change_writers_unverifiable", message: UNVERIFIABLE };
  const agents = change?.agents ?? [];
  if (!needed) return { ok: true, notRequired: true, agents };
  if (input.requiredApprovals === 0 || input.approverUserIds.length === 0) {
    const who = !input.rules.independentApprover && agents.length ? `An AI coding agent worked on this change (${describeAgents(agents)}), and this repository's deploy rule requires approval from someone who didn't work on such changes` : "This repository's deploy rule requires an approver who didn't work on the change";
    return { ok: false, error: "independent_approval_rule_missing", message: `${who}, but the environment requires no approval. An owner sets an approval rule under Governance → Environment approvals. Nothing was dispatched.`, agents };
  }
  const approvers = await approverIdentities(input.approverUserIds).catch(() => null);
  if (!approvers) return { ok: false, error: "change_writers_unverifiable", message: "V19 couldn't read who approved this deploy. Nothing was dispatched; try again." };
  const decision = decideIndependentApproval({ writers: change, approvers, requiredApprovals: input.requiredApprovals });
  if (!decision.ok && decision.error === "approver_wrote_change" && agents.length && !input.rules.independentApprover) {
    return { ...decision, agents, message: `An AI coding agent worked on this change (${describeAgents(agents)}), so it needs approval from someone who didn't write, commit or open it. ${decision.message}` };
  }
  return { ...decision, agents };
}

/** Before an approval is collected: does this commit need a separate approval because of the rules? */
export async function separationRequiredBeforeApproval(input: { organizationId: string; environmentId: string; owner: string; repo: string; commitSha: string; rules: SeparationRules; installationToken: string }): Promise<{ needed: boolean | null; agents: DetectedAgent[] }> {
  if (!input.rules.independentApprover && !input.rules.agentChanges) return { needed: false, agents: [] };
  const change = await readChange(input);
  return { needed: independenceNeeded(input.rules, change), agents: change?.agents ?? [] };
}

/** Approval-time check for one approver: null when they may approve, otherwise the refusal. */
export async function approverWroteChange(input: { organizationId: string; environmentId: string; owner: string; repo: string; commitSha: string; userId: string; rules: SeparationRules; installationToken: string }): Promise<null | { error: "approver_wrote_change" | "change_writers_unverifiable"; message: string }> {
  const change = await readChange(input);
  const needed = independenceNeeded(input.rules, change);
  if (needed === null || (needed && (!change || !change.complete))) return { error: "change_writers_unverifiable", message: "This environment requires an approver who didn't work on the change, and V19 couldn't read the whole change from GitHub. Try again in a moment." };
  if (!needed || !change) return null;
  const [me] = await approverIdentities([input.userId]);
  if (!rolesOf(me, change.writers).length) return null;
  const why = !input.rules.independentApprover && change.agents.length ? ` An AI coding agent worked on it (${describeAgents(change.agents)}), so` : " This environment requires";
  return { error: "approver_wrote_change", message: `You worked on this change (you wrote, committed or opened part of it).${why} an approver who didn't. Ask a colleague who didn't work on it to approve.` };
}

/** The separation rules any enabled deploy rule for this GitHub repository and environment sets. */
export async function separationRulesFor(organizationId: string, environmentId: string, owner: string, repo: string): Promise<SeparationRules> {
  const repository = await prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: owner, remoteName: repo }, select: { id: true } });
  if (!repository) return { independentApprover: false, agentChanges: false };
  const rules = await prisma.branchEnvironmentPolicy.findMany({ where: { organizationId, repositoryId: repository.id, environmentId, enabled: true }, select: { requireIndependentApprover: true, requireHumanReviewForAgentChanges: true }, take: 100 });
  return { independentApprover: rules.some((r) => r.requireIndependentApprover), agentChanges: rules.some((r) => r.requireHumanReviewForAgentChanges) };
}
