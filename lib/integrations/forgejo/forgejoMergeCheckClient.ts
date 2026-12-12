import { UNREADABLE_CONVERSATIONS, type ConversationEvidence } from "./conversationRule";
import { UNREADABLE_DEPLOYMENTS, type DeploymentEvidence } from "./deployRule";
import { combineFileRules, hasFileRules, UNREADABLE_FILES, type ChangedFileFacts, type FileEvidence } from "./fileRules";
import { UNREADABLE_SECRETS, type SecretEvidence } from "./secretRule";
import { combineDependencyPolicies, UNREADABLE_DEPENDENCIES, type DependencyEvidence } from "./dependencyRule";
import { UNREADABLE_FRESHNESS, type FreshnessEvidence } from "./upToDateRule";
import "server-only";

import { z } from "zod";
import { readBoundedGithubBody, withGithubAbort } from "@/lib/connectors/github/boundedGithubRead";
import type { TrialRule } from "./ruleTrials";
import type { ForgejoCredential } from "./forgejoServer";
import { CODE_OWNERS_PATHS, ownersForPath, parseCodeOwners } from "./codeOwners";
import {
  decideMergeCheck,
  MERGE_CHECK_CONTEXT,
  type CodeOwnersEvidence,
  type ContributorEvidence,
  type MergeCheckRule,
  type MergeCheckVerdict,
} from "./mergeCheck";
import { matchesPattern } from "@/lib/releaseops/branchValidationEvaluator";
import type { CommitEvidence, CommitFacts } from "./commitRules";

/**
 * Reads open pull requests on the workspace's Forgejo / Gitea server and
 * writes V19's `v19/merge-check` commit status on each head commit.
 *
 * The only write is that one commit status. It needs a token with
 * repository write access; a read-only token gets `forgejo_status_write_denied`
 * and nothing else changes.
 */

const MAX_PULLS = 50;
/** Code owners are checked on at most this many changed files; beyond it the check says it couldn't verify. */
const MAX_CHANGED_FILES = 300;
const MAX_TEAMS = 20;
/** Commits read for separation of duties; a longer pull request fails closed. */
const MAX_COMMITS = 250;
const PAGE = 50;
/** Tree reads (one folder page each) when the file size rule needs sizes; beyond it the check says it couldn't verify. */
const MAX_TREE_READS = 60;
const TREE_PAGE = 1000;
const READ_LIMIT = 1024 * 1024;
const segment = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/;
const sha = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

const pullSchema = z.object({
  number: z.number().int().positive(),
  title: z.string().max(1024),
  body: z.string().max(262_144).nullish(),
  html_url: z.string().url().max(2048),
  user: z.object({ login: z.string().min(1).max(255), email: z.string().max(320).nullish() }),
  state: z.string().max(40).nullish(),
  head: z.object({ sha: z.string().regex(sha), ref: z.string().max(255).nullish() }),
  base: z.object({ ref: z.string().min(1).max(255) }),
  labels: z.array(z.object({ name: z.string().max(255) })).nullish(),
}).passthrough();

const reviewSchema = z.object({
  user: z.object({ login: z.string().min(1).max(255) }).nullish(),
  state: z.string().max(40),
  commit_id: z.string().max(64).nullish(),
  dismissed: z.boolean().nullish(),
  stale: z.boolean().nullish(),
}).passthrough();

const combinedSchema = z.object({
  statuses: z.array(z.object({
    context: z.string().max(255),
    status: z.string().max(40),
    description: z.string().max(1024).nullish(),
  }).passthrough()).nullish(),
}).passthrough();

const personSchema = z.object({ login: z.string().max(255).nullish() }).passthrough().nullish();
const signatureSchema = z.object({ email: z.string().max(320).nullish() }).passthrough().nullish();
const pullCommitSchema = z.object({
  sha: z.string().max(64),
  author: personSchema,
  committer: personSchema,
  commit: z.object({ author: signatureSchema, committer: signatureSchema, message: z.string().max(100_000).nullish() }).passthrough().nullish(),
  parents: z.array(z.object({ sha: z.string().max(64).nullish() }).passthrough()).max(64).nullish(),
}).passthrough();

