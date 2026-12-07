/** Fired on window after the service accepts a new deployment, so Deployments can show its Runs tab. */
export const DEPLOYMENT_STARTED_EVENT = "v19:deployment-started";

export function announceDeploymentStarted() {
  try { window.dispatchEvent(new Event(DEPLOYMENT_STARTED_EVENT)); } catch { /* best-effort */ }
}

/** Fired on window to open one part of the Deploy tab, e.g. the approvals waiting on you. */
export const DEPLOY_SECTION_EVENT = "v19:deploy-section";
export type DeploySection = "deploy" | "approvals" | "rings" | "secrets";

export function openDeploySection(section: DeploySection) {
  try { window.dispatchEvent(new CustomEvent<DeploySection>(DEPLOY_SECTION_EVENT, { detail: section })); } catch { /* best-effort */ }
}

/**
 * Fired on window when a scheduled change request's window is open and someone chooses Deploy in
 * window: Deploy opens with the request's environment selected and the request linked. Nothing is
 * dispatched; the person still checks readiness and dispatches.
 */
export const DEPLOY_CHANGE_EVENT = "v19:deploy-change";
export interface DeployChangeTarget { requestId: string; requestTitle: string; environment: string | null }

export function openDeployForChange(target: DeployChangeTarget) {
  try { window.dispatchEvent(new CustomEvent<DeployChangeTarget>(DEPLOY_CHANGE_EVENT, { detail: target })); } catch { /* best-effort */ }
}

/** Matches a change request's target environment (as typed on the request) to a listed environment. */
export function matchEnvironment<T extends { id: string; slug: string; name: string }>(environments: readonly T[], wanted: string | null): T | undefined {
  const key = wanted?.trim().toLowerCase();
  if (!key) return undefined;
  return environments.find((e) => e.id === wanted) ?? environments.find((e) => e.slug.toLowerCase() === key || e.name.toLowerCase() === key);
}

/**
 * Fired on window from the deploy calendar ("Deploy now" on your open slot): Deploy opens with that
 * environment selected. Nothing is dispatched; the person still checks readiness and dispatches.
 */
export const DEPLOY_ENVIRONMENT_EVENT = "v19:deploy-environment";

export function openDeployForEnvironment(environmentId: string) {
  try { window.dispatchEvent(new CustomEvent<string>(DEPLOY_ENVIRONMENT_EVENT, { detail: environmentId })); } catch { /* best-effort */ }
}
