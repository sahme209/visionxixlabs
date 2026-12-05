/**
 * Pure kernel for V19 gating GitLab deployments.
 *
 * A GitLab protected environment requires an approval from the V19 bot user.
 * GitLab sends a Deployment webhook with status "blocked" while the job waits;
 * V19 decides it with its own rules, then approves or rejects the deployment
 * through GitLab's deployment approval API as that bot user. No I/O here.
 */

export interface GitlabBlockedDeployment {
  /** https origin of the GitLab instance, from the project's web_url */
  origin: string;
  projectId: number;
  projectPath: string;
  deploymentId: number;
  environment: string;
  status: string;
  sha: string | null;
  triggeredBy: string | null;
  commitTitle: string | null;
}

const POSITIVE_ID = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null);
const short = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** https origin only (no path, port 443 or ≥1024), lower-cased. */
export function gitlabOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 300) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  if (u.port && Number(u.port) < 1024) return null;
  return u.origin.toLowerCase();
}

/** Reads a GitLab Deployment webhook. Any status is parsed; callers act on "blocked" and terminal ones. */
export function parseGitlabDeploymentEvent(raw: unknown): { ok: true; value: GitlabBlockedDeployment } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_body" };
  const b = raw as Record<string, unknown>;
  if (b.object_kind !== "deployment") return { ok: false, error: "not_a_deployment_event" };
  const project = (b.project && typeof b.project === "object" ? b.project : {}) as Record<string, unknown>;
  const origin = gitlabOrigin(project.web_url);
  const projectId = POSITIVE_ID(project.id);
  const deploymentId = POSITIVE_ID(b.deployment_id);
  const environment = short(b.environment, 255);
  const status = short(b.status, 40)?.toLowerCase() ?? null;
  if (!origin || !projectId || !deploymentId || !environment || !status) return { ok: false, error: "missing_deployment_fields" };
  const commit = typeof b.commit_url === "string" ? b.commit_url.match(/\/commit\/([0-9a-f]{7,64})$/i) : null;
  const user = (b.user && typeof b.user === "object" ? b.user : {}) as Record<string, unknown>;
  return { ok: true, value: {
    origin, projectId, deploymentId, environment, status,
    projectPath: short(project.path_with_namespace, 255) ?? String(projectId),
    sha: commit ? commit[1].toLowerCase() : null,
    triggeredBy: short(user.username, 80),
    commitTitle: short(b.commit_title, 200),
  } };
}

export const gitlabExternalKey = (d: Pick<GitlabBlockedDeployment, "origin" | "projectId" | "deploymentId">) => `${d.origin}:${d.projectId}:${d.deploymentId}`;

/** GitLab statuses after which a held deployment no longer waits on anyone. */
export const GITLAB_TERMINAL = new Set(["success", "failed", "canceled", "skipped"]);

export interface GitlabCallback { origin: string; projectId: number; deploymentId: number; connectionId: string }

/** The approval (or rejection) V19 gives as the environment's approver user. */
export function gitlabApprovalRequest(cb: GitlabCallback, token: string, result: "succeeded" | "failed", comment: string) {
  return {
    url: `${cb.origin}/api/v4/projects/${cb.projectId}/deployments/${cb.deploymentId}/approval`,
    init: {
      method: "POST" as const,
      headers: { "Content-Type": "application/json", "PRIVATE-TOKEN": token },
      body: JSON.stringify({ status: result === "succeeded" ? "approved" : "rejected", comment: comment.slice(0, 1000) }),
    },
  };
}

/** How long V19 keeps trying to report to GitLab: the request's 24 hours plus slack for freezes ending. */
export const GITLAB_GATE_LIFETIME_MS = 72 * 60 * 60 * 1000;
