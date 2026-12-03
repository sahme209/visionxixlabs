/**
 * GET /api/desktop/environments/fan-out?selector=tenant:*&repositoryFullName=owner/name&commit=<40 hex>
 *     (or &ref=v1.4.0&refKind=tag|branch instead of commit; V19 resolves it through GitHub)
 *
 * Where one release is across the environments a tag selector matches, ring by ring: which environments
 * have it, which failed or are running, and which ring is next. Read-only. Deploying a ring means
 * deploying each of its environments (every gate applies to each one); the ring gate on the deploy
 * route refuses ring N until ring N-1 succeeded with this exact commit.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { fanOutStatus } from "@/lib/releaseops/fanOutStatus";
import { archivedTenantSlugs } from "@/lib/releaseops/archivedTenant";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { resolveGitReference } from "@/lib/connectors/github/githubWriteClient";
import { choosePromotionSource, type PromotionPolicy } from "@/lib/releaseops/fanOutPromotion";

const MAX_FAN_OUT_ENVIRONMENTS = 20_000;
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/environments/fan-out", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const q = request.nextUrl.searchParams;
  const selector = (q.get("selector") ?? "").slice(0, 200);
  const repositoryFullName = (q.get("repositoryFullName") ?? "").trim();
  let commit = (q.get("commit") ?? "").trim().toLowerCase();
  const ref = (q.get("ref") ?? "").trim();
  const refKind = q.get("refKind") === "branch" ? "branch" : "tag";
  if (!selector || !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repositoryFullName) || (commit ? !/^[0-9a-f]{40}$/.test(commit) : !/^[A-Za-z0-9._/-]{1,200}$/.test(ref))) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  const organizationId = String(session.organizationId);
  if (!commit) {
    const repo = parseRepositoryFullName(repositoryFullName);
    if (!repo) return NextResponse.json({ ok: false, error: "invalid_repository_full_name" }, { status: 400 });
    const token = await resolveTenantScopedToken(organizationId, repo);
    if (!token.ok) return NextResponse.json({ ok: false, error: token.error }, { status: 409 });
    const resolved = await resolveGitReference({ owner: repo.owner, repo: repo.repo, ref, kind: refKind, installationToken: token.token });
    if (!resolved.ok) return NextResponse.json({ ok: false, error: resolved.error }, { status: 409 });
    commit = resolved.data.commitSha;
  }
  try {
    const environments = await prisma.environment.findMany({ where: { organizationId }, orderBy: { id: "asc" }, select: { id: true, name: true, tier: true, tags: true, changeWindowRuleJson: true }, take: MAX_FAN_OUT_ENVIRONMENTS + 1 });
    // Every environment or none: a rollout view that silently drops environments would look complete when it isn't.
    if (environments.length > MAX_FAN_OUT_ENVIRONMENTS) return NextResponse.json({ ok: false, error: "too_many_environments" }, { status: 409 });
    const executions = await prisma.deploymentExecution.findMany({
      where: { organizationId, repositoryFullName, environmentId: { in: environments.map((e) => e.id) } },
      select: { id: true, environmentId: true, status: true, conclusion: true, createdAt: true, sourceCommitSha: true, artifactDigest: true }, orderBy: { createdAt: "desc" }, take: 50_000,
    });
    // Archived tenants are retired: never part of a rollout.
    const archived = await archivedTenantSlugs(organizationId);
    const live = environments.filter((e) => !(e.tags ?? []).some((t) => t.startsWith("tenant:") && archived.has(t.slice(7))));
    // Branch policies that only accept promotions: a ring deploy promotes the source environment's
    // successful deployment of this commit (customer DP08c). Policies match a ref, so only with ?ref=.
    let policies: PromotionPolicy[] = [];
    if (ref) {
      const repo = parseRepositoryFullName(repositoryFullName);
      const registered = repo ? (await prisma.repository.findMany({ where: { organizationId, provider: "github" }, select: { id: true, remoteOwner: true, remoteName: true } }))
        .find((r) => r.remoteOwner.toLowerCase() === repo.owner.toLowerCase() && r.remoteName.toLowerCase() === repo.repo.toLowerCase()) : undefined;
      if (registered) policies = await prisma.branchEnvironmentPolicy.findMany({ where: { organizationId, repositoryId: registered.id, enabled: true }, select: { environmentId: true, branchPattern: true, priority: true, requirePromotionFromEnvironmentId: true }, take: 5_000 });
    }
    const names = new Map(environments.map((e) => [e.id, e.name]));
    const promotionFor = (environmentId: string) => ref ? choosePromotionSource({ environmentId, sourceRef: ref, commitSha: commit, policies, executions, environmentNames: names }) : null;
    const r = fanOutStatus({ environments: live.map((e) => ({ ...e, tags: e.tags ?? [] })), selector, executions, commitSha: commit, promotionFor });
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 400 });
    return NextResponse.json({ ok: true, data: { ...r.status, commit } });
  } catch {
    return NextResponse.json({ ok: false, error: "fan_out_unavailable" }, { status: 503 });
  }
}