/** A commit as the commit rules read it. Without its parents V19 can't tell a merge commit, so it is checked like any other. */
export function commitFacts(row: { sha: string; commit?: { message?: string | null; author?: { email?: string | null } | null; committer?: { email?: string | null } | null } | null; parents?: ReadonlyArray<unknown> | null }): CommitFacts {
  return {
    sha: row.sha,
    message: row.commit?.message ?? "",
    authorEmail: row.commit?.author?.email?.trim().toLowerCase() ?? "",
    committerEmail: row.commit?.committer?.email?.trim().toLowerCase() ?? "",
    merge: (row.parents?.length ?? 0) > 1,
  };
}

const changedFileSchema = z.object({
  filename: z.string().min(1).max(4096),
  status: z.string().max(40).nullish(),
  previous_filename: z.string().max(4096).nullish(),
}).passthrough();
const treeSchema = z.object({
  tree: z.array(z.object({ path: z.string().max(4096), type: z.string().max(40), size: z.number().int().nonnegative().nullish(), sha: z.string().max(64) }).passthrough()).max(TREE_PAGE * 2).nullish(),
  truncated: z.boolean().nullish(),
}).passthrough();
const contentsSchema = z.object({ type: z.string().max(40), encoding: z.string().max(40).nullish(), content: z.string().max(1_500_000).nullish() }).passthrough();
const teamSearchSchema = z.object({ data: z.array(z.object({ id: z.number().int().positive(), name: z.string().max(255) }).passthrough()).max(PAGE).nullish() }).passthrough();
const memberSchema = z.object({ login: z.string().min(1).max(255) }).passthrough();

export interface ForgejoOpenPullRequest {
  number: number;
  title: string;
  body: string;
  htmlUrl: string;
  authorLogin: string;
  /** May be empty or a no-reply address when the author hides their email. */
  authorEmail: string;
  open: boolean;
  headSha: string;
  /** The pull request's own branch name; empty or left out when not known (GitHub repositories have no branch name rule). */
  headBranch?: string;
  targetBranch: string;
  labels: string[];
}

/** Commit authors and committers, with the email addresses on the commits (for approvals given in V19). */
export interface PullContributors extends ContributorEvidence {
  emails: readonly string[];
  /** Each commit's message, emails and whether it is a merge commit, for the commit rules. */
  commits?: readonly CommitFacts[];
}

export interface MergeCheckOutcome {
  number: number;
  headSha: string;
  verdict: MergeCheckVerdict;
  /** posted = new status written; unchanged = same verdict already on the commit. */
  result: "posted" | "unchanged";
  /** The pull request the verdict is for (title, author, target), for follow-up such as asking for approval. */
  pull?: ForgejoOpenPullRequest;
}

export interface ForgejoMergeCheckClientOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export function createForgejoMergeCheckClient(
  credential: ForgejoCredential,
  repository: { owner: string; name: string },
  opts: ForgejoMergeCheckClientOptions = {},
) {
  if (!segment.test(repository.owner) || !segment.test(repository.name)) throw new Error("forgejo_repository_invalid");
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const origin = new URL(credential.baseUrl).origin;
  const repoPath = `/api/v1/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;

  function deadline(): AbortSignal {
    const timer = AbortSignal.timeout(10_000);
    return opts.signal ? AbortSignal.any([opts.signal, timer]) : timer;
  }

  function toPull(row: z.infer<typeof pullSchema>): ForgejoOpenPullRequest {
    return {
      number: row.number,
      title: row.title,
      body: row.body ?? "",
      htmlUrl: row.html_url,
      authorLogin: row.user.login,
      authorEmail: row.user.email ?? "",
      open: (row.state ?? "open") === "open",
      headSha: row.head.sha,
      headBranch: row.head.ref ?? "",
      targetBranch: row.base.ref,
      labels: (row.labels ?? []).map((label) => label.name),
    };
  }

  async function read<T>(path: string, query: Record<string, string>, schema: z.ZodType<T>): Promise<T> {
    const result = await readFrom(`${repoPath}${path}`, query, schema, false);
    if (result === null) throw new Error("forgejo_api_failed");
    return result;
  }

  /** `absolute` paths start at /api/v1; `allowMissing` turns a 404 into null. */
  async function readFrom<T>(fullPath: string, query: Record<string, string>, schema: z.ZodType<T>, allowMissing: boolean): Promise<T | null> {
    const signal = deadline();
    const url = new URL(fullPath, origin);
    url.search = new URLSearchParams(query).toString();
    const response = await withGithubAbort(fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `token ${credential.token}` },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal,
    }), signal);
    if (response.status === 401 || response.status === 403) {
      void response.body?.cancel().catch(() => {});
      throw new Error("forgejo_auth_failed");
    }
    if (allowMissing && response.status === 404) {
      void response.body?.cancel().catch(() => {});
      return null;
    }
    if (response.status !== 200
      || response.headers.get("content-type")?.split(";")[0]?.toLowerCase() !== "application/json") {
      void response.body?.cancel().catch(() => {});
      throw new Error("forgejo_api_failed");
    }
    const bytes = await readBoundedGithubBody(response, signal, READ_LIMIT);
    return schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  }

  return {
    async listOpenPullRequests(): Promise<ForgejoOpenPullRequest[]> {
      const rows = await read("/pulls", { state: "open", limit: String(MAX_PULLS), page: "1", sort: "recentupdate" }, z.array(pullSchema).max(MAX_PULLS));
      return rows.filter((row) => new URL(row.html_url).origin === origin).map(toPull);
    },

    /** Login of the account behind V19's token, or null when the token can't read it. */
    async tokenLogin(): Promise<string | null> {
      try {
        const me = await readFrom("/api/v1/user", {}, memberSchema, true);
        return me ? me.login.toLowerCase() : null;
      } catch {
        return null;
      }
    },

    async getPullRequest(number: number): Promise<ForgejoOpenPullRequest | null> {
      if (!Number.isInteger(number) || number < 1) throw new Error("forgejo_api_failed");
      const row = await readFrom(`${repoPath}/pulls/${number}`, {}, pullSchema, true);
      if (!row || new URL(row.html_url).origin !== origin) return null;
      return toPull(row);
    },

    /** Changed file paths, or null when there are more than V19 checks. */
    async listChangedFiles(number: number): Promise<string[] | null> {
      const files: string[] = [];
      for (let page = 1; ; page += 1) {
        const rows = await read(`/pulls/${number}/files`, { limit: String(PAGE), page: String(page) }, z.array(changedFileSchema).max(PAGE * 2));
        for (const row of rows) if (!files.includes(row.filename)) files.push(row.filename);
        if (files.length > MAX_CHANGED_FILES) return null;
        if (rows.length < PAGE) return files;
      }
    },

    /**
     * Changed files with their status, earlier path and (when `sizes`) their size at
     * the head commit, for the file rules. Sizes come from the head commit's folder
     * trees, one folder at a time (the raw file endpoint has no HEAD). More files or
     * folders than V19 reads, a missing file or a failed read comes back incomplete.
     */
    async listChangedFileFacts(number: number, headSha: string, sizes: boolean): Promise<FileEvidence> {
      if (!sha.test(headSha)) return UNREADABLE_FILES;
      const files: ChangedFileFacts[] = [];
      try {
        for (let page = 1; ; page += 1) {
          const rows = await read(`/pulls/${number}/files`, { limit: String(PAGE), page: String(page) }, z.array(changedFileSchema).max(PAGE * 2));
          for (const row of rows) {
            if (files.some((file) => file.path === row.filename)) continue;
            files.push({ path: row.filename, previousPath: row.previous_filename || null, status: (row.status ?? "modified").toLowerCase(), size: null });
          }
          if (files.length > MAX_CHANGED_FILES) return UNREADABLE_FILES;
          if (rows.length < PAGE) break;
        }
        if (!sizes) return { complete: true, files };
        const trees = new Map<string, Map<string, { type: string; size: number | null; sha: string }>>();
        let reads = 0;
        const entriesOf = async (treeSha: string) => {
          const cached = trees.get(treeSha);
          if (cached) return cached;
          const entries = new Map<string, { type: string; size: number | null; sha: string }>();
          for (let page = 1; page <= 5; page += 1) {
            if (++reads > MAX_TREE_READS) return null;
            const tree = await read(`/git/trees/${treeSha}`, { per_page: String(TREE_PAGE), page: String(page) }, treeSchema);
            for (const entry of tree.tree ?? []) entries.set(entry.path, { type: entry.type, size: entry.size ?? null, sha: entry.sha });
            if (!tree.truncated) { trees.set(treeSha, entries); return entries; }
          }
          return null;
        };
        for (const file of files) {
          if (file.status === "deleted" || file.status === "removed") continue;
          const parts = file.path.replace(/^\/+/, "").split("/");
          let treeSha = headSha;
          let found: { type: string; size: number | null; sha: string } | undefined;
          for (let index = 0; index < parts.length; index += 1) {
            if (!sha.test(treeSha)) return { complete: false, files };
            const entries = await entriesOf(treeSha);
            if (!entries) return { complete: false, files };
            found = entries.get(parts[index]!);
            if (!found) return { complete: false, files };
            if (index < parts.length - 1) {
              if (found.type !== "tree") return { complete: false, files };
              treeSha = found.sha;
            }
          }
          // A submodule has no size of its own; it is a pointer, not a file in this repository.
          if (found?.type === "commit") { file.size = 0; continue; }
          if (!found || found.type !== "blob" || found.size === null) return { complete: false, files };
          file.size = found.size;
        }
        return { complete: true, files };
      } catch (error) {
        if (error instanceof Error && error.message === "forgejo_auth_failed") throw error;
        return { complete: false, files };
      }
    },

    /**
     * Who wrote or committed the pull request's commits: server logins (when the
     * commit email belongs to a server account) and the commit email addresses.
     * More than MAX_COMMITS commits, or a read that fails, comes back incomplete.
     */
    async listCommitContributors(number: number): Promise<PullContributors> {
      const logins = new Set<string>();
      const emails = new Set<string>();
      const commits: CommitFacts[] = [];
      const result = (complete: boolean): PullContributors => ({ complete, logins: [...logins], emails: [...emails], commits });
      let seen = 0;
      for (let page = 1; ; page += 1) {
        let rows: Array<z.infer<typeof pullCommitSchema>>;
        try {
          rows = await read(`/pulls/${number}/commits`, { limit: String(PAGE), page: String(page), stat: "false", verification: "false", files: "false" }, z.array(pullCommitSchema).max(PAGE * 2));
        } catch (error) {
          // A bad token stops the run as everywhere else; any other read failure fails this pull request closed.
          if (error instanceof Error && error.message === "forgejo_auth_failed") throw error;
          return result(false);
        }
        for (const row of rows) {
          for (const person of [row.author, row.committer]) if (person?.login) logins.add(person.login.toLowerCase());
          for (const signature of [row.commit?.author, row.commit?.committer]) {
            const email = signature?.email?.trim().toLowerCase();
            if (email) emails.add(email);
          }
          commits.push(commitFacts(row));
        }
        seen += rows.length;
        if (seen > MAX_COMMITS) return result(false);
        if (rows.length < PAGE) return result(true);
      }
    },

    /** The first CODEOWNERS file on `ref`, in the order Forgejo reads them. */
    async readCodeOwners(ref: string): Promise<{ path: string; text: string; dialect: "forgejo" | "github" } | null> {
      for (const candidate of CODE_OWNERS_PATHS) {
        const file = await readFrom(`${repoPath}/contents/${candidate.path.split("/").map(encodeURIComponent).join("/")}`, { ref }, contentsSchema, true);
        if (!file || file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") continue;
        const text = new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(atob(file.content.replace(/\s+/g, "")), (c) => c.charCodeAt(0)));
        return { path: candidate.path, text, dialect: candidate.dialect };
      }
      return null;
    },

    /** Logins in `org/team`, lower case; null when the team doesn't exist or can't be read. */
    async teamMembers(org: string, team: string): Promise<string[] | null> {
      if (!segment.test(org) || !segment.test(team)) return null;
      const found = await readFrom(`/api/v1/orgs/${encodeURIComponent(org)}/teams/search`, { q: team, limit: String(PAGE) }, teamSearchSchema, true);
      const match = (found?.data ?? []).find((row) => row.name.toLowerCase() === team.toLowerCase());
      if (!match) return null;
      const members: string[] = [];
      for (let page = 1; page <= 10; page += 1) {
        const rows = await readFrom(`/api/v1/teams/${match.id}/members`, { limit: String(PAGE), page: String(page) }, z.array(memberSchema).max(PAGE * 2), true);
        if (!rows) return null;
        for (const row of rows) members.push(row.login.toLowerCase());
        if (rows.length < PAGE) return members;
      }
      return null;
    },

    async listReviews(number: number) {
      const rows = await read(`/pulls/${number}/reviews`, { limit: "50", page: "1" }, z.array(reviewSchema).max(200));
      return rows.flatMap((row) => row.user ? [{
        reviewerLogin: row.user.login,
        state: row.state,
        commitId: row.commit_id ?? null,
        dismissed: Boolean(row.dismissed || row.stale),
      }] : []);
    },

    async readStatuses(headSha: string) {
      if (!sha.test(headSha)) throw new Error("forgejo_api_failed");
      const combined = await read(`/commits/${headSha}/status`, {}, combinedSchema);
      return (combined.statuses ?? []).map((status) => ({
        context: status.context,
        state: status.status,
        description: status.description ?? "",
      }));
    },

    async postStatus(headSha: string, verdict: MergeCheckVerdict, targetUrl: string): Promise<void> {
      if (!sha.test(headSha)) throw new Error("forgejo_api_failed");
      const signal = deadline();
      const response = await withGithubAbort(fetchImpl(new URL(`${repoPath}/statuses/${headSha}`, origin), {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `token ${credential.token}` },
        body: JSON.stringify({ state: verdict.state, context: MERGE_CHECK_CONTEXT, description: verdict.description, target_url: targetUrl }),
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal,
      }), signal);
      void response.body?.cancel().catch(() => {});
      if (response.status === 401) throw new Error("forgejo_auth_failed");
      if (response.status === 403 || response.status === 404) throw new Error("forgejo_status_write_denied");
      if (response.status !== 201 && response.status !== 200) throw new Error("forgejo_api_failed");
    },
  };
}

export type ForgejoMergeCheckClient = ReturnType<typeof createForgejoMergeCheckClient>;

type MergeCheckClientPart = Pick<ForgejoMergeCheckClient, "listOpenPullRequests" | "listReviews" | "readStatuses" | "postStatus">
  & Partial<Pick<ForgejoMergeCheckClient, "listChangedFiles" | "readCodeOwners" | "teamMembers" | "tokenLogin" | "listCommitContributors" | "listChangedFileFacts">>;

/** The pull request plus the email addresses on its commits, for checking approvals given in V19. */
export type PullForApproval = ForgejoOpenPullRequest & { contributorEmails?: readonly string[] };

export interface RunMergeChecksOptions {
  /** Environments whose merge approval was given inside V19 for this pull request's head commit. */
  v19ApprovedEnvironments?: (pull: PullForApproval) => Promise<string[]>;
  /** Exceptions approved inside V19 for this pull request's head commit: environment name → excepted rules. Read only where a rule allows exceptions. */
  v19Exceptions?: (pull: PullForApproval) => Promise<Record<string, TrialRule[]>>;
  /** Review conversations on the pull request, read only when a matching rule requires them resolved. */
  conversations?: (pull: ForgejoOpenPullRequest) => Promise<ConversationEvidence>;
  /** Where the head commit deployed, read only when a matching rule requires deploys before merging. */
  deployments?: (pull: ForgejoOpenPullRequest, targets: readonly string[]) => Promise<DeploymentEvidence>;
  /** Credentials the pull request's commits add, read only when a matching rule blocks secrets. */
  secrets?: (pull: ForgejoOpenPullRequest) => Promise<SecretEvidence>;
  /** The lockfile review at the head commit, read only when a matching rule reviews dependencies, with the combined `dep-*` policy. */
  dependencies?: (pull: ForgejoOpenPullRequest, policy: readonly string[]) => Promise<DependencyEvidence>;
  /** How far the branch is behind its target, read only when a matching rule requires it up to date. */
  freshness?: (pull: ForgejoOpenPullRequest) => Promise<FreshnessEvidence>;
}

/**
 * Reads CODEOWNERS on the target branch and resolves each changed file's owners to
 * user logins. Anything V19 can't read makes the evidence incomplete, so the check
 * fails closed instead of guessing.
 */
export async function collectCodeOwners(
  client: Partial<Pick<ForgejoMergeCheckClient, "listChangedFiles" | "readCodeOwners" | "teamMembers">>,
  pull: Pick<ForgejoOpenPullRequest, "number" | "targetBranch">,
  teamCache: Map<string, string[] | null> = new Map(),
): Promise<CodeOwnersEvidence> {
  const incomplete: CodeOwnersEvidence = { fileFound: true, complete: false, files: [] };
  if (!client.listChangedFiles || !client.readCodeOwners || !client.teamMembers) return incomplete;
  const found = await client.readCodeOwners(pull.targetBranch);
  if (!found) return { fileFound: false, complete: true, files: [] };
  const changed = await client.listChangedFiles(pull.number);
  if (!changed) return incomplete;
  const parsed = parseCodeOwners(found.text, found.dialect);
  const files: Array<{ path: string; owners: string[] }> = [];
  for (const path of changed) {
    const owners: string[] = [];
    for (const owner of ownersForPath(parsed, path)) {
      if (!owner.includes("/")) { if (!owners.includes(owner)) owners.push(owner); continue; }
      if (!teamCache.has(owner)) {
        if (teamCache.size >= MAX_TEAMS) return incomplete;
        const [org, team] = owner.split("/");
        teamCache.set(owner, await client.teamMembers(org, team));
      }
      const members = teamCache.get(owner);
      // A team V19 can't read (or that is empty) could hide an owner: don't guess.
      if (!members || members.length === 0) return incomplete;
      for (const member of members) if (!owners.includes(member)) owners.push(member);
    }
    files.push({ path, owners });
  }
  return { fileFound: true, complete: true, files };
}

/**
 * The merge check verdict for one pull request, computed now without posting it.
 * Used by the merge-check run and by the cockpit's pull request page, so both
 * always agree.
 */
export async function evaluatePull(
  client: MergeCheckClientPart,
  pull: ForgejoOpenPullRequest,
  rules: readonly MergeCheckRule[],
  options: RunMergeChecksOptions & { botLogin?: string | null; teamCache?: Map<string, string[] | null> } = {},
): Promise<{ verdict: MergeCheckVerdict; statuses: Array<{ context: string; state: string; description: string }>; codeOwners: CodeOwnersEvidence | null; contributors: PullContributors | null; conversations: ConversationEvidence | null; files: FileEvidence | null; secrets: SecretEvidence | null; dependencies: DependencyEvidence | null; freshness: FreshnessEvidence | null }> {
  const [allReviews, statuses] = await Promise.all([client.listReviews(pull.number), client.readStatuses(pull.headSha)]);
  const botLogin = options.botLogin ?? null;
  const reviews = botLogin ? allReviews.filter((review) => review.reviewerLogin.toLowerCase() !== botLogin) : allReviews;
  const applying = rules.filter((rule) => matchesPattern(pull.targetBranch, rule.branchPattern));
  const codeOwners = applying.some((rule) => rule.requireCodeOwners) ? await collectCodeOwners(client, pull, options.teamCache ?? new Map()) : null;
  // Separation of duties: nobody who wrote or committed part of the change approves it.
  const contributors = applying.length > 0 && client.listCommitContributors ? await client.listCommitContributors(pull.number) : null;
  const v19ApprovedEnvironments = applying.length > 0 && options.v19ApprovedEnvironments
    ? await options.v19ApprovedEnvironments({ ...pull, contributorEmails: contributors?.emails ?? [] })
    : [];
  // Exceptions only matter where an environment allows them; an unreadable list means none.
  const exceptions = applying.some((rule) => rule.allowExceptions) && options.v19Exceptions
    ? await options.v19Exceptions({ ...pull, contributorEmails: contributors?.emails ?? [] }).catch(() => ({}))
    : {};
  // Without a reader, conversations count as unreadable: the rule never passes by default.
  const conversations = applying.some((rule) => rule.requireResolvedConversations)
    ? options.conversations ? await options.conversations(pull).catch(() => UNREADABLE_CONVERSATIONS) : UNREADABLE_CONVERSATIONS
    : null;
  // Without a reader, deployments count as unreadable too.
  const deployTargets = [...new Set(applying.flatMap((rule) => rule.requiredDeployments ?? []))];
  const deployments = deployTargets.length > 0
    ? options.deployments ? await options.deployments(pull, deployTargets).catch(() => UNREADABLE_DEPLOYMENTS) : UNREADABLE_DEPLOYMENTS
    : null;
  // File rules read the changed files (and their sizes only when a size limit applies); no reader never passes.
  const fileRules = combineFileRules(applying.map((rule) => rule.fileRules ?? { paths: [], extensions: [], maxFileKb: null }));
  const files = hasFileRules(fileRules)
    ? client.listChangedFileFacts ? await client.listChangedFileFacts(pull.number, pull.headSha, fileRules.maxFileKb !== null) : UNREADABLE_FILES
    : null;
  // Secret protection reads every commit's diff; without a reader it never passes.
  const secrets = applying.some((rule) => rule.blockSecrets)
    ? options.secrets ? await options.secrets(pull).catch(() => UNREADABLE_SECRETS) : UNREADABLE_SECRETS
    : null;
  // Dependency review reads the lockfiles at the merge base and head; without a reader it never passes.
  const policies = applying.filter((rule) => Array.isArray(rule.dependencyPolicy)).map((rule) => rule.dependencyPolicy as readonly string[]);
  const dependencies = policies.length > 0
    ? options.dependencies ? await options.dependencies(pull, combineDependencyPolicies(policies)).catch(() => UNREADABLE_DEPENDENCIES) : UNREADABLE_DEPENDENCIES
    : null;
  // Up to date before merging compares the branches; without a reader it never passes.
  const freshness = applying.some((rule) => rule.requireUpToDate)
    ? options.freshness ? await options.freshness(pull).catch(() => UNREADABLE_FRESHNESS) : UNREADABLE_FRESHNESS
    : null;
  const verdict = decideMergeCheck({
    targetBranch: pull.targetBranch,
    headBranch: pull.headBranch,
    headSha: pull.headSha,
    authorLogin: pull.authorLogin,
    title: pull.title,
    body: pull.body,
    labels: pull.labels,
    reviews,
    statuses,
    rules,
    codeOwners,
    contributors,
    v19ApprovedEnvironments,
    exceptions,
    conversations,
    commits: commitEvidenceFrom(contributors),
    deployments,
    files,
    secrets,
    dependencies,
    freshness,
  });
  return { verdict, statuses, codeOwners, contributors, conversations, files, secrets, dependencies, freshness };
}

/** The commits the commit rules read; a reader that doesn't list commits never passes them. */
export function commitEvidenceFrom(contributors: PullContributors | null): CommitEvidence | null {
  if (!contributors) return null;
  return contributors.commits ? { complete: contributors.complete, commits: contributors.commits } : { complete: false, commits: [] };
}

/**
 * Checks every open pull request (up to 50) and writes the verdict when it
 * differs from what V19 last posted on that commit. Stops at the first error.
 */
export async function runMergeChecks(
  client: MergeCheckClientPart,
  rules: readonly MergeCheckRule[],
  targetUrl: string | ((pull: ForgejoOpenPullRequest) => string),
  options: RunMergeChecksOptions = {},
): Promise<MergeCheckOutcome[]> {
  const outcomes: MergeCheckOutcome[] = [];
  const teamCache = new Map<string, string[] | null>();
  // V19's own account posts the status; a review it leaves is never a person's approval.
  const botLogin = client.tokenLogin ? await client.tokenLogin() : null;
  for (const pull of await client.listOpenPullRequests()) {
    const { verdict, statuses } = await evaluatePull(client, pull, rules, { ...options, botLogin, teamCache });
    const current = statuses.find((status) => status.context === MERGE_CHECK_CONTEXT);
    if (current && current.state === verdict.state && current.description === verdict.description) {
      outcomes.push({ number: pull.number, headSha: pull.headSha, verdict, result: "unchanged", pull });
      continue;
    }
    await client.postStatus(pull.headSha, verdict, typeof targetUrl === "function" ? targetUrl(pull) : targetUrl);
    outcomes.push({ number: pull.number, headSha: pull.headSha, verdict, result: "posted", pull });
  }
  return outcomes;
}
