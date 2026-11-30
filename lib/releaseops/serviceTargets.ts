/**
 * Service deployment targets (pure validation + IO helpers).
 *
 * Design: an environment keeps its one DeploymentTarget as the default *restart* target used by
 * every existing path (release reviews, agent restarts, observation). A ServiceDeploymentTarget is
 * additive and per repository: when one exists for (environment, repository), a direct deploy of
 * that repository deploys an exact image digest there instead of restarting the default service.
 * Nothing that joins DeploymentTarget by environment changes meaning.
 */
import { DIGEST_PATTERN } from "./artifactDigest";

export const ROLE_ARN_RE = /^arn:aws:iam::\d{12}:role\/[\w+=,.@-]{1,64}$/;
export const REGION_RE = /^[a-z]{2}-[a-z]+-\d$/;
export const SAFE_NAME_RE = /^[A-Za-z0-9._-]{1,255}$/;
export const REPOSITORY_RE = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
/** registry/path, lowercase, no tag or digest (ECR, GHCR, Docker Hub and others). */
export const IMAGE_REPOSITORY_RE = /^[a-z0-9]+([._-][a-z0-9]+)*(\.[a-z0-9-]+)*(:[0-9]{1,5})?(\/[a-z0-9]+([._-][a-z0-9]+)*)+$/;

export interface ServiceTargetInput { repositoryFullName: string; roleArn: string; region: string; ecsCluster: string; ecsService: string; containerName: string; imageRepository: string }
export type ServiceTargetError = "repository_invalid" | "role_arn_invalid" | "region_invalid" | "cluster_invalid" | "service_invalid" | "container_invalid" | "image_repository_invalid";

/** Repository names are stored lowercase: GitHub treats them case-insensitively. */
export function validateServiceTarget(raw: Record<string, unknown>): { ok: true; value: ServiceTargetInput } | { ok: false; error: ServiceTargetError } {
  const s = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string).trim() : "");
  const v = { repositoryFullName: s("repositoryFullName").toLowerCase(), roleArn: s("roleArn"), region: s("region"), ecsCluster: s("ecsCluster"), ecsService: s("ecsService"), containerName: s("containerName"), imageRepository: s("imageRepository").toLowerCase() };
  if (!REPOSITORY_RE.test(v.repositoryFullName)) return { ok: false, error: "repository_invalid" };
  if (!ROLE_ARN_RE.test(v.roleArn)) return { ok: false, error: "role_arn_invalid" };
  if (!REGION_RE.test(v.region)) return { ok: false, error: "region_invalid" };
  if (!SAFE_NAME_RE.test(v.ecsCluster)) return { ok: false, error: "cluster_invalid" };
  if (!SAFE_NAME_RE.test(v.ecsService)) return { ok: false, error: "service_invalid" };
  if (!SAFE_NAME_RE.test(v.containerName)) return { ok: false, error: "container_invalid" };
  if (!IMAGE_REPOSITORY_RE.test(v.imageRepository) || v.imageRepository.length > 255 || v.imageRepository.includes("@")) return { ok: false, error: "image_repository_invalid" };
  return { ok: true, value: v };
}

/** The exact image reference V19 dispatches: repository pinned by digest. Null if either part is invalid. */
export function pinnedImage(imageRepository: string, digest: string): string | null {
  if (!IMAGE_REPOSITORY_RE.test(imageRepository) || !DIGEST_PATTERN.test(digest)) return null;
  return `${imageRepository}@${digest}`;
}

/** A workflow file name under .github/workflows/ (no path, .yml or .yaml). */
export const WORKFLOW_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/;

export function validateWorkflowTarget(raw: Record<string, unknown>): { ok: true; value: { repositoryFullName: string; workflowFile: string } } | { ok: false; error: "repository_invalid" | "workflow_file_invalid" } {
  const repositoryFullName = typeof raw.repositoryFullName === "string" ? raw.repositoryFullName.trim().toLowerCase() : "";
  // Accept a pasted path (".github/workflows/deploy.yml" or "/.github/workflows/deploy.yml"): only the file name is stored.
  const workflowFile = typeof raw.workflowFile === "string" ? raw.workflowFile.trim().replace(/^\/?\.github\/workflows\//, "") : "";
  if (!REPOSITORY_RE.test(repositoryFullName)) return { ok: false, error: "repository_invalid" };
  if (!WORKFLOW_FILE_RE.test(workflowFile)) return { ok: false, error: "workflow_file_invalid" };
  return { ok: true, value: { repositoryFullName, workflowFile } };
}
