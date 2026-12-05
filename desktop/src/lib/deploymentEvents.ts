/** Fired on window after the service accepts a new deployment, so Deployments can show its Runs tab. */
export const DEPLOYMENT_STARTED_EVENT = "v19:deployment-started";

export function announceDeploymentStarted() {
  try { window.dispatchEvent(new Event(DEPLOYMENT_STARTED_EVENT)); } catch { /* best-effort */ }
}

/** Fired on window to open one part of the Deploy tab, e.g. the approvals waiting on you. */
export const DEPLOY_SECTION_EVENT = "v19:deploy-section";
export type DeploySection = "deploy" | "approvals" | "rings";

export function openDeploySection(section: DeploySection) {
  try { window.dispatchEvent(new CustomEvent<DeploySection>(DEPLOY_SECTION_EVENT, { detail: section })); } catch { /* best-effort */ }
}

/**
 * Fired on window to open Deploy with one environment chosen, e.g. from Scheduled → Deploy in window.
 * The target is kept until Deploy has loaded its environments, so it still applies on first open.
 * `target` matches an environment id, slug or name (case-insensitive).
 */
export const DEPLOY_ENVIRONMENT_EVENT = "v19:deploy-environment";
let pendingDeployEnvironment: string | null = null;

export function openDeployForEnvironment(target: string | null | undefined) {
  pendingDeployEnvironment = target?.trim() || null;
  openDeploySection("deploy");
  try { window.dispatchEvent(new CustomEvent<string | null>(DEPLOY_ENVIRONMENT_EVENT, { detail: pendingDeployEnvironment })); } catch { /* best-effort */ }
}

/** Returns and clears the environment Deploy was asked to open with. */
export function takePendingDeployEnvironment(): string | null {
  const target = pendingDeployEnvironment; pendingDeployEnvironment = null; return target;
}

export function matchEnvironment<T extends { id: string; slug?: string; name: string }>(environments: readonly T[], target: string | null): T | undefined {
  if (!target) return undefined;
  const wanted = target.trim().toLowerCase();
  return environments.find(e => e.id === target) ?? environments.find(e => e.slug?.toLowerCase() === wanted) ?? environments.find(e => e.name.toLowerCase() === wanted);
}

/** Fired on window to show change requests with one status filter, e.g. "submitted" from the summary. */
export const RELEASE_FILTER_EVENT = "v19:release-filter";
export type ReleaseStatusFilter = "all" | "draft" | "submitted" | "closed";
let pendingReleaseFilter: ReleaseStatusFilter | null = null;

export function requestReleaseFilter(status: ReleaseStatusFilter) {
  pendingReleaseFilter = status;
  try { window.dispatchEvent(new CustomEvent<ReleaseStatusFilter>(RELEASE_FILTER_EVENT, { detail: status })); } catch { /* best-effort */ }
}

/** Returns and clears the filter the change-request list was asked to open with. */
export function takePendingReleaseFilter(): ReleaseStatusFilter | null {
  const status = pendingReleaseFilter; pendingReleaseFilter = null; return status;
}
