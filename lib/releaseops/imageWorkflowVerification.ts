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
