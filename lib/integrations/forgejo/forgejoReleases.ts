import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { COMMIT_SHA, forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import { openCodeRepository } from "./forgejoCode";
import { cleanRef, type CodeBranch, type CodeCommitStat, type CodePull, type CodeRepository, type CodeTag } from "./forgejoCodeClient";
import { codeComparePath } from "./codePaths";
import { refNameProblem, releaseNotes, repoActivity, type RepoActivity } from "./repoActivity";
import { decideReleaseTag, matchingReleaseTagPattern } from "./releaseTagRule";
import { releaseTagPatternsForRepository, syncTagProtection } from "./releaseTagRuleServer";

/**
 * V19 Code: making branches, tags and releases from V19 (each audited),
 * GitHub-style generated release notes, and contributor activity.
 */

export const BRANCH_CREATED_KIND = "forgejo.branch_created";
export const TAG_CREATED_KIND = "forgejo.tag_created";
export const RELEASE_CREATED_KIND = "forgejo.release_created";
export const RELEASE_PUBLISHED_KIND = "forgejo.release_published";
export const RELEASE_DELETED_KIND = "forgejo.release_deleted";
/** Commits read for contributor activity: 8 pages of 50 from the default branch. */
export const ACTIVITY_PAGES = 8;

type OpenError = "forgejo_not_connected" | "repository_not_registered";
type Loaded<T> = { ok: true; data: T } | { ok: false; error: OpenError | ForgejoApiError };
type Input = { organizationId: string; userId: string; repository: string; fetchImpl?: typeof fetch };

async function audit(organizationId: string, userId: string, subjectId: string, kind: string, summary: string, detailJson: Record<string, unknown>) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "repository", subjectId, summary, actorUserId: userId, detailJson }).catch(() => undefined);
}

type ReleaseTagError = "release_tag_unmerged" | "release_tags_unverifiable";

/**
 * Release tags only through V19: a tag a release tag pattern matches may only
 * name a commit already on the default branch. Returns the matching pattern
 * (null when none matches) or the refusal. Not knowing is a refusal.
 */
async function checkReleaseTag(
  organizationId: string,
  repositoryId: string,
  client: { getRepository(): Promise<CodeRepository | null>; compare(base: string, head: string): Promise<{ totalCommits: number } | null> },
  tag: string,
  sha: string,
): Promise<{ ok: true; pattern: string | null } | { ok: false; error: ReleaseTagError }> {
  const patterns = await releaseTagPatternsForRepository(organizationId, repositoryId).catch(() => null);
  if (patterns === null) return { ok: false, error: "release_tags_unverifiable" };
  if (!matchingReleaseTagPattern(patterns, tag)) return { ok: true, pattern: null };
  const meta = await client.getRepository().catch(() => null);
  const compared = meta ? await client.compare(meta.defaultBranch, sha).catch(() => null) : null;
  const decision = decideReleaseTag({ tag, patterns, defaultBranch: meta?.defaultBranch ?? null, aheadOfDefault: compared ? compared.totalCommits : null });
  return decision.ok ? { ok: true, pattern: decision.pattern } : { ok: false, error: decision.error };
}

function open(input: Input) {
  const [owner, name] = input.repository.split("/");
  return openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
}

