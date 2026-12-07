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
export interface DeployChangeTarget {
  requestId: string; requestTitle: string; environment: string | null;
  /** A V19 change ticket (V19-<n>) to deploy under: Deploy fills it in. requestId is "" then. */
  changeTicket?: string;
}

// Deploy may not be on screen yet when this fires (Tickets → Change requests); it picks the target
// up when it mounts.
let pending: DeployChangeTarget | null = null;

export function openDeployForChange(target: DeployChangeTarget) {
  pending = target;
  try { window.dispatchEvent(new CustomEvent<DeployChangeTarget>(DEPLOY_CHANGE_EVENT, { detail: target })); } catch { /* best-effort */ }
}

/** The target from the last openDeployForChange, once: Deploy calls it on mount and on the event. */
export function takePendingDeployChange(): DeployChangeTarget | null {
  const t = pending;
  pending = null;
  return t;
}

/** Matches a change request's target environment (as typed on the request) to a listed environment. */
export function matchEnvironment<T extends { id: string; slug: string; name: string }>(environments: readonly T[], wanted: string | null): T | undefined {
  const key = wanted?.trim().toLowerCase();
  if (!key) return undefined;
  return environments.find((e) => e.id === wanted) ?? environments.find((e) => e.slug.toLowerCase() === key || e.name.toLowerCase() === key);
}
