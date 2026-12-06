import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { assertNoGovernanceEnrollmentForMutation, type GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { commitFile, createBranch, createPullRequest, getFile, getRepositoryDefaultBranch, resolveGitReference } from "@/lib/connectors/github/githubWriteClient";
import { CI_PIPELINE_PATH, parsePipeline, type CiPipeline, type CiPipelineError } from "./ciKernel";
import { draftPipeline, pipelineBranch, pipelineChanges, pipelinePullRequest, type PipelineDraftInput } from "./ciPipelineDraft";

/**
 * Test steps editor, server side: read a repository's `.v19/ci.json` from its default branch, and save a
 * change as a pull request from a new `v19/` branch. Nothing is ever written to the default branch, so the
 * change is tested by the runner with its own new steps and goes through review and the merge check.
 */

export interface RepoPipeline {
  repository: string;
  defaultBranch: string;
  /** Commit the file was read at; the pull request is opened against exactly this base. */
  baseSha: string;
  /** Blob sha of the file, or null when the repository has no `.v19/ci.json` yet. */
  fileSha: string | null;
  text: string | null;
  pipeline: CiPipeline | null;
  /** Set when the file exists but the runner would refuse it. */
  invalid: CiPipelineError | null;
}

export type PipelineReadError = "repository_not_registered" | "github_not_connected" | "github_unavailable";
export type PipelineProposeError = PipelineReadError | CiPipelineError | "pipeline_unchanged" | "pipeline_changed_since_read" | "governance_enrolled" | "action_outcome_unknown" | "pull_request_failed";

async function registered(organizationId: string, owner: string, name: string): Promise<boolean> {
  const repo = await prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: owner, remoteName: name }, select: { id: true } });
  return repo !== null;
}

async function token(organizationId: string, owner: string, name: string): Promise<string | null> {
  const t = await resolveTenantScopedToken(organizationId, { owner, repo: name }).catch(() => null);
  return t?.ok ? t.token : null;
}

/** GitHub repositories registered in the workspace, for the editor's repository list. */
export async function listPipelineRepositories(organizationId: string): Promise<string[]> {
  const rows = await prisma.repository.findMany({ where: { organizationId, provider: "github" }, orderBy: [{ remoteOwner: "asc" }, { remoteName: "asc" }], take: 200, select: { remoteOwner: true, remoteName: true } });
  return rows.map((r) => `${r.remoteOwner}/${r.remoteName}`);
}

export async function readRepoPipeline(organizationId: string, owner: string, name: string): Promise<{ ok: true; data: RepoPipeline } | { ok: false; error: PipelineReadError }> {
  if (!(await registered(organizationId, owner, name))) return { ok: false, error: "repository_not_registered" };
  const installationToken = await token(organizationId, owner, name);
  if (!installationToken) return { ok: false, error: "github_not_connected" };
  const branch = await getRepositoryDefaultBranch({ owner, repo: name, installationToken });
  if (!branch.ok) return { ok: false, error: "github_unavailable" };
  const head = await resolveGitReference({ owner, repo: name, ref: branch.data, kind: "branch", installationToken, signal: AbortSignal.timeout(15_000) });
  if (!head.ok) return { ok: false, error: "github_unavailable" };
  // Read at the exact commit, so the file and the base of a later pull request are the same snapshot.
  const file = await getFile({ owner, repo: name, branch: head.data.commitSha, path: CI_PIPELINE_PATH, installationToken });
  const base = { repository: `${owner}/${name}`, defaultBranch: branch.data, baseSha: head.data.commitSha };
  if (!file.ok) {
    if (file.error.startsWith("github_404")) return { ok: true, data: { ...base, fileSha: null, text: null, pipeline: null, invalid: null } };
    return { ok: false, error: "github_unavailable" };
  }
  const parsed = parsePipeline(file.data.content);
  return { ok: true, data: { ...base, fileSha: file.data.sha, text: file.data.content, pipeline: parsed.ok ? parsed.pipeline : null, invalid: parsed.ok ? null : parsed.error } };
}

