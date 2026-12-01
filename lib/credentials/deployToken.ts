/**
 * Deploy credentials (pure). V19 is an OpenID Connect issuer. A customer's cloud trusts it, so the
 * deploy role can only be assumed with a short-lived token V19 issued, and V19 issues one only while
 * the environment's gates allow a deployment: no freeze, change window open, tenant not archived,
 * error budget not spent (production). Freezes then bind scripts, people and AI agents at the cloud
 * itself, not only V19's own deploy button.
 *
 * An environment tagged `credentials:governed` goes further: a token is issued only for a V19
 * deployment of that environment that is running right now, and its subject ends in `:governed`.
 * A trust policy that requires that subject means nothing can deploy to production except through V19.
 */

export const DEFAULT_AUDIENCE = "sts.amazonaws.com";
export const TOKEN_TTL_SECONDS = 600;
/** How long after dispatch a deployment may fetch credentials before its run is known. */
export const UNMATCHED_RUN_GRACE_MS = 10 * 60_000;
/** A deployment older than this can't fetch new credentials. */
export const MAX_DEPLOYMENT_AGE_MS = 3 * 3_600_000;

export function issuerUrl(): string {
  return (process.env.V19_OIDC_ISSUER?.trim() || "https://visionxixlabs.com/oidc").replace(/\/$/, "");
}

export function credentialsGoverned(tags: readonly string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.includes("credentials:governed");
}

export function subjectFor(organizationId: string, environmentSlug: string, governed: boolean): string {
  return `org:${organizationId}:env:${environmentSlug}${governed ? ":governed" : ""}`;
}

export interface RunningDeployment { id: string; status: string; workflowRunId: string | null; createdAt: Date; repositoryFullName: string }

/** Which running deployment (if any) this request may fetch credentials for, in a governed environment. */
export function matchRunningDeployment(input: { deployments: readonly RunningDeployment[]; deploymentId?: string; workflowRunId?: string; now: Date }): { ok: true; deployment: RunningDeployment } | { ok: false; error: "no_running_deployment" | "deployment_not_running" | "workflow_run_mismatch" } {
  const live = input.deployments.filter((d) => ["reserved", "queued", "in_progress"].includes(d.status) && input.now.getTime() - d.createdAt.getTime() <= MAX_DEPLOYMENT_AGE_MS);
  const candidate = input.deploymentId ? live.find((d) => d.id === input.deploymentId) : input.workflowRunId ? live.find((d) => d.workflowRunId === input.workflowRunId) : undefined;
  if (!candidate) return { ok: false, error: input.deploymentId || input.workflowRunId ? "deployment_not_running" : "no_running_deployment" };
  if (candidate.workflowRunId) {
    if (input.workflowRunId && candidate.workflowRunId !== input.workflowRunId) return { ok: false, error: "workflow_run_mismatch" };
  } else if (input.now.getTime() - candidate.createdAt.getTime() > UNMATCHED_RUN_GRACE_MS) {
    // V19 never learned which run this was; after the grace period only a matching run id is accepted.
    return { ok: false, error: "workflow_run_mismatch" };
  }
  return { ok: true, deployment: candidate };
}

export interface DeployTokenClaims {
  iss: string; sub: string; aud: string; iat: number; nbf: number; exp: number; jti: string;
  environment: string; tier: string; repository?: string; deployment_id?: string; actor: string; v19_org: string;
}

export function buildClaims(input: { organizationId: string; environmentSlug: string; tier: string; governed: boolean; audience: string; actorUserId: string; repository?: string; deploymentId?: string; now: Date; jti: string }): DeployTokenClaims {
  const iat = Math.floor(input.now.getTime() / 1000);
  return {
    iss: issuerUrl(), sub: subjectFor(input.organizationId, input.environmentSlug, input.governed), aud: input.audience,
    iat, nbf: iat - 5, exp: iat + TOKEN_TTL_SECONDS, jti: input.jti,
    environment: input.environmentSlug, tier: input.tier, actor: input.actorUserId, v19_org: input.organizationId,
    ...(input.repository ? { repository: input.repository } : {}), ...(input.deploymentId ? { deployment_id: input.deploymentId } : {}),
  };
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");
export function signingInput(header: Record<string, unknown>, claims: object): string {
  return `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
}
