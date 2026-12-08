import "server-only";
/**
 * V19 Hosting "what changed" (IO): for one release of an app, the commits and files between it and the release
 * before it in the same environment (or a named release of the same app, such as the one a rollback goes back
 * to), read from GitHub's compare with the workspace's own GitHub access. Read-only, bounded in time, cached in
 * memory (two commits always differ the same way). Switch off with V19_HOSTING_RELEASE_CHANGES=off.
 * Kernel: hostingReleaseChanges.ts.
 */
import { prisma } from "@/lib/db";
import { compareCommits, type CommitCompare } from "@/lib/connectors/github/githubWriteClient";
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import {
  compareUrl, firstRelease, notKnown, otherRepository, sameCommit, summarizeChanges, type ReleaseChanges,
} from "@/lib/hosting/hostingReleaseChanges";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const BUDGET_MS = 4000;
const CACHE_MAX = 300;
/** Answers kept per "repo@from...to"; a compare of two fixed commits never changes. */
const cache = new Map<string, ReleaseChanges>();

export interface ReleaseChangesView extends ReleaseChanges {
  releaseId: string;
  against: { id: string; commitSha: string; createdAt: string } | null;
  compareUrl: string | null;
}

type Row = { id: string; environmentId: string | null; repositoryFullName: string; commitSha: string; createdAt: Date };
const ROW = { id: true, environmentId: true, repositoryFullName: true, commitSha: true, createdAt: true } as const;

/**
 * What changed in `releaseId` against `againstId`, or against the release that served the same environment before
 * it when `againstId` is null. Null when either release isn't one of this app's releases in this workspace.
 */
export async function releaseChanges(organizationId: string, appId: string, releaseId: string, againstId: string | null): Promise<ReleaseChangesView | null> {
  if (!ID_RE.test(appId) || !ID_RE.test(releaseId) || (againstId !== null && !ID_RE.test(againstId))) return null;
  const to: Row | null = await prisma.hostingRollout.findFirst({ where: { id: releaseId, appId, organizationId, kind: "release" }, select: ROW });
  if (!to) return null;
  let from: Row | null;
  if (againstId) {
    from = await prisma.hostingRollout.findFirst({ where: { id: againstId, appId, organizationId, kind: "release" }, select: ROW });
    if (!from) return null;
  } else {
    // The release that served this environment before: finished and live at some point, not a rolled-back canary.
    from = to.environmentId ? await prisma.hostingRollout.findFirst({
      where: {
        appId, organizationId, kind: "release", environmentId: to.environmentId, createdAt: { lt: to.createdAt },
        status: { in: ["healthy", "superseded"] }, finishedAt: { not: null },
        // Spelled with an explicit null: a bare NOT on a nullable column would also drop every release that never had a gradual rollout.
        OR: [{ canaryState: null }, { canaryState: { not: "rolled_back" } }],
      },
      orderBy: { createdAt: "desc" }, select: ROW,
    }) : null;
  }
  const view = (c: ReleaseChanges): ReleaseChangesView => ({
    ...c, releaseId: to.id,
    against: from ? { id: from.id, commitSha: from.commitSha, createdAt: from.createdAt.toISOString() } : null,
    compareUrl: from && c.verdict !== "other_repo" && c.verdict !== "same" ? compareUrl(to.repositoryFullName, from.commitSha, to.commitSha) : null,
  });
  if (!from) {
    const env = to.environmentId ? await prisma.environment.findFirst({ where: { id: to.environmentId, organizationId }, select: { name: true } }).catch(() => null) : null;
    return view(firstRelease(to.commitSha, env?.name ?? "this environment"));
  }
  if (from.repositoryFullName.toLowerCase() !== to.repositoryFullName.toLowerCase()) return view(otherRepository(from.commitSha, to.commitSha));
  if (from.commitSha === to.commitSha) return view(sameCommit(to.commitSha));
  if (!SHA_RE.test(from.commitSha) || !SHA_RE.test(to.commitSha)) return view(notKnown(from.commitSha, to.commitSha, "no_answer"));
  if (process.env.V19_HOSTING_RELEASE_CHANGES === "off") return view(notKnown(from.commitSha, to.commitSha, "off"));
  return view(await compare(organizationId, to.repositoryFullName, from.commitSha, to.commitSha));
}

async function compare(organizationId: string, repo: string, fromSha: string, toSha: string): Promise<ReleaseChanges> {
  const key = `${repo.toLowerCase()}@${fromSha}...${toSha}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [owner, name] = repo.split("/");
  if (!owner || !name) return notKnown(fromSha, toSha, "not_connected");
  const token = await resolveTenantScopedToken(organizationId, { owner, repo: name }).then((t) => (t?.ok ? t.token : null)).catch(() => null);
  if (!token) return notKnown(fromSha, toSha, "not_connected");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BUDGET_MS);
  try {
    const ask = async (base: string, head: string): Promise<CommitCompare | null> => {
      const r = await compareCommits({ owner, repo: name, base, head, installationToken: token, signal: controller.signal }).catch(() => null);
      return r?.ok ? r.data : null;
    };
    const forward = await ask(fromSha, toSha);
    // Commits only the older side has (a rollback, or another line of history) are listed by the compare the other way.
    const reverse = forward && forward.behindBy > 0 ? await ask(toSha, fromSha) : null;
    const out = summarizeChanges(fromSha, toSha, forward, reverse);
    if (forward && (forward.behindBy === 0 || reverse)) {
      cache.delete(key);
      cache.set(key, out);
      while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    }
    return out;
  } catch {
    return notKnown(fromSha, toSha, "no_answer");
  } finally {
    clearTimeout(timer);
  }
}
