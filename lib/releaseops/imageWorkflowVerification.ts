import { parseWorkflowDispatchInputs } from "@/lib/connectors/github/workflowDispatchInputs";
import { workflowDispatchFit, type WorkflowFitProblem } from "./workflowDispatchFit";
/**
 * Image deploys only run V19's published workflow. Before dispatch, V19 reads the workflow file at
 * the exact commit it will deploy and requires it to match the template byte for byte, so a repo
 * edit can't make the workflow ignore the pinned image (the same rule the internal agent path uses).
 */
import { getFile } from "@/lib/connectors/github/githubWriteClient";
import { AWS_ECS_IMAGE_DEPLOY_WORKFLOW_FILENAME, AWS_ECS_IMAGE_DEPLOY_WORKFLOW_TEMPLATE } from "./awsEcsImageDeployWorkflowTemplate";

export type ImageWorkflowCheck = { ok: true } | { ok: false; error: "image_workflow_missing" | "image_workflow_modified" | "image_workflow_unavailable" };

export async function verifyImageWorkflowAtCommit(input: { owner: string; repo: string; commitSha: string; installationToken: string }): Promise<ImageWorkflowCheck> {
  if (!/^[a-f0-9]{40}$/.test(input.commitSha)) return { ok: false, error: "image_workflow_unavailable" };
  const file = await getFile({ owner: input.owner, repo: input.repo, branch: input.commitSha, path: `.github/workflows/${AWS_ECS_IMAGE_DEPLOY_WORKFLOW_FILENAME}`, installationToken: input.installationToken }).catch(() => null);
  if (!file) return { ok: false, error: "image_workflow_unavailable" };
  if (!file.ok) return { ok: false, error: file.error.startsWith("github_404:") ? "image_workflow_missing" : "image_workflow_unavailable" };
  return file.data.content === AWS_ECS_IMAGE_DEPLOY_WORKFLOW_TEMPLATE ? { ok: true } : { ok: false, error: "image_workflow_modified" };
}

/** Whether a customer's own workflow file exists at the commit about to be deployed. */
export async function workflowFileAtCommit(input: { owner: string; repo: string; commitSha: string; workflowFile: string; installationToken: string }): Promise<"present" | "missing" | "unavailable"> {
  if (!/^[a-f0-9]{40}$/.test(input.commitSha) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/.test(input.workflowFile)) return "unavailable";
  const file = await getFile({ owner: input.owner, repo: input.repo, branch: input.commitSha, path: `.github/workflows/${input.workflowFile}`, installationToken: input.installationToken }).catch(() => null);
  if (!file) return "unavailable";
  if (file.ok) return "present";
  return file.error.startsWith("github_404:") ? "missing" : "unavailable";
}

/** Inputs a runbook workflow must declare so V19 can start it. */
export const RUNBOOK_WORKFLOW_INPUTS = ["runbook", "environment", "v19_runbook_run", "reason"] as const;

/**
 * Which runbook inputs this workflow (at a ref) doesn't declare under workflow_dispatch.
 * "unknown" when the file can't be read or parsed: callers decide whether that blocks.
 */
export async function missingRunbookInputs(input: { owner: string; repo: string; ref: string; workflowFile: string; installationToken: string }): Promise<string[] | "unknown"> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/.test(input.workflowFile)) return "unknown";
  const file = await getFile({ owner: input.owner, repo: input.repo, branch: input.ref, path: `.github/workflows/${input.workflowFile}`, installationToken: input.installationToken, read: { signal: AbortSignal.timeout(10_000), maxBytes: 200_000 } }).catch(() => null);
  if (!file?.ok) return "unknown";
  try {
    const declared = new Set(parseWorkflowDispatchInputs(file.data.content).map((i) => i.name));
    return RUNBOOK_WORKFLOW_INPUTS.filter((name) => !declared.has(name));
  } catch { return "unknown"; }
}

/**
 * Whether GitHub would accept the inputs V19 sends to this workflow, read from the file at the commit
 * about to be deployed. "unknown" when the file can't be read or parsed (not a refusal: GitHub's own
 * answer at dispatch is explained instead).
 */
export async function deployWorkflowFit(input: { owner: string; repo: string; commitSha: string; workflowFile: string; installationToken: string; sent: Record<string, string | null> }): Promise<WorkflowFitProblem[] | "unknown"> {
  if (!/^[a-f0-9]{40}$/.test(input.commitSha) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/.test(input.workflowFile)) return "unknown";
  const file = await getFile({ owner: input.owner, repo: input.repo, branch: input.commitSha, path: `.github/workflows/${input.workflowFile}`, installationToken: input.installationToken, read: { signal: AbortSignal.timeout(10_000), maxBytes: 200_000 } }).catch(() => null);
  if (!file?.ok) return "unknown";
  return workflowDispatchFit(file.data.content, input.sent);
}
