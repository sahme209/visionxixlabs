import "server-only";

import { prisma } from "@/lib/db";
import { listChangeWriters } from "@/lib/connectors/github/githubWriteClient";
import { decideIndependentApproval, rolesOf, type IndependentApprovalDecision, type WriterIdentity } from "./independentApproval";

/**
 * IO for the independent-approver deploy rule (see independentApproval.ts): the change is the commits
 * from the environment's last successful deploy of this repository to the commit being deployed.
 */
export async function readChangeWriters(input: { organizationId: string; environmentId: string; owner: string; repo: string; commitSha: string; installationToken: string }): Promise<{ complete: boolean; writers: WriterIdentity[] } | null> {
  try {
    const last = await prisma.deploymentExecution.findFirst({
      where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: `${input.owner}/${input.repo}`, status: "completed", conclusion: "success", sourceCommitSha: { not: null } },
      orderBy: { createdAt: "desc" }, select: { sourceCommitSha: true },
    });
    const base = last?.sourceCommitSha && /^[a-f0-9]{40}$/.test(last.sourceCommitSha) ? last.sourceCommitSha : null;
    const r = await listChangeWriters({ owner: input.owner, repo: input.repo, head: input.commitSha, base, installationToken: input.installationToken });
    return r.ok ? { complete: r.data.complete, writers: r.data.writers } : null;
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

/** Deploy-time check: do enough of this approval's approvers stand apart from the change? */
export async function checkIndependentApprovers(input: { organizationId: string; environmentId: string; owner: string; repo: string; commitSha: string; approverUserIds: string[]; requiredApprovals: number; installationToken: string }): Promise<IndependentApprovalDecision> {
  const writers = await readChangeWriters(input);
  const approvers = await approverIdentities(input.approverUserIds).catch(() => null);
  if (!approvers) return { ok: false, error: "change_writers_unverifiable", message: "V19 couldn't read who approved this deploy. Nothing was dispatched; try again." };
  return decideIndependentApproval({ writers, approvers, requiredApprovals: input.requiredApprovals });
}

/** Approval-time check for one approver: null when they may approve, otherwise the refusal. */
export async function approverWroteChange(input: { organizationId: string; environmentId: string; owner: string; repo: string; commitSha: string; userId: string; installationToken: string }): Promise<null | { error: "approver_wrote_change" | "change_writers_unverifiable"; message: string }> {
  const writers = await readChangeWriters(input);
  if (!writers || !writers.complete) return { error: "change_writers_unverifiable", message: "This environment requires that nobody who wrote the change approves its deploy, and V19 couldn't list every commit in it from GitHub. Try again in a moment." };
  const [me] = await approverIdentities([input.userId]);
  const roles = rolesOf(me, writers.writers);
  if (!roles.length) return null;
  return { error: "approver_wrote_change", message: "You worked on this change (you wrote, committed or opened part of it), and this environment requires an approver who didn't. Ask a colleague who didn't work on it to approve." };
}

/** Whether any enabled deploy rule for this GitHub repository and environment requires an independent approver. */
export async function independentApproverRequired(organizationId: string, environmentId: string, owner: string, repo: string): Promise<boolean> {
  const repository = await prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: owner, remoteName: repo }, select: { id: true } });
  if (!repository) return false;
  const rule = await prisma.branchEnvironmentPolicy.findFirst({ where: { organizationId, repositoryId: repository.id, environmentId, enabled: true, requireIndependentApprover: true }, select: { id: true } });
  return !!rule;
}
