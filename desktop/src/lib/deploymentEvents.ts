/** Fired on window after the service accepts a new deployment, so Deployments can show its Runs tab. */
export const DEPLOYMENT_STARTED_EVENT = "v19:deployment-started";

export function announceDeploymentStarted() {
  try { window.dispatchEvent(new Event(DEPLOYMENT_STARTED_EVENT)); } catch { /* best-effort */ }
}
