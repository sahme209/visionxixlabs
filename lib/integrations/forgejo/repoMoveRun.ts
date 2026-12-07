import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { assertNoGovernanceEnrollmentForMutation, type GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import { readBoundedGithubBody, withGithubAbort } from "@/lib/connectors/github/boundedGithubRead";
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { loadForgejoCredential } from "./forgejoConnection";
import { createForgejoApi, forgejoErrorCode, type ForgejoApiOptions } from "./forgejoApi";
import { validateForgejoCredential, type ForgejoCredential } from "./forgejoServer";
import {
  assessRepoMove, compareCopies, lockedRepositories, migrateRequest, protectionRequest, pushMirrorRequest, rehearsalName, validTarget, workflowRunners,
  type CopyComparison, type MoveMode, type MoveReadiness, type RefSet, type WorkflowFacts,
} from "./repoMove";

/**
 * Moving a registered GitHub repository to the workspace's V19 Code server (see repoMove.ts for
 * what each mode does). Owners and admins only (checked by the route). Every step is audited;
 * nothing on GitHub is changed, except that a move adds a push mirror that writes to GitHub with
 * the token the person gives, which V19 passes to their server and never stores.
 */

const GITHUB = "https://api.github.com";
const SEGMENT = /^[A-Za-z0-9_.-]{1,100}$/;
const MAX_WORKFLOWS = 30;
const MAX_REFS = 1000;
/** Copying runs inside one request; stay under the five-minute function limit. */
const MIGRATE_MS = 270_000;

export type MoveError =
  | "repository_not_registered" | "github_not_connected" | "github_unavailable" | "forgejo_not_connected"
  | "invalid_target" | "not_ready" | "github_token_required" | "governance_enrolled"
  | "copy_still_running" | "copy_not_found" | "copy_differs" | "forgejo_auth_failed" | "forgejo_not_found" | "forgejo_write_denied" | "forgejo_conflict" | "forgejo_api_failed";

export interface MovePlan {
  repository: string;
  mode: MoveMode;
  target: { owner: string; name: string };
  readiness: MoveReadiness;
  serverUrl: string | null;
}

const repoSchema = z.object({
  full_name: z.string().max(300), private: z.boolean(), archived: z.boolean().nullish(), default_branch: z.string().max(255),
  size: z.number().nonnegative().nullish(), has_wiki: z.boolean().nullish(), open_issues_count: z.number().int().nonnegative().nullish(),
  description: z.string().max(2048).nullish(), clone_url: z.string().url(),
}).passthrough();
const dirSchema = z.array(z.object({ name: z.string().max(255), path: z.string().max(1024), type: z.string().max(20) }).passthrough()).max(1000);
const fileSchema = z.object({ content: z.string().max(1_500_000).nullish(), encoding: z.string().max(20).nullish() }).passthrough();
const ghBranchSchema = z.array(z.object({ name: z.string().max(255), commit: z.object({ sha: z.string().max(64) }).passthrough() }).passthrough()).max(100);
const fjBranchSchema = z.array(z.object({ name: z.string().max(255), commit: z.object({ id: z.string().max(64) }).passthrough() }).passthrough()).max(100);
const fjTagSchema = z.array(z.object({ name: z.string().max(255), commit: z.object({ sha: z.string().max(64) }).passthrough().nullish() }).passthrough()).max(100);
const fjRepoSchema = z.object({ full_name: z.string().max(300), html_url: z.string().url(), default_branch: z.string().max(255).nullish() }).passthrough();

function githubClient(token: string, fetchImpl: typeof fetch = globalThis.fetch) {
  async function get<T>(path: string, query: Record<string, string>, schema: z.ZodType<T>, allowMissing = false): Promise<T | null> {
    const url = new URL(path, GITHUB);
    url.search = new URLSearchParams(query).toString();
    const signal = AbortSignal.timeout(15_000);
    const response = await withGithubAbort(fetchImpl(url, { headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" }, redirect: "error", cache: "no-store", signal }), signal);
    if (allowMissing && response.status === 404) { void response.body?.cancel().catch(() => {}); return null; }
    if (response.status !== 200) { void response.body?.cancel().catch(() => {}); throw new Error("github_unavailable"); }
    const bytes = await readBoundedGithubBody(response, signal, 4_000_000);
    return schema.parse(JSON.parse(new TextDecoder().decode(bytes)));
  }
  return { get };
}

async function githubRefs(gh: ReturnType<typeof githubClient>, base: string): Promise<{ refs: RefSet; complete: boolean }> {
  const refs: RefSet = { branches: {}, tags: {} };
  let complete = true;
  for (const kind of ["branches", "tags"] as const) {
    for (let page = 1; ; page += 1) {
      const rows = (await gh.get(`${base}/${kind}`, { per_page: "100", page: String(page) }, ghBranchSchema)) ?? [];
      for (const row of rows) refs[kind][row.name] = row.commit.sha;
      if (rows.length < 100) break;
      if (page * 100 >= MAX_REFS) { complete = false; break; }
    }
  }
  return { refs, complete };
}

async function forgejoRefs(credential: ForgejoCredential, owner: string, name: string, opts: ForgejoApiOptions): Promise<{ refs: RefSet; complete: boolean } | null> {
  const api = createForgejoApi(credential, opts);
  const base = `/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const refs: RefSet = { branches: {}, tags: {} };
  let complete = true;
  for (let page = 1; ; page += 1) {
    const rows = await api.getJson(`${base}/branches`, { limit: "50", page: String(page) }, fjBranchSchema, { allowMissing: true });
    if (rows === null) return null;
    for (const row of rows) refs.branches[row.name] = row.commit.id;
    if (rows.length < 50) break;
    if (page * 50 >= MAX_REFS) { complete = false; break; }
  }
  for (let page = 1; ; page += 1) {
    const rows = (await api.getJson(`${base}/tags`, { limit: "50", page: String(page) }, fjTagSchema, { allowMissing: true })) ?? [];
    for (const row of rows) if (row.commit?.sha) refs.tags[row.name] = row.commit.sha;
    if (rows.length < 50) break;
    if (page * 50 >= MAX_REFS) { complete = false; break; }
  }
  return { refs, complete };
}

async function sources(organizationId: string, owner: string, name: string, fetchImpl?: typeof fetch) {
  if (!SEGMENT.test(owner) || !SEGMENT.test(name)) return { ok: false as const, error: "repository_not_registered" as const };
  const repository = await prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: owner, remoteName: name }, select: { id: true } });
  if (!repository) return { ok: false as const, error: "repository_not_registered" as const };
  const token = await resolveTenantScopedToken(organizationId, { owner, repo: name }).catch(() => null);
  if (!token?.ok) return { ok: false as const, error: "github_not_connected" as const };
  const credential = await loadForgejoCredential(organizationId).catch(() => null);
  return { ok: true as const, repositoryId: repository.id, githubToken: token.token, gh: githubClient(token.token, fetchImpl), credential };
}

async function readWorkflows(gh: ReturnType<typeof githubClient>, base: string, ref: string): Promise<{ workflows: WorkflowFacts[]; complete: boolean }> {
  const entries = (await gh.get(`${base}/contents/.github/workflows`, { ref }, dirSchema, true)) ?? [];
  const files = entries.filter((entry) => entry.type === "file" && /\.ya?ml$/i.test(entry.name));
  const workflows: WorkflowFacts[] = [];
  for (const file of files.slice(0, MAX_WORKFLOWS)) {
    const body = await gh.get(`${base}/contents/${file.path.split("/").map(encodeURIComponent).join("/")}`, { ref }, fileSchema, true);
    const text = body?.content && body.encoding === "base64" ? Buffer.from(body.content, "base64").toString("utf8") : "";
    workflows.push({ path: file.path, runsOn: workflowRunners(text) });
  }
  return { workflows, complete: files.length <= MAX_WORKFLOWS };
}

/** GitHub repositories registered in this workspace, the ones a move can start from. */
export async function listMovableRepositories(organizationId: string): Promise<string[]> {
  const rows = await prisma.repository.findMany({ where: { organizationId, provider: "github" }, select: { remoteOwner: true, remoteName: true }, orderBy: [{ remoteOwner: "asc" }, { remoteName: "asc" }], take: 200 });
  return rows.filter((row) => row.remoteOwner && row.remoteName).map((row) => `${row.remoteOwner}/${row.remoteName}`);
}

/** What a move or rehearsal would do, and whether it can start. Read-only. */
export async function planRepoMove(input: { organizationId: string; owner: string; name: string; mode: MoveMode; targetOwner?: string; targetName?: string; now?: Date; fetchImpl?: typeof fetch }): Promise<{ ok: true; plan: MovePlan } | { ok: false; error: MoveError }> {
  const src = await sources(input.organizationId, input.owner, input.name, input.fetchImpl);
  if (!src.ok) return src;
  const base = `/repos/${input.owner}/${input.name}`;
  let repo: z.infer<typeof repoSchema>;
  let workflows: { workflows: WorkflowFacts[]; complete: boolean };
  try {
    repo = (await src.gh.get(base, {}, repoSchema))!;
    workflows = await readWorkflows(src.gh, base, repo.default_branch);
  } catch {
    return { ok: false, error: "github_unavailable" };
  }
  let login: string | null = null;
  let targetExists = false;
  const opts = input.fetchImpl ? { fetchImpl: input.fetchImpl } : {};
  const fallbackName = input.mode === "rehearsal" ? rehearsalName(input.name, input.now ?? new Date()) : input.name;
  if (src.credential) {
    try { login = (await validateForgejoCredential(src.credential, opts)).login; } catch { login = null; }
  }
  const target = { owner: (input.targetOwner || login || input.owner).trim(), name: (input.targetName || fallbackName).trim() };
  if (src.credential && login && validTarget(target)) {
    try {
      targetExists = (await createForgejoApi(src.credential, opts).getJson(`/api/v1/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.name)}`, {}, fjRepoSchema, { allowMissing: true })) !== null;
    } catch { targetExists = false; }
  }
  const deployRules = await prisma.branchEnvironmentPolicy.count({ where: { organizationId: input.organizationId, repositoryId: src.repositoryId, enabled: true } });
  const readiness = assessRepoMove({
    github: { fullName: repo.full_name, private: repo.private, archived: Boolean(repo.archived), defaultBranch: repo.default_branch, sizeKb: repo.size ?? 0, hasWiki: Boolean(repo.has_wiki), openIssuesAndPulls: repo.open_issues_count ?? 0, workflows: workflows.workflows, workflowsComplete: workflows.complete },
    server: { connected: Boolean(src.credential && login), login, targetExists },
    v19: { deployRules, locked: lockedRepositories(process.env.V19_CODE_MOVE_LOCKED_REPOS).has(`${input.owner}/${input.name}`.toLowerCase()) },
    mode: input.mode,
    target,
  });
  return { ok: true, plan: { repository: `${input.owner}/${input.name}`, mode: input.mode, target, readiness, serverUrl: src.credential?.baseUrl ?? null } };
}

export interface MoveResult {
  repository: string;
  mode: MoveMode;
  target: { owner: string; name: string };
  url: string;
  comparison: CopyComparison;
  /** Move only: what happened after the copy matched. */
  protectedBranch?: string;
  registeredRepositoryId?: string;
  rulesCopied?: number;
  pushMirror?: boolean;
}

async function audit(organizationId: string, userId: string, subjectId: string, kind: string, summary: string, detailJson: Record<string, unknown>, outcome = "ok") {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "repository", subjectId, outcome, summary, actorUserId: userId, detailJson }).catch(() => undefined);
}

/**
 * Copies the repository to V19 Code and checks the copy; in move mode, then protects, registers
 * and mirrors it back to GitHub. `verifyOnly` re-checks a copy whose start ran past the time limit.
 */
export async function runRepoMove(input: {
  organizationId: string; userId: string; owner: string; name: string; mode: MoveMode;
  targetOwner?: string; targetName?: string; githubMirrorToken?: string; verifyOnly?: boolean; now?: Date; fetchImpl?: typeof fetch;
}): Promise<{ ok: true; result: MoveResult } | { ok: false; error: MoveError; comparison?: CopyComparison }> {
  if (input.mode === "move" && !input.verifyOnly && !(input.githubMirrorToken && /^[!-~]{20,255}$/.test(input.githubMirrorToken))) return { ok: false, error: "github_token_required" };
  const planned = await planRepoMove(input);
  if (!planned.ok) return planned;
  const { plan } = planned;
  const src = await sources(input.organizationId, input.owner, input.name, input.fetchImpl);
  if (!src.ok) return src;
  if (!src.credential) return { ok: false, error: "forgejo_not_connected" };
  const credential = src.credential;
  const opts = input.fetchImpl ? { fetchImpl: input.fetchImpl } : {};
  const api = createForgejoApi(credential, opts);
  const { owner: tOwner, name: tName } = plan.target;
  const targetPath = `/api/v1/repos/${encodeURIComponent(tOwner)}/${encodeURIComponent(tName)}`;
  const subject = `${input.owner}/${input.name}`;

  if (!input.verifyOnly) {
    // Locked repositories, name clashes and a missing server stop here; "work" items are the person's to weigh.
    if (!plan.readiness.canStart) return { ok: false, error: "not_ready" };
    try { await assertNoGovernanceEnrollmentForMutation(prisma as unknown as GovernanceEnrollmentMetadataRepo, input.organizationId, AbortSignal.timeout(15_000)); } catch { return { ok: false, error: "governance_enrolled" }; }
    let repo: z.infer<typeof repoSchema>;
    try { repo = (await src.gh.get(`/repos/${subject}`, {}, repoSchema))!; } catch { return { ok: false, error: "github_unavailable" }; }
    await audit(input.organizationId, input.userId, src.repositoryId, "code.repo_move_started", `Started ${input.mode === "move" ? "moving" : "a rehearsal copy of"} ${subject} to V19 Code as ${tOwner}/${tName}`, { mode: input.mode, target: `${tOwner}/${tName}` });
    try {
      await api.write("POST", "/api/v1/repos/migrate", migrateRequest({ cloneUrl: repo.clone_url, githubToken: src.githubToken, owner: tOwner, name: tName, private: repo.private, description: repo.description ?? "", wiki: Boolean(repo.has_wiki) }), MIGRATE_MS);
    } catch (error) {
      const code = forgejoErrorCode(error);
      // A timeout leaves the server copying: say so, and let the person check again later.
      if (code === "forgejo_api_failed" && error instanceof Error && /abort|timeout/i.test(`${error.name} ${error.message}`)) return { ok: false, error: "copy_still_running" };
      return { ok: false, error: code };
    }
  }

  let copy: Awaited<ReturnType<typeof forgejoRefs>>;
  let original: Awaited<ReturnType<typeof githubRefs>>;
  let created: z.infer<typeof fjRepoSchema> | null;
  try {
    created = await api.getJson(targetPath, {}, fjRepoSchema, { allowMissing: true });
    copy = await forgejoRefs(credential, tOwner, tName, opts);
    original = await githubRefs(src.gh, `/repos/${subject}`);
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.message === "github_unavailable" ? "github_unavailable" : forgejoErrorCode(error) };
  }
  if (!created || !copy) return { ok: false, error: "copy_not_found" };
  const comparison = compareCopies(original.refs, copy.refs, original.complete && copy.complete);
  if (!comparison.matches) {
    await audit(input.organizationId, input.userId, src.repositoryId, "code.repo_move_checked", `The copy of ${subject} on V19 Code doesn't match GitHub yet`, { mode: input.mode, target: `${tOwner}/${tName}`, comparison }, "blocked");
    return { ok: false, error: "copy_differs", comparison };
  }
  const result: MoveResult = { repository: subject, mode: input.mode, target: plan.target, url: created.html_url, comparison };
  if (input.mode === "rehearsal") {
    await audit(input.organizationId, input.userId, src.repositoryId, "code.repo_move_rehearsed", `Rehearsal copy of ${subject} on V19 Code matches GitHub (${comparison.branches.total} branches, ${comparison.tags.total} tags)`, { target: `${tOwner}/${tName}`, comparison });
    return { ok: true, result };
  }
  if (!input.githubMirrorToken) return { ok: true, result };

  const branch = created.default_branch || "main";
  try {
    await api.write("POST", `${targetPath}/branch_protections`, protectionRequest(branch));
    result.protectedBranch = branch;
    // Register the copy in V19 with the same deploy rules, so the merge check covers it.
    const registered = await prisma.$transaction(async (tx) => {
      const existing = await tx.repository.findFirst({ where: { organizationId: input.organizationId, provider: "forgejo", remoteOwner: tOwner, remoteName: tName }, select: { id: true } });
      const row = existing ?? await tx.repository.create({ data: { organizationId: input.organizationId, provider: "forgejo", remoteOwner: tOwner, remoteName: tName, remoteUrl: created!.html_url, defaultBranch: branch, protectedBranches: [branch] }, select: { id: true } });
      const rules = await tx.branchEnvironmentPolicy.findMany({ where: { organizationId: input.organizationId, repositoryId: src.repositoryId } });
      let copied = 0;
      for (const { id: _id, repositoryId: _repo, createdAt: _c, updatedAt: _u, ...rule } of rules) {
        const done = await tx.branchEnvironmentPolicy.upsert({ where: { repositoryId_environmentId_branchPattern: { repositoryId: row.id, environmentId: rule.environmentId, branchPattern: rule.branchPattern } }, create: { ...rule, repositoryId: row.id }, update: {} });
        if (done) copied += 1;
      }
      return { id: row.id, copied };
    });
    result.registeredRepositoryId = registered.id;
    result.rulesCopied = registered.copied;
    await api.write("POST", `${targetPath}/push_mirrors`, pushMirrorRequest({ githubFullName: subject, githubToken: input.githubMirrorToken }));
    result.pushMirror = true;
  } catch (error) {
    await audit(input.organizationId, input.userId, src.repositoryId, "code.repo_moved", `Moved ${subject} to V19 Code as ${tOwner}/${tName}, but a final step failed`, { ...result, target: `${tOwner}/${tName}`, error: forgejoErrorCode(error) }, "error");
    return { ok: false, error: forgejoErrorCode(error), comparison };
  }
  await audit(input.organizationId, input.userId, src.repositoryId, "code.repo_moved", `Moved ${subject} to V19 Code as ${tOwner}/${tName}: ${comparison.branches.total} branches and ${comparison.tags.total} tags match, ${branch} protected by the merge check, ${result.rulesCopied} deploy rules carried over, GitHub kept as a push-mirror backup`, { target: `${tOwner}/${tName}`, url: result.url, protectedBranch: branch, rulesCopied: result.rulesCopied, pushMirror: true, comparison });
  return { ok: true, result };
}
