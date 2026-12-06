/**
 * Authenticates V19's own AI worker. The worker runs as a GitHub Actions job in V19's public
 * repository and proves it with GitHub's short-lived OIDC token, so no shared secret exists to leak.
 * Only the worker workflow on main of sahme209/visionxixlabs is accepted.
 */
import "server-only";
import { createRemoteJWKSet, jwtVerify } from "jose";

const ISSUER = "https://token.actions.githubusercontent.com";
export const WORKER_AUDIENCE = "v19-ai-worker";
export const WORKER_REPO = process.env.V19_AI_WORKER_REPO ?? "sahme209/visionxixlabs";
const jwks = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));

/** Pure claim check, separated for tests. */
export function workerClaimsOk(c: Record<string, unknown>): boolean {
  return c.repository === WORKER_REPO
    && c.ref === "refs/heads/main"
    && typeof c.job_workflow_ref === "string"
    && c.job_workflow_ref.startsWith(`${WORKER_REPO}/.github/workflows/v19-ai-worker.yml@refs/heads/main`);
}

export async function verifyWorker(authorization: string | null): Promise<boolean> {
  const token = authorization?.match(/^Bearer (\S{20,8000})$/)?.[1];
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer: ISSUER, audience: WORKER_AUDIENCE, algorithms: ["RS256"] });
    return workerClaimsOk(payload as Record<string, unknown>);
  } catch {
    return false;
  }
}
