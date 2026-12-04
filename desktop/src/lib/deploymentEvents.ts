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
