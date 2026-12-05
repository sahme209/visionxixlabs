import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import { openCodeRepository } from "./forgejoCode";
import { cleanRef, type CodeBranch, type CodeRepository } from "./forgejoCodeClient";
import { createForgejoActionsClient, isWorkflowFile, RUNS_PER_PAGE, type ActionArtifact, type ActionJob, type ActionRun, type ActionWorkflow, type RunFilter } from "./forgejoActionsClient";
import { parseJobLog, type ParsedJobLog } from "./actionLog";

/**
 * The Actions tab of a V19 Code repository: runs, one run's jobs and logs,
 * and starting a workflow by hand (audited as forgejo.workflow_dispatched).
 */

type OpenError = "forgejo_not_connected" | "repository_not_registered";

/** Where the runner looks for workflows, in order; the first folder that exists wins. */
export const WORKFLOW_DIRS = [".forgejo/workflows", ".gitea/workflows", ".github/workflows"] as const;

/**
 * Workflow files on one branch. The server's workflow list only covers the
 * default branch, so a workflow added on a feature branch is found here.
 */
export async function workflowsOnRef(client: { listTree(ref: string, path: string): Promise<Array<{ name: string; path: string; kind: string }> | null> }, ref: string): Promise<ActionWorkflow[]> {
  for (const dir of WORKFLOW_DIRS) {
    const entries = await client.listTree(ref, dir).catch(() => null);
    if (!entries) continue;
    return entries
      .filter((entry) => entry.kind === "file" && isWorkflowFile(entry.name))
      .map((entry) => ({ id: entry.name, name: entry.name, path: entry.path, state: "active", htmlUrl: "" }));
  }
  return [];
}

/** The server's list plus files only on `ref`, without duplicates. */
export function mergeWorkflows(listed: ActionWorkflow[], onRef: ActionWorkflow[]): ActionWorkflow[] {
  const known = new Set(listed.map((row) => row.id));
  return [...listed, ...onRef.filter((row) => !known.has(row.id))].sort((a, b) => a.name.localeCompare(b.name));
}

export interface ActionsHomeData {
  repo: CodeRepository | null;
  workflows: ActionWorkflow[];
  branches: CodeBranch[];
  runs: ActionRun[];
  total: number;
  /** "tasks" when the server has no runs API (older Gitea): no logs in V19. */
  source: "runs" | "tasks";
}

