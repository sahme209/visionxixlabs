/**
 * GET /api/integrations/github/install-callback — Phase 502.
 *
 * Called by GitHub after the user completes (or cancels) the App
 * install flow. Query params from GitHub:
 *   installation_id  — the new installation
 *   setup_action     — "install" | "update" | "request"
 *   state            — a short-lived, one-time workspace binding
 *
 * This handler consumes the browser state, captures the installation_id, then redirects back into
 * the lightweight web companion. The actual GitHub API account-info fetch (to enrich
 * accountLogin / accountType) lands in a follow-on phase that wires
 * the App's private key for installation-token minting; for now we
 * default to a synthesized login so the rest of the flow can ship.
 */

import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import {
  buildInstallationCaptureResponse,
  type GitHubInstallationRepo,
} from "@/lib/releaseops/githubInstallationResponder";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  consumeTenantIntegrationAuthorization,
  type TenantConnectionRepo,
} from "@/lib/integrations/tenantConnectionRepo";
import { matchesTrustedIntegrationCallbackUrl, trustedAxiomUrl } from "@/lib/integrations/trustedCallbackUrl";
import { readGithubAppInstallation } from "@/lib/connectors/github/githubAppAuth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function returnToCompanion(status: string) {
  const destination = trustedAxiomUrl(`/auth/success?integration=github&status=${encodeURIComponent(status)}`);
  return destination
    ? NextResponse.redirect(destination)
    : NextResponse.json({ ok: false, error: "trusted_return_url_unavailable" }, { status: 503 });
}

export async function GET(req: NextRequest): Promise<Response> {
  const url = new URL(req.url);
  const installationId = url.searchParams.get("installation_id");
  const setupAction = url.searchParams.get("setup_action") ?? "install";
  const state = url.searchParams.get("state") ?? "";
  const authorization = await consumeTenantIntegrationAuthorization(
    prisma as unknown as TenantConnectionRepo,
    { state, provider: "github" },
  );

  if (!authorization.ok) {
    return returnToCompanion("invalid_state");
  }
  if (!matchesTrustedIntegrationCallbackUrl("/api/integrations/github/install-callback", authorization.attempt.redirectUri)) {
    return returnToCompanion("invalid_state");
  }

  // GitHub sends users here after a "request to install" flow even
  // when they don't have admin access to the org. We acknowledge but
  // do not persist.
  if (setupAction === "request") {
    return returnToCompanion("approval_requested");
  }

  // The install endpoint has a closed callback vocabulary. A consumed state
  // must not be enough for an unexpected provider action to create or revive
  // an installation record.
  if (setupAction !== "install" && setupAction !== "update") {
    return returnToCompanion("error");
  }

  if (!installationId) {
    return returnToCompanion("missing_installation");
  }

  const organizationId = authorization.attempt.organizationId;

  // installation_id is a query parameter anyone can edit. Confirm it is a real
  // installation of this App (and read its true account), and never let one
  // workspace attach an installation another workspace already holds: that
  // would hand it the other customer's repositories and workflow dispatch.
  let installation: Awaited<ReturnType<typeof readGithubAppInstallation>>;
  try {
    installation = await readGithubAppInstallation(installationId, AbortSignal.timeout(10_000));
  } catch {
    return returnToCompanion("installation_unverified");
  }
  if (installation.installationId !== installationId) return returnToCompanion("installation_unverified");
  const heldElsewhere = await prisma.gitHubInstallation.findFirst({
    where: { githubInstallationId: installationId, status: { in: ["active", "suspended"] }, organizationId: { not: organizationId } },
    select: { id: true },
  });
  if (heldElsewhere) {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId,
      kind: "github_installation.capture_refused",
      subjectKind: "repository",
      subjectId: `github-installation-${installationId}`,
      summary: `GitHub installation #${installationId} is already connected to another workspace; not recorded`,
      actorUserId: authorization.attempt.initiatedByUserId,
    }).catch(() => {});
    return returnToCompanion("installation_in_use");
  }

  const r = await buildInstallationCaptureResponse(
    prisma as unknown as GitHubInstallationRepo,
    {
      organizationId,
      githubInstallationId: installationId,
      accountLogin: installation.accountLogin,
      accountType: installation.accountType,
      repositorySelection: installation.repositorySelection,
      installedByUserId: authorization.attempt.initiatedByUserId,
      sourceFlow: setupAction,
      // State is a short-lived bearer secret. Never store it in callback metadata.
      rawCallbackJson: { installation_id: installationId, setup_action: setupAction },
    },
  );

  if (r.body.ok) {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId,
      kind: "github_installation.capture",
      subjectKind: "repository",
      subjectId: r.body.data.installation.id,
      summary: r.body.data.created
        ? `GitHub App installed (installation #${installationId})`
        : `GitHub App reactivated (installation #${installationId})`,
      actorUserId: authorization.attempt.initiatedByUserId,
    });
  }

  // Capturing an installation is not equivalent to proving a scoped API
  // read works. The companion only calls it validated after Agent completes
  // that harmless server-side check.
  const status = r.body.ok ? "installation_recorded" : "error";
  return returnToCompanion(status);
}
