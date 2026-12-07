import "server-only";
/**
 * Tell GitHub how a hosted deployment is going, like Vercel does: a commit status per app and place, and for
 * previews one pull request comment with the preview link that is edited in place. Best-effort: a missing
 * permission or a GitHub outage never affects the deployment, and nothing here is retried.
 */
import { prisma } from "@/lib/db";
import { setCommitStatus, upsertMarkedPullRequestComment } from "@/lib/connectors/github/githubWriteClient";
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { assertNoGovernanceEnrollmentForMutation, type GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import { cleanFacts } from "@/lib/hosting/hostingKernel";
import { defaultHost } from "@/lib/hosting/hostingPlatform";
import { commentMarker, commitState, previewComment, statusContext, statusDescription } from "@/lib/hosting/hostingGitHub";

function origin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

/** Never waits more than eight seconds, so a slow GitHub can't hold up a server check-in or a webhook. */
export async function reportRolloutToGitHub(organizationId: string, rolloutId: string, now = new Date()): Promise<void> {
  await Promise.race([report(organizationId, rolloutId, now), new Promise<void>((r) => setTimeout(r, 8000))]);
}

async function report(organizationId: string, rolloutId: string, now: Date): Promise<void> {
  try {
    if (process.env.V19_HOSTING_GITHUB_FEEDBACK === "off") return;
    const row = await prisma.hostingRollout.findFirst({ where: { id: rolloutId, organizationId }, select: { id: true, appId: true, targetId: true, serverId: true, environmentId: true, repositoryFullName: true, kind: true, slot: true, status: true, reason: true, commitSha: true, pullRequestNumber: true, removedAt: true } });
    if (!row?.appId || row.removedAt || row.kind === "upload" || row.kind === "snapshot" || !/^[0-9a-f]{40}$/.test(row.commitSha)) return;
    const state = commitState(row.status);
    if (!state) return;
    const [owner, repo] = row.repositoryFullName.split("/");
    if (!owner || !repo) return;
    const [app, server, target, environment] = await Promise.all([
      prisma.hostingApp.findFirst({ where: { id: row.appId, organizationId }, select: { id: true, name: true, slug: true } }),
      prisma.hostingServer.findFirst({ where: { id: row.serverId, organizationId }, select: { facts: true } }),
      row.targetId ? prisma.hostingTarget.findFirst({ where: { id: row.targetId, organizationId }, select: { domains: true } }) : Promise.resolve(null),
      row.environmentId ? prisma.environment.findFirst({ where: { id: row.environmentId, organizationId }, select: { slug: true } }) : Promise.resolve(null),
    ]);
    if (!app) return;
    const host = target?.domains[0] ?? defaultHost(row.slot, cleanFacts(server?.facts).publicIp);
    const liveUrl = host ? `https://${host}` : null;
    const deploymentUrl = `${origin()}/control/hosting/apps/${app.id}?${row.kind === "preview" ? "tab=previews&" : "tab=deployments&"}rollout=${encodeURIComponent(row.id)}`;
    const token = await resolveTenantScopedToken(organizationId, { owner, repo }).catch(() => null);
    if (!token?.ok) return;
    const beforeWrite = () => assertNoGovernanceEnrollmentForMutation(prisma as unknown as GovernanceEnrollmentMetadataRepo, organizationId);
    const place = row.kind === "preview" ? { kind: "preview" as const } : { kind: "release" as const, environment: environment?.slug ?? row.slot };
    await setCommitStatus({
      owner, repo, commitSha: row.commitSha, state, context: statusContext(app.slug, place), description: statusDescription(row.status, row.reason),
      targetUrl: state === "success" && liveUrl ? liveUrl : deploymentUrl, installationToken: token.token, beforeWrite,
    }).catch(() => undefined);
    if (row.kind === "preview" && row.pullRequestNumber) {
      await upsertMarkedPullRequestComment({
        owner, repo, pullNumber: row.pullRequestNumber, marker: commentMarker(app.id),
        body: previewComment({ appId: app.id, appName: app.name, status: row.status, commitSha: row.commitSha, previewUrl: liveUrl, deploymentUrl, reason: row.reason, at: now }),
        installationToken: token.token, beforeWrite,
      }).catch(() => undefined);
    }
  } catch { /* best-effort */ }
}