/**
 * Open a pull request that changes `.v19/ci.json`. `expectedFileSha` is what the editor showed (null for a new
 * file); if the file moved on the default branch since, nothing is written and the editor reloads.
 */
export async function proposePipelineChange(input: {
  organizationId: string; userId: string; actorLabel: string; owner: string; name: string;
  draft: PipelineDraftInput; expectedFileSha: string | null; viaAgent: boolean; now?: Date;
}): Promise<{ ok: true; number: number; url: string; branch: string; changes: string[] } | { ok: false; error: PipelineProposeError }> {
  const built = draftPipeline(input.draft);
  if (!built.ok) return built;
  const current = await readRepoPipeline(input.organizationId, input.owner, input.name);
  if (!current.ok) return current;
  if (current.data.fileSha !== input.expectedFileSha) return { ok: false, error: "pipeline_changed_since_read" };
  if (current.data.text === built.text) return { ok: false, error: "pipeline_unchanged" };
  const changes = pipelineChanges(current.data.pipeline, built.pipeline);
  if (!changes.length) return { ok: false, error: "pipeline_unchanged" };

  const installationToken = await token(input.organizationId, input.owner, input.name);
  if (!installationToken) return { ok: false, error: "github_not_connected" };
  const beforeWrite = () => assertNoGovernanceEnrollmentForMutation(prisma as unknown as GovernanceEnrollmentMetadataRepo, input.organizationId, AbortSignal.timeout(15_000));
  try { await beforeWrite(); } catch { return { ok: false, error: "governance_enrolled" }; }

  const branch = pipelineBranch(input.now ?? new Date());
  const repository = `${input.owner}/${input.name}`;
  const created = await createBranch({ owner: input.owner, repo: input.name, baseBranch: current.data.defaultBranch, newBranchName: branch, expectedBaseSha: current.data.baseSha, installationToken, beforeWrite });
  if (!created.ok) return { ok: false, error: created.error === "branch_source_changed" ? "pipeline_changed_since_read" : created.error === "action_outcome_unknown" ? "action_outcome_unknown" : "pull_request_failed" };
  const committed = await commitFile({ owner: input.owner, repo: input.name, branch, path: CI_PIPELINE_PATH, content: built.text, message: changes.length === 1 ? `Test steps: ${changes[0]!.slice(0, 60)}` : "Update V19 Runner test steps", expectedSha: input.expectedFileSha, installationToken, beforeWrite });
  if (!committed.ok) return { ok: false, error: committed.error === "github_file_changed_since_proposal" ? "pipeline_changed_since_read" : committed.error === "action_outcome_unknown" ? "action_outcome_unknown" : "pull_request_failed" };
  const pr = pipelinePullRequest(repository, changes, input.actorLabel);
  const opened = await createPullRequest({ owner: input.owner, repo: input.name, head: branch, base: current.data.defaultBranch, title: pr.title, body: pr.body, installationToken, beforeWrite });
  if (!opened.ok) return { ok: false, error: opened.error === "action_outcome_unknown" ? "action_outcome_unknown" : "pull_request_failed" };

  const repo = await prisma.repository.findFirst({ where: { organizationId: input.organizationId, provider: "github", remoteOwner: input.owner, remoteName: input.name }, select: { id: true } }).catch(() => null);
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId, kind: "ci.pipeline_change_proposed", subjectKind: "repository", subjectId: repo?.id ?? repository,
    summary: `Proposed a test steps change for ${repository} as pull request #${opened.data.number}${input.viaAgent ? " (steps suggested by the Agent)" : ""}`,
    actorUserId: input.userId,
    detailJson: { repository, number: opened.data.number, branch, baseSha: current.data.baseSha, steps: built.pipeline.steps.map((s) => s.name), changes, viaAgent: input.viaAgent },
  }).catch(() => undefined);
  return { ok: true, number: opened.data.number, url: opened.data.htmlUrl, branch, changes };
}