export async function loadActivity(organizationId: string, owner: string, name: string, now = new Date()): Promise<Loaded<{ meta: CodeRepository; activity: RepoActivity; complete: boolean }>> {
  const opened = await openCodeRepository(organizationId, owner, name);
  if (!opened.ok) return opened;
  const { client } = opened;
  try {
    const meta = await client.getRepository();
    if (!meta) return { ok: false, error: "forgejo_not_found" };
    const pages = await Promise.all(Array.from({ length: ACTIVITY_PAGES }, (_, index) => client.listCommitStats(meta.defaultBranch, index + 1).catch(() => [] as CodeCommitStat[])));
    const commits = pages.flat();
    return { ok: true, data: { meta, activity: repoActivity(commits, now), complete: (pages.at(-1) ?? []).length < 50 } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export async function loadReleaseForm(organizationId: string, owner: string, name: string): Promise<Loaded<{ meta: CodeRepository; branches: CodeBranch[]; tags: CodeTag[]; releaseTagPatterns: string[] | null }>> {
  const opened = await openCodeRepository(organizationId, owner, name);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const meta = await client.getRepository();
    if (!meta) return { ok: false, error: "forgejo_not_found" };
    const [branches, tags, releaseTagPatterns] = await Promise.all([
      client.listBranches(),
      client.listTags(1),
      releaseTagPatternsForRepository(organizationId, registered.id).catch(() => null),
    ]);
    return { ok: true, data: { meta, branches, tags, releaseTagPatterns } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** "What's changed" since the latest earlier release, for a release on `tag` cut from `target`. */
export async function draftReleaseNotes(input: Input & { tag: string; target: string; prerelease?: boolean }): Promise<{ ok: true; notes: string; previousTag: string | null } | { ok: false; error: OpenError | ForgejoApiError | "invalid_ref" }> {
  const opened = await open(input);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  const tag = cleanRef(input.tag);
  const target = cleanRef(input.target);
  if (!tag || !target) return { ok: false, error: "invalid_ref" };
  try {
    const [releases, tags] = await Promise.all([client.listReleases(1), client.listTags(1)]);
    // Like GitHub: the previous full release, unless this one is a pre-release or there is none.
    const published = releases.filter((release) => !release.draft && release.tag !== tag);
    const previous = (input.prerelease ? published[0] : published.find((release) => !release.prerelease) ?? published[0]) ?? null;
    const previousTag = previous?.tag ?? tags.find((row) => row.name !== tag)?.name ?? null;
    const previousSha = previousTag ? tags.find((row) => row.name === previousTag)?.sha ?? null : null;
    const [previousCommit, pullPages, compare] = await Promise.all([
      previousSha ? client.getCommit(previousSha).catch(() => null) : Promise.resolve(null),
      Promise.all([1, 2, 3].map((page) => client.listPulls("closed", page).catch(() => [] as CodePull[]))),
      previousTag ? client.compare(previousTag, target).catch(() => null) : Promise.resolve(null),
    ]);
    const since = previousCommit?.committedAt ?? previousCommit?.date ?? previous?.publishedAt ?? null;
    const notes = releaseNotes({
      tag,
      target,
      previousTag,
      since,
      pulls: pullPages.flat(),
      commits: (compare?.commits ?? []).map((commit) => ({ title: commit.title, sha: commit.sha })),
      compareHref: previousTag ? codeComparePath(registered.owner, registered.name, previousTag, tag) : null,
    });
    return { ok: true, notes, previousTag };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export async function createBranchFromV19(input: Input & { branch: string; from: string }): Promise<{ ok: true; sha: string } | { ok: false; error: OpenError | ForgejoApiError | "invalid_name" | "branch_exists" | "ref_not_found" }> {
  if (refNameProblem(input.branch)) return { ok: false, error: "invalid_name" };
  const opened = await open(input);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const [branches, sha] = await Promise.all([client.listBranches(), COMMIT_SHA.test(input.from) ? Promise.resolve(input.from) : client.resolveRef(input.from)]);
    if (branches.some((row) => row.name === input.branch)) return { ok: false, error: "branch_exists" };
    if (!sha) return { ok: false, error: "ref_not_found" };
    await client.createBranch(input.branch, sha);
    await audit(input.organizationId, input.userId, registered.id, BRANCH_CREATED_KIND, `Created branch ${input.branch} of ${registered.owner}/${registered.name} from ${input.from} (${sha.slice(0, 7)})`, { branch: input.branch, from: input.from, sha });
    return { ok: true, sha };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export async function createTagFromV19(input: Input & { tag: string; target: string; message: string }): Promise<{ ok: true; sha: string } | { ok: false; error: OpenError | ForgejoApiError | ReleaseTagError | "invalid_name" | "tag_exists" | "ref_not_found" }> {
  if (refNameProblem(input.tag)) return { ok: false, error: "invalid_name" };
  const opened = await open(input);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const [tags, sha] = await Promise.all([client.listTags(1), COMMIT_SHA.test(input.target) ? Promise.resolve(input.target) : client.resolveRef(input.target)]);
    if (tags.some((row) => row.name === input.tag)) return { ok: false, error: "tag_exists" };
    if (!sha) return { ok: false, error: "ref_not_found" };
    const releaseTag = await checkReleaseTag(input.organizationId, registered.id, client, input.tag, sha);
    if (!releaseTag.ok) return releaseTag;
    if (releaseTag.pattern) await syncTagProtection(input.organizationId, { repositoryIds: [registered.id], actorUserId: input.userId, fetchImpl: input.fetchImpl }).catch(() => null);
    await client.createTag(input.tag, sha, input.message.trim());
    await audit(input.organizationId, input.userId, registered.id, TAG_CREATED_KIND, `Tagged ${registered.owner}/${registered.name} ${input.tag} at ${sha.slice(0, 7)}`, { tag: input.tag, target: input.target, sha, annotated: input.message.trim().length > 0, ...(releaseTag.pattern ? { releaseTagPattern: releaseTag.pattern } : {}) });
    return { ok: true, sha };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/**
 * Creates a release. An existing tag is used as it is; a new tag is made at
 * the commit `target` points to now, which is resolved first and recorded.
 */
export async function createReleaseFromV19(input: Input & { tag: string; target: string; name: string; body: string; draft: boolean; prerelease: boolean }): Promise<{ ok: true; id: number | null } | { ok: false; error: OpenError | ForgejoApiError | ReleaseTagError | "invalid_name" | "ref_not_found" | "release_exists" }> {
  if (refNameProblem(input.tag)) return { ok: false, error: "invalid_name" };
  const opened = await open(input);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const [tags, releases] = await Promise.all([client.listTags(1), client.listReleases(1)]);
    if (releases.some((release) => release.tag === input.tag)) return { ok: false, error: "release_exists" };
    const existing = tags.find((row) => row.name === input.tag);
    const sha = existing?.sha ?? (COMMIT_SHA.test(input.target) ? input.target : await client.resolveRef(input.target));
    if (!sha) return { ok: false, error: "ref_not_found" };
    // An existing tag is already there; a new one is a tag V19 makes and must follow the release tag rule.
    const releaseTag = existing ? { ok: true as const, pattern: null } : await checkReleaseTag(input.organizationId, registered.id, client, input.tag, sha);
    if (!releaseTag.ok) return releaseTag;
    if (releaseTag.pattern) await syncTagProtection(input.organizationId, { repositoryIds: [registered.id], actorUserId: input.userId, fetchImpl: input.fetchImpl }).catch(() => null);
    const id = await client.createRelease({ tag: input.tag, target: existing ? input.target || sha : sha, name: input.name.trim() || input.tag, body: input.body, draft: input.draft, prerelease: input.prerelease });
    await audit(input.organizationId, input.userId, registered.id, RELEASE_CREATED_KIND, `${input.draft ? "Drafted" : "Published"} release ${input.tag} of ${registered.owner}/${registered.name} at ${sha.slice(0, 7)}`, { id, tag: input.tag, sha, newTag: !existing, draft: input.draft, prerelease: input.prerelease, ...(releaseTag.pattern ? { releaseTagPattern: releaseTag.pattern } : {}) });
    return { ok: true, id };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export async function changeReleaseFromV19(input: Input & { id: number; action: "publish" | "delete" }): Promise<{ ok: true } | { ok: false; error: OpenError | ForgejoApiError | "release_not_found" }> {
  const opened = await open(input);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const release = await client.getRelease(input.id);
    if (!release) return { ok: false, error: "release_not_found" };
    if (input.action === "publish") {
      await client.updateRelease(input.id, { draft: false });
      await audit(input.organizationId, input.userId, registered.id, RELEASE_PUBLISHED_KIND, `Published release ${release.tag} of ${registered.owner}/${registered.name}`, { id: input.id, tag: release.tag });
    } else {
      await client.deleteRelease(input.id);
      await audit(input.organizationId, input.userId, registered.id, RELEASE_DELETED_KIND, `Deleted release ${release.tag} of ${registered.owner}/${registered.name} (the tag stays)`, { id: input.id, tag: release.tag, name: release.name, draft: release.draft });
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}