export async function loadActionsHome(organizationId: string, owner: string, name: string, page: number, filter: RunFilter, fetchImpl?: typeof fetch): Promise<{ ok: true; data: ActionsHomeData } | { ok: false; error: OpenError | ForgejoApiError }> {
  const opened = await openCodeRepository(organizationId, owner, name, fetchImpl);
  if (!opened.ok) return opened;
  const actions = createForgejoActionsClient(opened.credential, { owner: opened.registered.owner, name: opened.registered.name }, fetchImpl ? { fetchImpl } : {});
  try {
    const [repo, workflows, branches, runs] = await Promise.all([
      opened.client.getRepository().catch(() => null),
      actions.listWorkflows().catch(() => [] as ActionWorkflow[]),
      opened.client.listBranches().catch(() => [] as CodeBranch[]),
      actions.listRuns(page, filter),
    ]);
    const branchOnly = filter.branch ? await workflowsOnRef(opened.client, filter.branch) : [];
    return { ok: true, data: { repo, workflows: mergeWorkflows(workflows, branchOnly), branches, ...runs } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export interface RunData {
  repo: CodeRepository | null;
  run: ActionRun;
  jobs: ActionJob[];
  job: ActionJob | null;
  artifacts: ActionArtifact[];
  log: ParsedJobLog | "too_large" | null;
}

export async function loadRun(organizationId: string, owner: string, name: string, runRef: { id: number } | { number: number }, jobId: number | null, fetchImpl?: typeof fetch): Promise<{ ok: true; data: RunData } | { ok: false; error: OpenError | "run_not_found" | ForgejoApiError }> {
  const opened = await openCodeRepository(organizationId, owner, name, fetchImpl);
  if (!opened.ok) return opened;
  const actions = createForgejoActionsClient(opened.credential, { owner: opened.registered.owner, name: opened.registered.name }, fetchImpl ? { fetchImpl } : {});
  try {
    let runId = "id" in runRef ? runRef.id : 0;
    if ("number" in runRef) {
      // Server links name runs by number; find its id on the most recent pages.
      for (let page = 1; page <= 4 && !runId; page += 1) {
        const listed = await actions.listRuns(page);
        if (listed.source !== "runs") break;
        runId = listed.runs.find((row) => row.number === runRef.number)?.id ?? 0;
        if (listed.runs.length < RUNS_PER_PAGE) break;
      }
      if (!runId) return { ok: false, error: "run_not_found" };
    }
    const [repo, run, jobs, artifacts] = await Promise.all([opened.client.getRepository().catch(() => null), actions.getRun(runId), actions.listRunJobs(runId), actions.listRunArtifacts(runId).catch(() => [] as ActionArtifact[])]);
    if (!run) return { ok: false, error: "run_not_found" };
    const list = jobs ?? [];
    // Default to the first failed job, else the first one, like GitHub.
    const job = list.find((row) => row.id === jobId) ?? list.find((row) => row.conclusion === "failure") ?? list[0] ?? null;
    const raw = job ? await actions.readJobLog(job.id) : null;
    return { ok: true, data: { repo, run, jobs: list, job, artifacts, log: raw === null ? null : raw === "too_large" ? "too_large" : parseJobLog(raw) } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** The raw log text, for download. */
export async function readJobLogText(organizationId: string, owner: string, name: string, jobId: number, fetchImpl?: typeof fetch): Promise<{ ok: true; text: string } | { ok: false; error: OpenError | "log_not_found" | "log_too_large" | ForgejoApiError }> {
  const opened = await openCodeRepository(organizationId, owner, name, fetchImpl);
  if (!opened.ok) return opened;
  try {
    const raw = await createForgejoActionsClient(opened.credential, { owner: opened.registered.owner, name: opened.registered.name }, fetchImpl ? { fetchImpl } : {}).readJobLog(jobId);
    if (raw === null) return { ok: false, error: "log_not_found" };
    if (raw === "too_large") return { ok: false, error: "log_too_large" };
    return { ok: true, text: raw };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export const WORKFLOW_DISPATCHED_KIND = "forgejo.workflow_dispatched";

/** Runs a workflow on a branch from V19. Only workflows the server lists, only on existing branches. */
export async function dispatchWorkflowFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  workflow: string;
  ref: string;
  inputs: Record<string, string>;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; error: OpenError | "workflow_not_found" | "branch_not_found" | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { registered } = opened;
  const actions = createForgejoActionsClient(opened.credential, { owner: registered.owner, name: registered.name }, input.fetchImpl ? { fetchImpl: input.fetchImpl } : {});
  try {
    const ref = cleanRef(input.ref);
    const [workflows, branches] = await Promise.all([actions.listWorkflows(), opened.client.listBranches()]);
    if (!ref || !branches.some((branch) => branch.name === ref)) return { ok: false, error: "branch_not_found" };
    // The server lists default-branch workflows only; a file on the chosen branch counts too.
    const workflow = workflows.find((row) => row.id === input.workflow) ?? (await workflowsOnRef(opened.client, ref)).find((row) => row.id === input.workflow);
    if (!workflow) return { ok: false, error: "workflow_not_found" };
    const inputs = Object.fromEntries(Object.entries(input.inputs).slice(0, 20).map(([key, value]) => [key.slice(0, 100), String(value).slice(0, 1000)]));
    await actions.dispatchWorkflow(workflow.id, ref, inputs);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: WORKFLOW_DISPATCHED_KIND,
      subjectKind: "repository",
      subjectId: registered.id,
      summary: `Ran workflow ${workflow.name} on ${registered.owner}/${registered.name}@${ref}`,
      actorUserId: input.userId,
      detailJson: { workflow: workflow.id, ref, inputs: Object.keys(inputs) },
    }).catch(() => undefined);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}
