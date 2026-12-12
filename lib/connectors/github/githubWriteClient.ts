/**
 * GitHub write client — branch creation, file commits, pull requests.
 *
 * Mirrors lib/releaseops/githubFetcher.ts's shape: a thin fetch() wrapper,
 * no retry, no pagination — these are single-shot write calls, not sync
 * jobs. Every function takes an already-resolved installation token
 * (lib/connectors/github/githubAppAuth.ts's resolveGithubInstallationToken,
 * scoped to exactly the one repository being written to); this module
 * does no token resolution or tenant/repo-scope checks itself — callers
 * (the API routes) own that.
 *
 * Server-only.
 */

import "server-only";

import { readBoundedGithubBody, withGithubAbort, type GithubReadBudget } from "./boundedGithubRead";
import type { RepoHardeningFacts } from "@/lib/releaseops/repoHardeningGate";
import { jobLogTail } from "./jobLogTail";
import { commitFileCountOk } from "./fileDeletes";
import { commitListDigest, compareDigest, pullDigest, pullListDigest, DIGEST_LIMITS, type CommitSummary as AgentCommitSummary, type CompareDigest, type PullDigest, type PullSummary } from "./repositoryReadDigests";

const GITHUB_API = "https://api.github.com";

export type GithubWriteResult<T> = { ok: true; data: T } | { ok: false; error: string };

export interface GitHubBranchSummary {
  name: string;
  commitSha: string;
  protected: boolean;
}

export interface GitHubRepositoryFileSummary {
  path: string;
  size: number;
}

export async function getRepositoryDefaultBranch(input: {
  owner: string;
  repo: string;
  installationToken: string;
}): Promise<GithubWriteResult<string>> {
  const result = await gh<{ default_branch?: unknown }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`,
    input.installationToken,
  );
  if (!result.ok) return result;
  return typeof result.data.default_branch === "string" && result.data.default_branch.length > 0
    ? { ok: true, data: result.data.default_branch }
    : { ok: false, error: "github_default_branch_unavailable" };
}

/** Bounded filenames at an explicit ref. Entries are not a claim of workflow_dispatch support. */
export async function listWorkflowFiles(input: {
  owner: string; repo: string; ref: string; installationToken: string; signal: AbortSignal;
}): Promise<GithubWriteResult<Array<{ name: string; path: string; blobSha: string }>>> {
  const unavailable = { ok: false as const, error: "github_workflow_catalogue_unavailable" };
  const repositoryPart = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
  if (!repositoryPart.test(input.owner) || !repositoryPart.test(input.repo) || !input.ref || input.ref.length > 240 || /[\0\r\n]/.test(input.ref)) return unavailable;
  const result = await gh<unknown>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/contents/.github/workflows?ref=${encodeURIComponent(input.ref)}`,
    input.installationToken, { bounded: { signal: input.signal, maxBytes: 256 * 1024 } },
  );
  if (!result.ok || !Array.isArray(result.data) || result.data.length > 200) return unavailable;
  const files: Array<{ name: string; path: string; blobSha: string }> = [];
  const seen = new Set<string>();
  for (const raw of result.data) {
    if (!raw || typeof raw !== "object" || typeof raw.name !== "string") return unavailable;
    if (!/\.ya?ml$/.test(raw.name)) continue;
    if (!/^[A-Za-z0-9_][A-Za-z0-9_. -]{0,150}\.ya?ml$/.test(raw.name) || raw.type !== "file" || raw.path !== `.github/workflows/${raw.name}` || typeof raw.sha !== "string" || !/^[a-f0-9]{40}$/.test(raw.sha) || seen.has(raw.name)) return unavailable;
    seen.add(raw.name);
    files.push({ name: raw.name, path: raw.path, blobSha: raw.sha });
  }
  files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { ok: true, data: files };
}

export function isSafeRepositoryPath(path: string): boolean {
  if (!path || path.length > 1024 || path.startsWith("/") || path.includes("\0")) return false;
  const segments = path.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

async function gh<T>(
  path: string,
  token: string,
  init: { beforeWrite?: () => Promise<void>; beforeFetch?:()=>void; signal?:AbortSignal; method?: string; body?: unknown; apiVersion?: string; bounded?: { signal: AbortSignal; maxBytes: number; budget?: GithubReadBudget } } = {},
): Promise<GithubWriteResult<T>> {
  // A lost write response cannot establish whether GitHub applied the change.
  // Keep the one-shot action consumed; callers must reconcile before a new proposal.
  const isWrite = init.method !== undefined && !["GET", "HEAD"].includes(init.method.toUpperCase());
  let writeDispatched = false;
  try {
    if (init.bounded) {
      const bytes = await boundedRead(`${GITHUB_API}${path}`, {
        Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": init.apiVersion ?? "2022-11-28",
      }, init.bounded.signal, init.bounded.maxBytes, init.bounded.budget);
      return { ok: true, data: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as T };
    }
    if (isWrite) {
      if (typeof init.beforeWrite !== "function") throw Error("invalid_write_authority");
      await init.beforeWrite();
    }
    const requestInit = {
      ...(init.signal?{signal:init.signal}:{}),
      method: init.method ?? "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": init.apiVersion ?? "2022-11-28",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    };
    if(isWrite&&init.signal)init.signal.throwIfAborted();
    if(isWrite&&init.beforeFetch!==undefined){if(typeof init.beforeFetch!=='function'||init.beforeFetch()!==undefined)throw Error('invalid_write_freshness')}
    writeDispatched=isWrite;
    const pending=fetch(`${GITHUB_API}${path}`,requestInit);
    void pending.catch(()=>{});
    const response=init.signal?await withGithubAbort(pending,init.signal):await pending;
    init.signal?.throwIfAborted();
    if (!response.ok) {
      if (isWrite && (response.status === 408 || response.status >= 500)) return { ok: false, error: "action_outcome_unknown" };
      const pendingText=response.text();
      void pendingText.catch(()=>{});
      const text = await (init.signal?withGithubAbort(pendingText,init.signal):pendingText).catch(() => "");
      init.signal?.throwIfAborted();
      return { ok: false, error: `github_${response.status}: ${text.slice(0, 300)}` };
    }
    const pendingBody=response.json();
    void pendingBody.catch(()=>{});
    const data = (await (init.signal?withGithubAbort(pendingBody,init.signal):pendingBody).catch(() => ({}))) as T;
    init.signal?.throwIfAborted();
    return { ok: true, data };
  } catch (error) {
    if (init.bounded) return { ok: false, error: "github_provenance_read_unavailable" };
    if (isWrite) return { ok: false, error: writeDispatched ? "action_outcome_unknown" : "github_write_authority_unavailable" };
    return { ok: false, error: error instanceof Error ? error.message : "network_error" };
  }
}

/** Shared bounded transport for the new GET-only reader. Legacy gh defaults stay unchanged. */
async function boundedRead(url: string, headers: Record<string, string>, parentSignal: AbortSignal, maxBytes: number, budget?: GithubReadBudget): Promise<Uint8Array> {
  parentSignal.throwIfAborted();
  if (budget && (!Number.isSafeInteger(budget.remainingBytes) || budget.remainingBytes < 1)) throw new Error("read_budget_exhausted");
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(8_000)]);
  const response = await withGithubAbort(fetch(url, {
    method: "GET", headers, signal, credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
  }), signal);
  return readBoundedGithubBody(response, signal, maxBytes, budget);
}

export type GithubProvenanceResource = { kind: "repository" }
  | { kind: "run"; runId: string; attempt?: number }
  | { kind: "workflow"; workflowPath: string; commitSha: string }
  | { kind: "attestations"; subjectSha256: string };

/** Exact server-constructed resources only; no arbitrary API path or token fallback. */
export async function readGithubProvenanceResource(input: {
  owner: string; repo: string; installationToken: string; signal: AbortSignal; resource: GithubProvenanceResource; budget?: GithubReadBudget;
}): Promise<GithubWriteResult<unknown>> {
  const name = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
  if (!name.test(input.owner) || !name.test(input.repo) || !input.installationToken) return { ok: false, error: "github_provenance_read_unavailable" };
  let path = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const r = input.resource;
  if (r.kind === "run") {
    if (!/^[1-9]\d{0,31}$/.test(r.runId) || (r.attempt !== undefined && (!Number.isSafeInteger(r.attempt) || r.attempt < 1))) return { ok: false, error: "github_provenance_read_unavailable" };
    path += `/actions/runs/${r.runId}${r.attempt === undefined ? "" : `/attempts/${r.attempt}`}`;
  } else if (r.kind === "workflow") {
    if (!/^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/.test(r.workflowPath) || !/^[a-f0-9]{40}$/.test(r.commitSha)) return { ok: false, error: "github_provenance_read_unavailable" };
    path += `/contents/${r.workflowPath}?ref=${r.commitSha}`;
  } else if (r.kind === "attestations") {
    if (!/^[a-f0-9]{64}$/.test(r.subjectSha256)) return { ok: false, error: "github_provenance_read_unavailable" };
    path += `/attestations/${encodeURIComponent(`sha256:${r.subjectSha256}`)}?per_page=5`;
  } else if (r.kind !== "repository") return { ok: false, error: "github_provenance_read_unavailable" };
  return gh(path, input.installationToken, { apiVersion: "2026-03-10", bounded: { signal: input.signal, maxBytes: 256 * 1024, budget: input.budget } });
}

/** Terraform producer source reads: immutable commit/tree/file selectors only.
 * No branch resolution, archive, caller URL, write or unbounded legacy fetch. */
export type GithubTerraformSourceResource = {kind:"commit";sha:string}|{kind:"tree";sha:string}|{kind:"file";path:string;commitSha:string};
export async function readGithubTerraformSource(input:{owner:string;repo:string;installationToken:string;signal:AbortSignal;resource:GithubTerraformSourceResource;budget:GithubReadBudget}):Promise<GithubWriteResult<unknown>> {
 const unavailable:GithubWriteResult<unknown>={ok:false,error:"github_terraform_source_unavailable"};
 const name=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
 if(!name.test(input.owner)||!name.test(input.repo)||!input.installationToken)return unavailable;
 const r=input.resource;if(!r||typeof r!=="object")return unavailable;
 const keys=Object.keys(r),expected=r.kind==="file"?["kind","path","commitSha"]:["kind","sha"];
 if(keys.length!==expected.length||!expected.every(k=>Object.hasOwn(r,k)))return unavailable;
 let path=`/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
 if(r.kind==="file"){
  if(!isSafeRepositoryPath(r.path)||!/^[A-Za-z0-9_.\/-]{1,512}$/.test(r.path)||!/^[a-f0-9]{40}$/.test(r.commitSha))return unavailable;
  path+=`/contents/${r.path.split("/").map(encodeURIComponent).join("/")}?ref=${r.commitSha}`;
 }else if(r.kind==="commit"||r.kind==="tree"){
  if(!/^[a-f0-9]{40}$/.test(r.sha))return unavailable;
  path+=`/git/${r.kind==="commit"?"commits":"trees"}/${r.sha}${r.kind==="tree"?"?recursive=1":""}`;
 }else return unavailable;
 return gh(path,input.installationToken,{apiVersion:"2026-03-10",bounded:{signal:input.signal,maxBytes:256*1024,budget:input.budget}});
}

export interface GithubBundleDownloadRule { origin: string; pathPrefix: string }

/** API-returned URL plus server-reviewed origin/path policy; never accepts public caller URLs. */
export async function readGithubProvenanceBundle(input: { url: string; policy: readonly GithubBundleDownloadRule[]; signal: AbortSignal; budget?: GithubReadBudget }): Promise<GithubWriteResult<Uint8Array>> {
  try {
    const url = new URL(input.url);
    if (input.url.length > 8192 || url.protocol !== "https:" || url.username || url.password || url.hash || (url.port && url.port !== "443")
      || !input.policy.length || input.policy.length > 8 || !input.policy.some(rule => {
        const origin = new URL(rule.origin);
        return origin.origin === rule.origin && origin.protocol === "https:" && !origin.username && !origin.password && !origin.port
          && origin.hostname !== "localhost" && !/^[\d.]+$/.test(origin.hostname) && !origin.hostname.includes(":")
          && /^\/attestations\/[1-9]\d*\/$/.test(rule.pathPrefix) && url.origin === origin.origin && url.pathname.startsWith(rule.pathPrefix)
          && !/%(?:2f|2e|5c)/i.test(url.pathname);
      })) return { ok: false, error: "github_bundle_download_unavailable" };
    return { ok: true, data: await boundedRead(url.href, { Accept: "application/json" }, input.signal, 1024 * 1024, input.budget) };
  } catch { return { ok: false, error: "github_bundle_download_unavailable" }; }
}

/** Lists branches visible through an already repository-scoped installation token. */
export async function listBranches(input: {
  owner: string;
  repo: string;
  installationToken: string;
}): Promise<GithubWriteResult<GitHubBranchSummary[]>> {
  const branches: GitHubBranchSummary[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const result = await gh<Array<{ name?: unknown; protected?: unknown; commit?: { sha?: unknown } }>>(
      `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/branches?per_page=100&page=${page}`,
      input.installationToken,
    );
    if (!result.ok) return result;
    branches.push(...result.data.flatMap((branch) => {
      if (typeof branch.name !== "string" || typeof branch.commit?.sha !== "string" || typeof branch.protected !== "boolean") return [];
      return [{ name: branch.name, commitSha: branch.commit.sha, protected: branch.protected }];
    }));
    if (result.data.length < 100) break;
  }
  return { ok: true, data: branches };
}

/**
 * Lists files for one branch without cloning the repository. GitHub can mark a
 * recursive tree response as truncated; callers must surface that state rather
 * than implying the returned list is complete.
 */
export async function listRepositoryFiles(input: {
  owner: string;
  repo: string;
  branch: string;
  installationToken: string;
}): Promise<GithubWriteResult<{ files: GitHubRepositoryFileSummary[]; truncated: boolean }>> {
  if (!input.branch || input.branch.length > 240 || /[\0\r\n]/.test(input.branch)) {
    return { ok: false, error: "invalid_branch_name" };
  }
  const basePath = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const reference = await gh<{ object?: { type?: unknown; sha?: unknown } }>(
    `${basePath}/git/ref/heads/${encodeURIComponent(input.branch)}`,
    input.installationToken,
  );
  if (!reference.ok || reference.data.object?.type !== "commit" || typeof reference.data.object.sha !== "string") {
    return { ok: false, error: reference.ok ? "github_branch_commit_unavailable" : reference.error };
  }
  const commit = await gh<{ tree?: { sha?: unknown } }>(
    `${basePath}/git/commits/${encodeURIComponent(reference.data.object.sha)}`,
    input.installationToken,
  );
  if (!commit.ok || typeof commit.data.tree?.sha !== "string") {
    return { ok: false, error: commit.ok ? "github_tree_unavailable" : commit.error };
  }
  const tree = await gh<{ truncated?: unknown; tree?: unknown }>(
    `${basePath}/git/trees/${encodeURIComponent(commit.data.tree.sha)}?recursive=1`,
    input.installationToken,
  );
  if (!tree.ok) return tree;
  const entries = Array.isArray(tree.data.tree) ? tree.data.tree as Array<Record<string, unknown>> : [];
  const files = entries.flatMap((entry) => {
    if (entry.type !== "blob" || typeof entry.path !== "string" || !isSafeRepositoryPath(entry.path)) return [];
    const size = typeof entry.size === "number" && Number.isSafeInteger(entry.size) && entry.size >= 0 ? entry.size : 0;
    return [{ path: entry.path, size }];
  }).sort((left, right) => left.path.localeCompare(right.path));
  return { ok: true, data: { files, truncated: tree.data.truncated === true } };
}

export interface GetFileInput {
  owner: string;
  repo: string;
  branch: string;
  path: string;
  installationToken: string;
  /** Optional bounded read for metadata endpoints; legacy callers retain their existing transport. */
  read?: { signal: AbortSignal; maxBytes: number };
}

/** Reads one UTF-8 text file through the same tenant-scoped installation token. */
export async function getFile(input: GetFileInput): Promise<GithubWriteResult<{ path: string; sha: string; content: string; htmlUrl: string }>> {
  if (!isSafeRepositoryPath(input.path)) return { ok: false, error: "invalid_repository_path" };
  const encodedPath = input.path.split("/").map(encodeURIComponent).join("/");
  const result = await gh<{ type: string; path: string; sha: string; content: string; encoding: string; html_url: string }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(input.branch)}`,
    input.installationToken,
    input.read ? { bounded: input.read } : {},
  );
  if (!result.ok) return result;
  if (result.data.type !== "file" || result.data.encoding !== "base64") return { ok: false, error: "github_path_is_not_a_text_file" };
  const bytes = Buffer.from(result.data.content.replaceAll("\n", ""), "base64");
  if (bytes.byteLength > 100_000) return { ok: false, error: "github_file_too_large" };
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: "github_file_is_not_utf8_text" };
  }
  return { ok: true, data: { path: result.data.path, sha: result.data.sha, content, htmlUrl: result.data.html_url } };
}

interface GithubMutationAuthority { /** Trusted server-only current authority. Never from serialized request/model data. */ beforeWrite: () => Promise<void> }

export interface CreateBranchInput extends GithubMutationAuthority {
  beforeFetch?:()=>void;
  signal?:AbortSignal;
  owner: string;
  repo: string;
  baseBranch: string;
  newBranchName: string;
  installationToken: string;
  /** Proposal-time immutable source; omitted only by existing non-Agent callers. */
  expectedBaseSha?: string;
}

/** Creates a new branch ref pointing at the current tip of `baseBranch`. */
export async function createBranch(input: CreateBranchInput): Promise<GithubWriteResult<{ ref: string; sha: string }>> {
  if(typeof input.beforeWrite!=="function")return{ok:false,error:"github_write_authority_unavailable"};
  if (input.expectedBaseSha !== undefined && !/^[a-f0-9]{40}$/.test(input.expectedBaseSha)) return { ok: false, error: "invalid_reviewed_branch_source" };
  const base = await gh<{ object: { sha: string } }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/git/ref/heads/${encodeURIComponent(input.baseBranch)}`,
    input.installationToken,
    {signal:input.signal},
  );
  if (!base.ok) return { ok: false, error: `base_branch_not_found: ${base.error}` };

  if (input.expectedBaseSha !== undefined && base.data.object.sha !== input.expectedBaseSha) return { ok: false, error: "branch_source_changed" };
  const reviewedSha = input.expectedBaseSha ?? base.data.object.sha;
  const created = await gh<{ ref: string; object: { sha: string } }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/git/refs`,
    input.installationToken,
    { method: "POST", beforeWrite: input.beforeWrite, beforeFetch:input.beforeFetch, signal:input.signal, body: { ref: `refs/heads/${input.newBranchName}`, sha: reviewedSha } },
  );
  if (!created.ok) return { ok: false, error: created.error };
  return { ok: true, data: { ref: created.data.ref, sha: created.data.object.sha } };
}

export interface CommitFileInput extends GithubMutationAuthority {
  beforeFetch?:()=>void;
  signal?:AbortSignal;
  owner: string;
  repo: string;
  branch: string;
  path: string;
  content: string;
  message: string;
  installationToken: string;
  /** Undefined keeps backwards compatibility; null means the file must not exist. */
  expectedSha?: string | null;
}

/** Creates or updates a single file on `branch` via the Contents API. */
/**
 * `sha` is the new FILE (blob) id, which is what a later edit of the same file must quote. The id of
 * the commit that carries it is `commitSha`: name that one when telling a person which commit was made.
 */
export async function commitFile(input: CommitFileInput): Promise<GithubWriteResult<{ sha: string; fileSha: string; commitSha?: string; commitUrl?: string; htmlUrl: string }>> {
  if(typeof input.beforeWrite!=="function")return{ok:false,error:"github_write_authority_unavailable"};
  if (!isSafeRepositoryPath(input.path)) return { ok: false, error: "invalid_repository_path" };
  if (Buffer.byteLength(input.content, "utf8") > 200_000) return { ok: false, error: "github_file_too_large" };
  const encodedPath = input.path.split("/").map(encodeURIComponent).join("/");
  const existing = await gh<{ sha: string }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(input.branch)}`,
    input.installationToken,
    {signal:input.signal},
  );
  if (input.expectedSha !== undefined) {
    if (input.expectedSha === null) {
      if (existing.ok) return { ok: false, error: "github_file_changed_since_proposal" };
      if (!existing.error.startsWith("github_404:")) return { ok: false, error: `github_file_state_unavailable: ${existing.error}` };
    } else if (!existing.ok || existing.data.sha !== input.expectedSha) {
      return { ok: false, error: "github_file_changed_since_proposal" };
    }
  }
  const body: { message: string; content: string; branch: string; sha?: string } = {
    message: input.message,
    content: Buffer.from(input.content, "utf8").toString("base64"),
    branch: input.branch,
  };
  // existing.ok means the file is already there — the Contents API requires
  // its current blob sha to update it, otherwise it refuses with a conflict.
  if (existing.ok) body.sha = existing.data.sha;

  const result = await gh<{ content: { sha: string; html_url: string }; commit?: { sha?: unknown; html_url?: unknown } }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/contents/${encodedPath}`,
    input.installationToken,
    { method: "PUT", beforeWrite: input.beforeWrite, beforeFetch:input.beforeFetch, signal:input.signal, body },
  );
  if (!result.ok) return { ok: false, error: result.error };
  const commit = result.data.commit;
  const commitSha = typeof commit?.sha === "string" && /^[a-f0-9]{40}$/.test(commit.sha) ? commit.sha : undefined;
  return { ok: true, data: {
    sha: result.data.content.sha,
    fileSha: result.data.content.sha,
    ...(commitSha ? { commitSha } : {}),
    ...(commitSha && typeof commit?.html_url === "string" && commit.html_url.startsWith("https://github.com/") ? { commitUrl: commit.html_url } : {}),
    htmlUrl: result.data.content.html_url,
  } };
}

export interface GithubMultiEffect {index:number;method:'POST'|'PATCH';path:string;body:unknown}
export interface GithubMultifileLifecycle {initialize(base:{parentSha:string;treeSha:string}):Promise<void>;beforeEffect(effect:GithubMultiEffect):Promise<{beforeFetch():void;recordReceipt(sha:string):Promise<void>}>;complete():Promise<void>}
export interface CommitFilesInput extends GithubMutationAuthority {
  signal?:AbortSignal;
  lifecycle?:GithubMultifileLifecycle;
  owner: string;
  repo: string;
  branch: string;
  /** `delete: true` removes an existing file (content must be ""); a rename is a delete plus an add. */
  files: Array<{ path: string; content: string; expectedSha: string | null; delete?: boolean }>;
  message: string;
  installationToken: string;
}

/** Creates one atomic Git commit containing multiple reviewed UTF-8 files, and deletes of reviewed files. */
export async function commitFiles(input: CommitFilesInput): Promise<GithubWriteResult<{ sha: string; htmlUrl: string; fileCount: number }>> {
  if(typeof input.beforeWrite!=="function")return{ok:false,error:"github_write_authority_unavailable"};
  if (!input.branch || input.branch.length > 240 || /[\0\r\n]/.test(input.branch)) return { ok: false, error: "invalid_branch_name" };
  if (!input.message.trim() || !commitFileCountOk(input.files)) return { ok: false, error: "invalid_multi_file_commit" };
  if (input.files.some((file) => file.delete === true && (file.expectedSha === null || file.content !== ""))) return { ok: false, error: "invalid_multi_file_commit" };
  const paths = new Set<string>();
  let totalBytes = 0;
  for (const file of input.files) {
    if (!isSafeRepositoryPath(file.path) || paths.has(file.path)) return { ok: false, error: "invalid_repository_path" };
    paths.add(file.path);
    totalBytes += Buffer.byteLength(file.content, "utf8");
  }
  if (totalBytes > 1_000_000) return { ok: false, error: "github_commit_too_large" };

  const basePath = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const reference = await gh<{ object?: { type?: unknown; sha?: unknown } }>(
    `${basePath}/git/ref/heads/${encodeURIComponent(input.branch)}`,
    input.installationToken,
    {signal:input.signal},
  );
  if (!reference.ok || reference.data.object?.type !== "commit" || typeof reference.data.object.sha !== "string") {
    return { ok: false, error: reference.ok ? "github_branch_commit_unavailable" : reference.error };
  }
  const parentSha = reference.data.object.sha;
  const parent = await gh<{ tree?: { sha?: unknown } }>(`${basePath}/git/commits/${encodeURIComponent(parentSha)}`, input.installationToken,{signal:input.signal});
  if (!parent.ok || typeof parent.data.tree?.sha !== "string") return { ok: false, error: parent.ok ? "github_tree_unavailable" : parent.error };

  for (const file of input.files) {
    // Validate exactly the tree used below. A moving branch must not supply
    // evidence for files in a different captured parent commit.
    const current = await getFile({ owner: input.owner, repo: input.repo, branch: parentSha, path: file.path, installationToken: input.installationToken,...(input.signal?{read:{signal:input.signal,maxBytes:300000}}:{}) });
    if (file.expectedSha === null) {
      if (current.ok || !current.error.startsWith("github_404:")) return { ok: false, error: "github_file_changed_since_proposal" };
    } else if (!current.ok || current.data.sha !== file.expectedSha) {
      return { ok: false, error: "github_file_changed_since_proposal" };
    }
  }

  if(input.lifecycle){
    if(!/^[a-f0-9]{40}$/.test(parentSha)||!/^[a-f0-9]{40}$/.test(parent.data.tree.sha))return {ok:false,error:"github_execution_base_unavailable"};
    await input.lifecycle.initialize({parentSha,treeSha:parent.data.tree.sha});
  }
  let effectIndex=0;
  const effect=async<T>(path:string,method:'POST'|'PATCH',body:unknown):Promise<GithubWriteResult<T>>=>{
    if(!input.lifecycle)return gh<T>(path,input.installationToken,{method,beforeWrite:input.beforeWrite,body,signal:input.signal});
    await input.beforeWrite();input.signal?.throwIfAborted();
    const hooks=await input.lifecycle.beforeEffect({index:effectIndex++,method,path,body});
    const result=await gh<T>(path,input.installationToken,{method,beforeWrite:async()=>{},beforeFetch:hooks.beforeFetch,signal:input.signal,body});
    if(!result.ok)return result;
    const value=result.data as {sha?:unknown;ref?:unknown;object?:{sha?:unknown}};
    const receipt=method==='PATCH'?value.object?.sha:value.sha;
    if(typeof receipt!=='string'||!/^[a-f0-9]{40}$/.test(receipt)||method==='PATCH'&&(value.ref!==`refs/heads/${input.branch}`||receipt!==(body as {sha:string}).sha))return {ok:false,error:"action_outcome_unknown"};
    await hooks.recordReceipt(receipt);return result;
  };
  let wroteObject = false;
  const writeFailure = (error:string) => ({ok:false as const,error:wroteObject && error==="github_write_authority_unavailable"?"action_outcome_unknown":error});
  const treeEntries: Array<{ path: string; mode: "100644"; type: "blob"; sha: string | null }> = [];
  for (const file of input.files) {
    // A null sha removes the path from the tree; existence was checked against the parent above.
    if (file.delete === true) { treeEntries.push({ path: file.path, mode: "100644", type: "blob", sha: null }); continue; }
    const blob = await effect<{ sha?: unknown }>(`${basePath}/git/blobs`, "POST", { content: Buffer.from(file.content, "utf8").toString("base64"), encoding: "base64" });
    if (!blob.ok || typeof blob.data.sha !== "string") return writeFailure(blob.ok ? "github_blob_unavailable" : blob.error);
    wroteObject = true;
    treeEntries.push({ path: file.path, mode: "100644", type: "blob", sha: blob.data.sha });
  }
  const tree = await effect<{ sha?: unknown }>(`${basePath}/git/trees`, "POST", { base_tree: parent.data.tree.sha, tree: treeEntries });
  if (!tree.ok || typeof tree.data.sha !== "string") return writeFailure(tree.ok ? "github_tree_create_failed" : tree.error);
  const commit = await effect<{ sha?: unknown; html_url?: unknown }>(`${basePath}/git/commits`, "POST", { message: input.message, tree: tree.data.sha, parents: [parentSha] });
  if (!commit.ok || typeof commit.data.sha !== "string") return writeFailure(commit.ok ? "github_commit_create_failed" : commit.error);
  const updated = await effect<unknown>(`${basePath}/git/refs/heads/${encodeURIComponent(input.branch)}`, "PATCH", { sha: commit.data.sha, force: false });
  if (!updated.ok) return writeFailure(updated.error);
  await input.lifecycle?.complete();
  return {
    ok: true,
    data: {
      sha: commit.data.sha,
      htmlUrl: typeof commit.data.html_url === "string" ? commit.data.html_url : `https://github.com/${input.owner}/${input.repo}/commit/${commit.data.sha}`,
      fileCount: input.files.length,
    },
  };
}

export interface CreatePullRequestInput extends GithubMutationAuthority {
  beforeFetch?:()=>void;
  signal?:AbortSignal;
  owner: string;
  repo: string;
  head: string;
  base: string;
  title: string;
  body?: string;
  installationToken: string;
  /** Reviewed pair is checked before POST and against its creation response. */
  expectedHeadSha?: string;
  expectedBaseSha?: string;
}

export async function createPullRequest(
  input: CreatePullRequestInput,
): Promise<GithubWriteResult<{ number: number; htmlUrl: string }>> {
  if(typeof input.beforeWrite!=="function")return{ok:false,error:"github_write_authority_unavailable"};
  const reviewed = input.expectedHeadSha !== undefined || input.expectedBaseSha !== undefined;
  if (reviewed) {
    if (typeof input.expectedHeadSha !== "string" || typeof input.expectedBaseSha !== "string" || !/^[a-f0-9]{40}$/.test(input.expectedHeadSha) || !/^[a-f0-9]{40}$/.test(input.expectedBaseSha)) return { ok: false, error: "invalid_reviewed_pull_request_source" };
    const head = await resolveGitReference({ owner: input.owner, repo: input.repo, ref: input.head, kind: "branch", signal:input.signal, installationToken: input.installationToken });
    const base = await resolveGitReference({ owner: input.owner, repo: input.repo, ref: input.base, kind: "branch", signal:input.signal, installationToken: input.installationToken });
    if (!head.ok || !base.ok || head.data.commitSha !== input.expectedHeadSha || base.data.commitSha !== input.expectedBaseSha) return { ok: false, error: "pull_request_source_changed" };
  }
  // GitHub creation accepts symbolic refs, not an atomic SHA precondition.
  // Ref movement after these reads can only be reconciled from the response;
  // a mismatch remains consumed/unknown in the caller, never retried here.
  const result = await gh<{ number: number; html_url: string; head?: {ref?:string;sha?:string;repo?:{full_name?:string}}; base?: {ref?:string;sha?:string;repo?:{full_name?:string}} }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/pulls`,
    input.installationToken,
    { method: "POST", beforeWrite: input.beforeWrite, beforeFetch:input.beforeFetch, signal:input.signal, body: { title: input.title, head: input.head, base: input.base, body: input.body ?? "" } },
  );
  if (!result.ok) return { ok: false, error: (result.error === "action_outcome_unknown" || result.error === "github_write_authority_unavailable") ? result.error : `pull_request_create_failed: ${result.error}` };
  if (!result.data || !Number.isSafeInteger(result.data.number) || result.data.number < 1 || typeof result.data.html_url !== "string" || !result.data.html_url) {
    return { ok: false, error: "action_outcome_unknown" };
  }
  if (reviewed) {
    const repository = `${input.owner}/${input.repo}`.toLowerCase();
    if (typeof result.data.head?.repo?.full_name !== "string" || typeof result.data.base?.repo?.full_name !== "string" || result.data.head?.ref !== input.head || result.data.base?.ref !== input.base || result.data.head?.sha !== input.expectedHeadSha || result.data.base?.sha !== input.expectedBaseSha || result.data.head?.repo?.full_name?.toLowerCase() !== repository || result.data.base?.repo?.full_name?.toLowerCase() !== repository) return { ok: false, error: "action_outcome_unknown" };
  }
  return { ok: true, data: { number: result.data.number, htmlUrl: result.data.html_url } };
}

export type PullRequestForMerge = { number: number; state: "open" | "closed"; merged: boolean; draft: boolean; headSha: string; headRef: string; headRepository: string; baseRef: string; title: string; htmlUrl: string };

/** Read-only: the facts a governed merge needs about one pull request. */
export async function getPullRequestForMerge(input: { owner: string; repo: string; pullRequestNumber: number; installationToken: string; signal?: AbortSignal }): Promise<GithubWriteResult<PullRequestForMerge>> {
  if (!Number.isSafeInteger(input.pullRequestNumber) || input.pullRequestNumber < 1) return { ok: false, error: "invalid_pull_request_number" };
  const result = await gh<{ number?: number; state?: string; merged?: boolean; draft?: boolean; title?: string; html_url?: string; head?: { ref?: string; sha?: string; repo?: { full_name?: string } | null }; base?: { ref?: string } }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/pulls/${input.pullRequestNumber}`,
    input.installationToken,
    { signal: input.signal },
  );
  if (!result.ok) return { ok: false, error: result.error.startsWith("github_404") ? "pull_request_not_found" : result.error };
  const d = result.data;
  if (typeof d?.head?.sha !== "string" || !/^[a-f0-9]{40}$/.test(d.head.sha) || typeof d.base?.ref !== "string" || (d.state !== "open" && d.state !== "closed")) return { ok: false, error: "pull_request_unavailable" };
  return { ok: true, data: { number: input.pullRequestNumber, state: d.state, merged: d.merged === true, draft: d.draft === true, headSha: d.head.sha, headRef: d.head.ref ?? "", headRepository: d.head.repo?.full_name ?? "", baseRef: d.base.ref, title: typeof d.title === "string" ? d.title : "", htmlUrl: typeof d.html_url === "string" ? d.html_url : "" } };
}

/**
 * Merges a pull request only if its head is still exactly the approved commit
 * (GitHub's `sha` precondition refuses the merge when the head moved).
 */
export async function mergePullRequest(input: { owner: string; repo: string; pullRequestNumber: number; expectedHeadSha: string; method: "merge" | "squash" | "rebase"; installationToken: string; beforeWrite: () => Promise<void>; signal?: AbortSignal }): Promise<GithubWriteResult<{ sha: string }>> {
  if (typeof input.beforeWrite !== "function") return { ok: false, error: "github_write_authority_unavailable" };
  if (!/^[a-f0-9]{40}$/.test(input.expectedHeadSha) || !Number.isSafeInteger(input.pullRequestNumber) || input.pullRequestNumber < 1) return { ok: false, error: "invalid_merge_request" };
  if (!["merge", "squash", "rebase"].includes(input.method)) return { ok: false, error: "invalid_merge_method" };
  const result = await gh<{ merged?: boolean; sha?: string }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/pulls/${input.pullRequestNumber}/merge`,
    input.installationToken,
    { method: "PUT", beforeWrite: input.beforeWrite, signal: input.signal, body: { sha: input.expectedHeadSha, merge_method: input.method } },
  );
  if (!result.ok) {
    if (result.error === "action_outcome_unknown" || result.error === "github_write_authority_unavailable") return { ok: false, error: result.error };
    if (result.error.startsWith("github_409")) return { ok: false, error: "pull_request_head_changed" };
    if (result.error.startsWith("github_405")) return { ok: false, error: `pull_request_not_mergeable: ${result.error.slice(11, 200)}` };
    return { ok: false, error: `pull_request_merge_failed: ${result.error}` };
  }
  if (result.data?.merged !== true || typeof result.data.sha !== "string" || !/^[a-f0-9]{40}$/.test(result.data.sha)) return { ok: false, error: "action_outcome_unknown" };
  return { ok: true, data: { sha: result.data.sha } };
}

export type GitReferenceKind = "branch" | "tag";

/** Resolves the exact commit behind a branch or tag using the repo-scoped token. */
export async function resolveGitReference(input: {
  owner: string;
  repo: string;
  ref: string;
  kind: GitReferenceKind;
  installationToken: string;
  signal?:AbortSignal;
}): Promise<GithubWriteResult<{ kind: GitReferenceKind; ref: string; commitSha: string }>> {
  const namespace = input.kind === "tag" ? "tags" : "heads";
  const result = await gh<{ object: { type: string; sha: string } }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/git/ref/${namespace}/${encodeURIComponent(input.ref)}`,
    input.installationToken,
    {signal:input.signal},
  );
  if (!result.ok) return { ok: false, error: `${input.kind}_ref_not_found: ${result.error}` };

  if (input.kind === "branch" && (result.data?.object?.type !== "commit" || typeof result.data.object.sha !== "string" || !/^[a-f0-9]{40}$/.test(result.data.object.sha))) return { ok: false, error: "branch_commit_unavailable" };
  let commitSha = result.data.object.sha;
  if (input.kind === "tag" && result.data.object.type === "tag") {
    const annotated = await gh<{ object: { type: string; sha: string } }>(
      `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/git/tags/${encodeURIComponent(commitSha)}`,
      input.installationToken,
      {signal:input.signal},
    );
    if (!annotated.ok || annotated.data.object.type !== "commit") {
      return { ok: false, error: `tag_commit_unavailable: ${annotated.ok ? annotated.data.object.type : annotated.error}` };
    }
    commitSha = annotated.data.object.sha;
  }
  return { ok: true, data: { kind: input.kind, ref: input.ref, commitSha } };
}

/** Read-only: files changed between two commits (GitHub compare). GitHub lists at most 300 files. */
export async function compareCommitFiles(input: { owner: string; repo: string; base: string; head: string; installationToken: string; signal?: AbortSignal }): Promise<GithubWriteResult<{ files: string[]; truncated: boolean; status: string }>> {
  if (!/^[a-f0-9]{40}$/.test(input.base) || !/^[a-f0-9]{40}$/.test(input.head)) return { ok: false, error: "invalid_commit" };
  const result = await gh<{ status?: unknown; files?: Array<{ filename?: unknown }>; total_commits?: unknown }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/compare/${input.base}...${input.head}?per_page=300`,
    input.installationToken,
    { signal: input.signal },
  );
  if (!result.ok) return { ok: false, error: `compare_unavailable: ${result.error}` };
  const files = Array.isArray(result.data.files) ? result.data.files.map((f) => f.filename).filter((f): f is string => typeof f === "string").slice(0, 300) : [];
  return { ok: true, data: { files, truncated: files.length >= 300, status: typeof result.data.status === "string" ? result.data.status : "unknown" } };
}

export interface PullRequestGovernanceEvidence {
  number: number;
  state: string;
  mergedAt: string | null;
  headRef: string;
  baseRef: string;
  headSha: string;
  mergeCommitSha: string | null;
  approvedReviewCount: number;
  codeOwnerReviewsRequired: boolean;
  linkedChangeTickets: string[];
  htmlUrl: string;
}

/** Fetches live, deployment-critical PR evidence; no cached governance claims. */
export async function getPullRequestGovernanceEvidence(input: {
  owner: string;
  repo: string;
  pullRequestNumber: number;
  requireCodeowners: boolean;
  installationToken: string;
}): Promise<GithubWriteResult<PullRequestGovernanceEvidence>> {
  const path = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const pull = await gh<{
    number: number;
    state: string;
    merged_at: string | null;
    head: { ref: string; sha: string };
    base: { ref: string };
    merge_commit_sha: string | null;
    body: string | null;
    labels?: Array<{ name: string }>;
    html_url: string;
  }>(`${path}/pulls/${input.pullRequestNumber}`, input.installationToken);
  if (!pull.ok) return { ok: false, error: `pull_request_evidence_unavailable: ${pull.error}` };

  let approvedReviewCount = 0;
  let codeOwnerReviewsRequired = false;
  if (input.requireCodeowners) {
    const [reviews, protection] = await Promise.all([
      gh<Array<{ state: string; user?: { login?: string } }>>(
        `${path}/pulls/${input.pullRequestNumber}/reviews?per_page=100`,
        input.installationToken,
      ),
      gh<{ require_code_owner_reviews?: boolean }>(
        `${path}/branches/${encodeURIComponent(pull.data.base.ref)}/protection/required_pull_request_reviews`,
        input.installationToken,
      ),
    ]);
    if (!reviews.ok) return { ok: false, error: `pull_request_reviews_unavailable: ${reviews.error}` };
    if (!protection.ok && !protection.error.startsWith("github_404:")) {
      return { ok: false, error: `branch_protection_unavailable: ${protection.error}` };
    }
    approvedReviewCount = new Set(
      reviews.data
        .filter((review) => review.state.toUpperCase() === "APPROVED")
        .map((review) => review.user?.login)
        .filter((login): login is string => Boolean(login)),
    ).size;
    codeOwnerReviewsRequired = protection.ok && protection.data.require_code_owner_reviews === true;
  }

  const changeTicketPattern = /\b(?:CHG|INC|REQ)\d{4,}\b/g;
  const linkedChangeTickets = new Set<string>();
  for (const match of (pull.data.body ?? "").matchAll(changeTicketPattern)) linkedChangeTickets.add(match[0]);
  for (const label of pull.data.labels ?? []) {
    if (/^(?:CHG|INC|REQ)\d{4,}$/.test(label.name)) linkedChangeTickets.add(label.name);
  }

  return {
    ok: true,
    data: {
      number: pull.data.number,
      state: pull.data.state,
      mergedAt: pull.data.merged_at,
      headRef: pull.data.head.ref,
      baseRef: pull.data.base.ref,
      headSha: pull.data.head.sha,
      mergeCommitSha: pull.data.merge_commit_sha,
      approvedReviewCount,
      codeOwnerReviewsRequired,
      linkedChangeTickets: Array.from(linkedChangeTickets),
      htmlUrl: pull.data.html_url,
    },
  };
}

export interface DispatchWorkflowInput extends GithubMutationAuthority {
  /** Trusted synchronous postcommit freshness; never serialized request authority. */
  beforeFetch?:()=>void;
  /** Optional trusted caller deadline; cancellation never permits a retry. */
  signal?:AbortSignal;
  owner: string;
  repo: string;
  /** Workflow filename, e.g. "axiom-deploy-aws-ecs.yml" — not a numeric ID. */
  workflowFile: string;
  /** Branch or tag to run the workflow on. */
  ref: string;
  /** workflow_dispatch inputs — GitHub requires every value to be a string. */
  inputs: Record<string, string>;
  installationToken: string;
}

/**
 * Triggers a workflow_dispatch run on the tenant's own repo. Requires the
 * installation token to carry `actions: write` — see
 * githubAppManifest.ts's GITHUB_APP_MANIFEST_PERMISSIONS. GitHub's
 * 2026-03-10 API returns the exact run identity. `null` fields preserve
 * compatibility with GitHub Enterprise instances that still return 204.
 */
export interface DispatchedWorkflowRun {
  workflowRunId: string | null;
  runUrl: string | null;
  htmlUrl: string | null;
}

export async function dispatchWorkflow(input: DispatchWorkflowInput): Promise<GithubWriteResult<DispatchedWorkflowRun>> {
  if(typeof input.beforeWrite!=="function")return{ok:false,error:"github_write_authority_unavailable"};
  const result = await gh<{ workflow_run_id?: number | string; run_url?: string; html_url?: string }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/actions/workflows/${encodeURIComponent(input.workflowFile)}/dispatches`,
    input.installationToken,
    { method: "POST", beforeWrite: input.beforeWrite, beforeFetch:input.beforeFetch, signal:input.signal, body: { ref: input.ref, inputs: input.inputs }, apiVersion: "2026-03-10" },
  );
  if (!result.ok) return { ok: false, error: `workflow_dispatch_failed: ${result.error}` };
  return {
    ok: true,
    data: {
      workflowRunId: result.data.workflow_run_id === undefined ? null : String(result.data.workflow_run_id),
      runUrl: result.data.run_url ?? null,
      htmlUrl: result.data.html_url ?? null,
    },
  };
}

/**
 * Cancel one exact workflow run (POST .../actions/runs/{id}/cancel). GitHub stops queued and running
 * jobs; steps already done stay done. A 409 means the run already finished.
 */
export async function cancelWorkflowRun(input: { owner: string; repo: string; workflowRunId: string; installationToken: string; beforeWrite: () => Promise<void> }): Promise<GithubWriteResult<{ cancelled: true } | { cancelled: false; reason: "already_finished" }>> {
  if (typeof input.beforeWrite !== "function") return { ok: false, error: "github_write_authority_unavailable" };
  if (!/^\d+$/.test(input.workflowRunId)) return { ok: false, error: "invalid_workflow_run_id" };
  const result = await gh<unknown>(`/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/actions/runs/${input.workflowRunId}/cancel`, input.installationToken, { method: "POST", beforeWrite: input.beforeWrite });
  if (result.ok) return { ok: true, data: { cancelled: true } };
  if (result.error.startsWith("github_409")) return { ok: true, data: { cancelled: false, reason: "already_finished" } };
  return result;
}

/**
 * Record a finished V19 deployment in GitHub's Deployments tab: POST .../deployments for the exact
 * commit (no auto-merge, no required contexts), then its final status with the run as the log. GitHub
 * sends a `deployment` event, so workflows triggered `on: deployment` will run; the caller opts in.
 */
export async function recordGithubDeployment(input: { owner: string; repo: string; commitSha: string; environment: string; production: boolean; state: "success" | "failure" | "error"; logUrl: string | null; description: string; v19DeploymentId: string; installationToken: string; beforeWrite: () => Promise<void> }): Promise<GithubWriteResult<{ githubDeploymentId: number }>> {
  if (typeof input.beforeWrite !== "function") return { ok: false, error: "github_write_authority_unavailable" };
  if (!/^[0-9a-f]{40}$/.test(input.commitSha)) return { ok: false, error: "invalid_commit_sha" };
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/deployments`;
  const created = await gh<{ id?: unknown }>(base, input.installationToken, { method: "POST", beforeWrite: input.beforeWrite, body: { ref: input.commitSha, environment: input.environment, production_environment: input.production, auto_merge: false, required_contexts: [], task: "deploy:v19", description: input.description.slice(0, 140), payload: { v19DeploymentId: input.v19DeploymentId } } });
  if (!created.ok) return created;
  const id = created.data.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) return { ok: false, error: "github_deployment_response_invalid" };
  const status = await gh<unknown>(`${base}/${id}/statuses`, input.installationToken, { method: "POST", beforeWrite: input.beforeWrite, body: { state: input.state, description: input.description.slice(0, 140), ...(input.logUrl && /^https:\/\/github\.com\//.test(input.logUrl) ? { log_url: input.logUrl } : {}), auto_inactive: true } });
  return status.ok ? { ok: true, data: { githubDeploymentId: id } } : status;
}

/** Set a commit status (shown in the pull request's checks). `targetUrl` must be https. */
export async function setCommitStatus(input: { owner: string; repo: string; commitSha: string; state: "pending" | "success" | "failure" | "error"; context: string; description: string; targetUrl: string | null; installationToken: string; beforeWrite: () => Promise<void> }): Promise<GithubWriteResult<{ id: number | null }>> {
  if (typeof input.beforeWrite !== "function") return { ok: false, error: "github_write_authority_unavailable" };
  if (!/^[0-9a-f]{40}$/.test(input.commitSha)) return { ok: false, error: "invalid_commit_sha" };
  const target = input.targetUrl && /^https:\/\/[^\s]{1,2000}$/.test(input.targetUrl) ? input.targetUrl : undefined;
  const res = await gh<{ id?: unknown }>(`/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/statuses/${input.commitSha}`, input.installationToken, { method: "POST", beforeWrite: input.beforeWrite, body: { state: input.state, context: input.context.slice(0, 120), description: input.description.slice(0, 140), ...(target ? { target_url: target } : {}) } });
  return res.ok ? { ok: true, data: { id: typeof res.data.id === "number" ? res.data.id : null } } : res;
}

/**
 * Create or edit the one pull request comment that starts with `marker` (V19 keeps a single comment per app up to
 * date instead of adding one per push). Looks through the newest 100 comments only.
 */
export async function upsertMarkedPullRequestComment(input: { owner: string; repo: string; pullNumber: number; marker: string; body: string; installationToken: string; beforeWrite: () => Promise<void> }): Promise<GithubWriteResult<{ commentId: number; created: boolean }>> {
  if (typeof input.beforeWrite !== "function") return { ok: false, error: "github_write_authority_unavailable" };
  if (!Number.isSafeInteger(input.pullNumber) || input.pullNumber < 1) return { ok: false, error: "invalid_pull_request" };
  if (!input.body.startsWith(input.marker) || input.body.length > 60_000) return { ok: false, error: "invalid_comment" };
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/issues`;
  const listed = await gh<Array<{ id?: unknown; body?: unknown; performed_via_github_app?: unknown }>>(`${base}/${input.pullNumber}/comments?per_page=100&sort=created&direction=desc`, input.installationToken);
  if (!listed.ok) return listed;
  const existing = Array.isArray(listed.data) ? listed.data.find((c) => typeof c.body === "string" && c.body.startsWith(input.marker) && c.performed_via_github_app && typeof c.id === "number") : undefined;
  if (existing && typeof existing.id === "number") {
    const edited = await gh<unknown>(`${base}/comments/${existing.id}`, input.installationToken, { method: "PATCH", beforeWrite: input.beforeWrite, body: { body: input.body } });
    return edited.ok ? { ok: true, data: { commentId: existing.id, created: false } } : edited;
  }
  const created = await gh<{ id?: unknown }>(`${base}/${input.pullNumber}/comments`, input.installationToken, { method: "POST", beforeWrite: input.beforeWrite, body: { body: input.body } });
  if (!created.ok) return created;
  return typeof created.data.id === "number" ? { ok: true, data: { commentId: created.data.id, created: true } } : { ok: false, error: "github_comment_response_invalid" };
}

/** Re-run only the failed jobs of one exact workflow run (same commit, same inputs). */
export async function rerunFailedJobs(input: { owner: string; repo: string; workflowRunId: string; installationToken: string; beforeWrite: () => Promise<void> }): Promise<GithubWriteResult<{ rerun: true }>> {
  if (typeof input.beforeWrite !== "function") return { ok: false, error: "github_write_authority_unavailable" };
  if (!/^\d+$/.test(input.workflowRunId)) return { ok: false, error: "invalid_workflow_run_id" };
  const result = await gh<unknown>(`/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/actions/runs/${input.workflowRunId}/rerun-failed-jobs`, input.installationToken, { method: "POST", beforeWrite: input.beforeWrite });
  return result.ok ? { ok: true, data: { rerun: true } } : result;
}

export interface WorkflowRunObservation {
  workflowRunId: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  rollback: "not_started" | "in_progress" | "succeeded" | "failed" | "unknown";
  /** Commit the run built, and that commit's timestamp as GitHub reports it (null when absent). */
  headSha?: string | null;
  headCommitAt?: string | null;
}

/** Reads one exact run plus its step outcomes so rollback evidence is explicit. */
export async function getWorkflowRun(input: {
  owner: string;
  repo: string;
  workflowRunId: string;
  installationToken: string;
}): Promise<GithubWriteResult<WorkflowRunObservation>> {
  if (!/^\d+$/.test(input.workflowRunId)) return { ok: false, error: "invalid_workflow_run_id" };
  const path = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/actions/runs/${input.workflowRunId}`;
  const [run, jobs] = await Promise.all([
    gh<{ id: number | string; status: string; conclusion: string | null; html_url: string; created_at: string; run_started_at?: string | null; updated_at: string; head_sha?: string | null; head_commit?: { timestamp?: string | null } | null }>(path, input.installationToken),
    gh<{ jobs?: Array<{ steps?: Array<{ name?: string; status?: string; conclusion?: string | null }> }> }>(`${path}/jobs?per_page=100`, input.installationToken),
  ]);
  if (!run.ok) return run;
  const rollbackStep = jobs.ok
    ? jobs.data.jobs?.flatMap((job) => job.steps ?? []).find((step) => step.name?.startsWith("Roll back"))
    : undefined;
  const rollback: WorkflowRunObservation["rollback"] = !jobs.ok
    ? "unknown"
    : !rollbackStep || rollbackStep.conclusion === "skipped"
      ? "not_started"
      : rollbackStep.status !== "completed"
        ? "in_progress"
        : "unknown"; // A step conclusion cannot prove image recovery; bundled recovery exits 1 even after restoration.
  return {
    ok: true,
    data: {
      workflowRunId: String(run.data.id),
      status: run.data.status,
      conclusion: run.data.conclusion,
      htmlUrl: run.data.html_url,
      createdAt: run.data.created_at,
      startedAt: run.data.run_started_at ?? null,
      updatedAt: run.data.updated_at,
      rollback,
      headSha: typeof run.data.head_sha === "string" ? run.data.head_sha : null,
      headCommitAt: typeof run.data.head_commit?.timestamp === "string" ? run.data.head_commit.timestamp : null,
    },
  };
}

export interface LatestWorkflowRunInput {
  owner: string;
  repo: string;
  workflowFile: string;
  installationToken: string;
}

export interface LatestWorkflowRun {
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
}

/** Read-only — the newest run for a workflow file, or null if none exist yet. */
export async function getLatestWorkflowRun(input: LatestWorkflowRunInput): Promise<GithubWriteResult<LatestWorkflowRun | null>> {
  const result = await gh<{ workflow_runs: Array<{ status: string; conclusion: string | null; html_url: string; created_at: string }> }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/actions/workflows/${encodeURIComponent(input.workflowFile)}/runs?per_page=1`,
    input.installationToken,
  );
  if (!result.ok) return { ok: false, error: result.error };
  const run = result.data.workflow_runs[0];
  if (!run) return { ok: true, data: null };
  return { ok: true, data: { status: run.status, conclusion: run.conclusion, htmlUrl: run.html_url, createdAt: run.created_at } };
}

/**
 * The merged pull request that produced this commit (its merge commit, or its head when it was
 * merged by fast-forward), or null when there is exactly none. More than one candidate is null too:
 * the person must then pick the PR, so V19 never guesses.
 */
export async function findMergedPullRequestForCommit(input: { owner: string; repo: string; commitSha: string; installationToken: string }): Promise<GithubWriteResult<number | null>> {
  const path = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/commits/${encodeURIComponent(input.commitSha)}/pulls?per_page=20`;
  const r = await gh<Array<{ number: number; merged_at: string | null; merge_commit_sha: string | null; head?: { sha?: string } }>>(path, input.installationToken);
  if (!r.ok) return r;
  const sha = input.commitSha.toLowerCase();
  const merged = r.data.filter((p) => p.merged_at && (p.merge_commit_sha?.toLowerCase() === sha || p.head?.sha?.toLowerCase() === sha));
  return { ok: true, data: merged.length === 1 && Number.isInteger(merged[0].number) ? merged[0].number : null };
}

/** One person who wrote, committed or opened part of a change, as GitHub reports them. */
export interface ChangeWriter { email: string | null; login: string | null; name: string | null; role: "author" | "committer" | "pull_request_author" }

export interface ChangeWriters {
  /** False when GitHub couldn't list every commit (over 250, or a page failed): callers must fail closed. */
  complete: boolean;
  commitCount: number;
  pullRequestNumber: number | null;
  writers: ChangeWriter[];
  /** What AI-agent detection reads (lib/releaseops/agentAuthorship.ts). */
  facts: {
    pullRequestAuthor: string | null;
    headBranch: string | null;
    pullRequestBody: string | null;
    commits: Array<{ authorEmail: string | null; authorLogin: string | null; committerEmail: string | null; committerLogin: string | null; message: string | null }>;
  };
}

type GithubCommitRow = { commit?: { message?: unknown; author?: { email?: unknown; name?: unknown }; committer?: { email?: unknown; name?: unknown } }; author?: { login?: unknown } | null; committer?: { login?: unknown } | null };

const MAX_CHANGE_COMMITS = 250;

function writersOf(rows: GithubCommitRow[]): ChangeWriter[] {
  const out: ChangeWriter[] = [];
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  for (const row of rows) {
    out.push({ email: str(row.commit?.author?.email), login: str(row.author?.login), name: str(row.commit?.author?.name), role: "author" });
    const committerLogin = str(row.committer?.login);
    const committerEmail = str(row.commit?.committer?.email);
    // GitHub's own web-flow identity commits merges and web edits for the person who clicked: not a writer.
    if (committerLogin === "web-flow" || committerEmail === "noreply@github.com") continue;
    out.push({ email: committerEmail, login: committerLogin, name: str(row.commit?.committer?.name), role: "committer" });
  }
  return out;
}

/**
 * Everyone who wrote or committed a change, and who opened its pull request: the commits from `base`
 * (the environment's last successful deploy) to `head`, or, for a first deploy, the commits of the
 * merged pull request that produced `head` (just `head` itself when there is none). Lists up to 250
 * commits; more than that, or any failed page, is reported as incomplete.
 */
export async function listChangeWriters(input: { owner: string; repo: string; head: string; base: string | null; installationToken: string }): Promise<GithubWriteResult<ChangeWriters>> {
  if (!/^[a-f0-9]{40}$/.test(input.head) || (input.base !== null && !/^[a-f0-9]{40}$/.test(input.base))) return { ok: false, error: "invalid_commit" };
  const path = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const pr = await findMergedPullRequestForCommit({ owner: input.owner, repo: input.repo, commitSha: input.head, installationToken: input.installationToken });
  if (!pr.ok) return { ok: false, error: pr.error };
  const pullRequestNumber = pr.data;
  const rows: GithubCommitRow[] = [];
  let complete = true;
  if (input.base !== null && input.base !== input.head) {
    for (let page = 1; page <= 3; page++) {
      const r = await gh<{ total_commits?: unknown; commits?: GithubCommitRow[] }>(`${path}/compare/${input.base}...${input.head}?per_page=100&page=${page}`, input.installationToken);
      if (!r.ok) return { ok: false, error: `compare_unavailable: ${r.error}` };
      const batch = Array.isArray(r.data.commits) ? r.data.commits : [];
      rows.push(...batch);
      const total = typeof r.data.total_commits === "number" ? r.data.total_commits : null;
      if (total === null) { complete = false; break; }
      if (total > MAX_CHANGE_COMMITS) { complete = false; break; }
      if (rows.length >= total || batch.length < 100) { complete = rows.length >= total; break; }
    }
  } else if (input.base === null && pullRequestNumber !== null) {
    for (let page = 1; page <= 3; page++) {
      const r = await gh<GithubCommitRow[]>(`${path}/pulls/${pullRequestNumber}/commits?per_page=100&page=${page}`, input.installationToken);
      if (!r.ok) return { ok: false, error: `pull_commits_unavailable: ${r.error}` };
      const batch = Array.isArray(r.data) ? r.data : [];
      rows.push(...batch);
      if (batch.length < 100) break;
      // GitHub lists at most 250 commits for a pull request; a full third page means there may be more.
      if (page === 3) complete = false;
    }
    // The head is the merge commit when the PR was merged with one: whoever made it is a committer too.
    const head = await gh<GithubCommitRow>(`${path}/commits/${input.head}`, input.installationToken);
    if (!head.ok) return { ok: false, error: `commit_unavailable: ${head.error}` };
    rows.push(head.data);
  } else if (input.base === null) {
    const head = await gh<GithubCommitRow>(`${path}/commits/${input.head}`, input.installationToken);
    if (!head.ok) return { ok: false, error: `commit_unavailable: ${head.error}` };
    rows.push(head.data);
  }
  const writers = writersOf(rows);
  const str = (v: unknown, max = 20_000) => (typeof v === "string" && v ? v.slice(0, max) : null);
  const facts: ChangeWriters["facts"] = {
    pullRequestAuthor: null, headBranch: null, pullRequestBody: null,
    commits: rows.map((r) => ({ authorEmail: str(r.commit?.author?.email, 320), authorLogin: str(r.author?.login, 100), committerEmail: str(r.commit?.committer?.email, 320), committerLogin: str(r.committer?.login, 100), message: str(r.commit?.message, 4000) })),
  };
  if (pullRequestNumber !== null) {
    const pull = await gh<{ user?: { login?: unknown } | null; head?: { ref?: unknown } | null; body?: unknown }>(`${path}/pulls/${pullRequestNumber}`, input.installationToken);
    if (!pull.ok) return { ok: false, error: `pull_unavailable: ${pull.error}` };
    const login = typeof pull.data.user?.login === "string" ? pull.data.user.login : null;
    if (login) writers.push({ email: null, login, name: null, role: "pull_request_author" });
    facts.pullRequestAuthor = login;
    facts.headBranch = str(pull.data.head?.ref, 255);
    facts.pullRequestBody = str(pull.data.body);
  }
  return { ok: true, data: { complete, commitCount: rows.length, pullRequestNumber, writers, facts } };
}

export type CommitCiState = "success" | "failure" | "pending" | "no_checks" | "required_missing";

export interface CommitCiStatus {
  state: CommitCiState;
  detailsUrl: string | null;
  /** With required checks: the first required name that has no result on the commit. */
  missingCheck?: string;
  /** With a missing required check: the check names that did report on the commit (up to 10). */
  reportedChecks?: string[];
  /** With "failure": the names of the checks or status contexts that failed (up to 5). */
  failedChecks?: string[];
}

/**
 * Live CI evidence for one commit — combines the legacy combined-status API
 * (third-party CI) with GitHub Actions check-runs (the common case for repos
 * using workflow-based tests), since a repo can use either or both. Used to
 * gate deploys/promotions on the repo's own tests actually having passed,
 * not just existing.
 */
/**
 * Open secret-scanning alerts on a repository (GET .../secret-scanning/alerts?state=open). Returns how
 * many are open on the first page (at most 100) and their numbers. GitHub answers 404 when secret
 * scanning is off and 403 when this App lacks the secret_scanning_alerts permission.
 */
export async function getOpenSecretScanningAlerts(input: { owner: string; repo: string; installationToken: string }): Promise<GithubWriteResult<{ open: number; alertNumbers: number[] }>> {
  const r = await gh<Array<{ number?: unknown }>>(`/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/secret-scanning/alerts?state=open&per_page=100`, input.installationToken);
  if (!r.ok) return r;
  if (!Array.isArray(r.data)) return { ok: false, error: "github_secret_scanning_response_invalid" };
  const alertNumbers = r.data.map((a) => a?.number).filter((n): n is number => typeof n === "number");
  return { ok: true, data: { open: r.data.length, alertNumbers } };
}

/**
 * The repository settings the repo-hardening:on gate checks, for `branch` (or the default branch): classic
 * branch protection (null when unprotected), active ruleset rules, Actions permissions (null when
 * unreadable) and secret-scanning push protection (null when not visible). Needs administration: read.
 */
export async function getRepositoryHardeningFacts(input: { owner: string; repo: string; branch: string | null; installationToken: string }): Promise<GithubWriteResult<RepoHardeningFacts>> {
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const repo = await gh<{ default_branch?: unknown; security_and_analysis?: { secret_scanning_push_protection?: { status?: unknown } } }>(base, input.installationToken);
  if (!repo.ok) return repo;
  const branch = input.branch ?? (typeof repo.data.default_branch === "string" ? repo.data.default_branch : null);
  if (!branch) return { ok: false, error: "github_repository_response_invalid" };
  const b = encodeURIComponent(branch);
  const [protection, rules, actions] = await Promise.all([
    gh<Record<string, unknown>>(`${base}/branches/${b}/protection`, input.installationToken),
    gh<Array<{ type?: unknown; parameters?: unknown }>>(`${base}/rules/branches/${b}?per_page=100`, input.installationToken),
    gh<{ enabled?: unknown; allowed_actions?: unknown; sha_pinning_required?: unknown }>(`${base}/actions/permissions`, input.installationToken),
  ]);
  // 404 is GitHub's answer for an unprotected branch; anything else is a failed read.
  if (!protection.ok && !protection.error.startsWith("github_404")) return protection;
  if (!rules.ok) return rules;
  const status = repo.data.security_and_analysis?.secret_scanning_push_protection?.status;
  return { ok: true, data: {
    branch,
    classic: protection.ok ? protection.data : null,
    rules: Array.isArray(rules.data) ? rules.data : [],
    actions: actions.ok ? actions.data : null,
    pushProtection: status === "enabled" || status === "disabled" ? status : null,
  } };
}

/** One commit's message and author, as GitHub reports them. Read-only. */
export interface CommitSummary { sha: string; message: string; author: string | null }
type RawCommit = { sha?: unknown; commit?: { message?: unknown; author?: { name?: unknown } | null } | null; author?: { login?: unknown } | null };
function commitSummary(c: RawCommit): CommitSummary | null {
  if (typeof c.sha !== "string" || !/^[0-9a-f]{40}$/.test(c.sha) || typeof c.commit?.message !== "string") return null;
  const login = typeof c.author?.login === "string" ? c.author.login : null;
  const name = typeof c.commit.author?.name === "string" ? c.commit.author.name : null;
  return { sha: c.sha, message: c.commit.message.slice(0, 2000), author: (login ?? name)?.slice(0, 80) ?? null };
}

/**
 * Messages and authors of up to 100 commits: the newest reachable from `ref` (a branch), or exactly `ref` when it
 * is a commit. Bounded (2 MB, the caller's signal); never writes.
 */
export async function listCommitSummaries(input: { owner: string; repo: string; ref: string; installationToken: string; signal: AbortSignal; single?: boolean }): Promise<GithubWriteResult<CommitSummary[]>> {
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/commits`;
  const path = input.single ? `${base}/${encodeURIComponent(input.ref)}` : `${base}?sha=${encodeURIComponent(input.ref)}&per_page=100`;
  const r = await gh<RawCommit | RawCommit[]>(path, input.installationToken, { bounded: { signal: input.signal, maxBytes: 2_000_000 } });
  if (!r.ok) return { ok: false, error: `commits_unavailable: ${r.error}` };
  const list = Array.isArray(r.data) ? r.data : [r.data];
  return { ok: true, data: list.map(commitSummary).filter((c): c is CommitSummary => c !== null) };
}

/** GitHub's own verification of a commit's signature (GPG, SSH or S/MIME). */
export async function getCommitSignature(input: { owner: string; repo: string; commitSha: string; installationToken: string }): Promise<GithubWriteResult<{ verified: boolean; reason: string }>> {
  const r = await gh<{ commit?: { verification?: { verified?: boolean; reason?: string } } }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/commits/${encodeURIComponent(input.commitSha)}`,
    input.installationToken,
  );
  if (!r.ok) return { ok: false, error: `commit_signature_unavailable: ${r.error}` };
  const v = r.data.commit?.verification;
  return { ok: true, data: { verified: v?.verified === true, reason: typeof v?.reason === "string" ? v.reason.slice(0, 64) : "unknown" } };
}

/**
 * Only the named checks count. Each name must match a check run or status context on the commit;
 * when several match (reruns, matrix jobs) every one must pass. A missing name is "required_missing".
 */
export function requiredChecksState(
  required: string[],
  statuses: Array<{ state: string; context?: string; target_url: string | null }>,
  checkRuns: Array<{ name?: string; status: string; conclusion: string | null; html_url: string | null }>,
): CommitCiStatus {
  let pending = false;
  let firstUrl: string | null = null;
  for (const name of required) {
    const runs = checkRuns.filter((r) => r.name === name);
    const contexts = statuses.filter((s) => s.context === name);
    if (runs.length === 0 && contexts.length === 0) {
      const reported = [...new Set([...checkRuns.map((r) => r.name), ...statuses.map((s) => s.context)].filter((n): n is string => typeof n === "string" && n.length > 0))].slice(0, 10);
      return { state: "required_missing", detailsUrl: null, missingCheck: name, reportedChecks: reported };
    }
    firstUrl ??= runs[0]?.html_url ?? contexts[0]?.target_url ?? null;
    if (runs.some((r) => r.status === "completed" && !["success", "neutral", "skipped"].includes(r.conclusion ?? "")) || contexts.some((s) => s.state === "failure" || s.state === "error")) {
      return { state: "failure", detailsUrl: firstUrl, failedChecks: [name] };
    }
    if (runs.some((r) => r.status !== "completed") || contexts.some((s) => s.state === "pending")) pending = true;
  }
  return { state: pending ? "pending" : "success", detailsUrl: firstUrl };
}

export async function getCommitCiStatus(input: {
  owner: string;
  repo: string;
  commitSha: string;
  installationToken: string;
  /** When non-empty, only these check run names / status contexts count, and each must be present. */
  requiredChecks?: string[];
}): Promise<GithubWriteResult<CommitCiStatus>> {
  const path = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/commits/${encodeURIComponent(input.commitSha)}`;
  const [status, checkRuns] = await Promise.all([
    gh<{ state: "success" | "pending" | "failure"; total_count: number; statuses: Array<{ state: string; context?: string; target_url: string | null }> }>(
      `${path}/status`,
      input.installationToken,
    ),
    gh<{ check_runs: Array<{ name?: string; status: string; conclusion: string | null; html_url: string | null; check_suite?: { id?: number } | null }> }>(
      `${path}/check-runs?per_page=100&filter=latest`,
      input.installationToken,
    ),
  ]);
  if (!status.ok) return { ok: false, error: `commit_status_unavailable: ${status.error}` };
  if (!checkRuns.ok) return { ok: false, error: `commit_check_runs_unavailable: ${checkRuns.error}` };
  // Deployment runs (workflow_dispatch, which is how V19 starts a deploy) are not tests: a failed deploy of this
  // commit must not count as a failed test and block every later environment. If the lookup fails, keep all runs.
  const dispatched = await gh<{ workflow_runs: Array<{ check_suite_id?: number }> }>(
    `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/actions/runs?head_sha=${encodeURIComponent(input.commitSha)}&event=workflow_dispatch&per_page=100`,
    input.installationToken,
  );
  if (dispatched.ok) {
    const deploySuites = new Set(dispatched.data.workflow_runs.map((run) => run.check_suite_id).filter((id): id is number => typeof id === "number"));
    if (deploySuites.size > 0) checkRuns.data.check_runs = checkRuns.data.check_runs.filter((run) => !(run.check_suite?.id && deploySuites.has(run.check_suite.id)));
  }

  const required = (input.requiredChecks ?? []).filter(Boolean);
  if (required.length > 0) return { ok: true, data: requiredChecksState(required, status.data.statuses, checkRuns.data.check_runs) };

  const hasStatuses = status.data.total_count > 0;
  const hasCheckRuns = checkRuns.data.check_runs.length > 0;
  if (!hasStatuses && !hasCheckRuns) return { ok: true, data: { state: "no_checks", detailsUrl: null } };

  const statusFailed = hasStatuses && status.data.state === "failure";
  const statusPending = hasStatuses && status.data.state === "pending";
  const incompleteCheckRun = checkRuns.data.check_runs.find((run) => run.status !== "completed");
  const failedCheckRun = checkRuns.data.check_runs.find((run) =>
    run.status === "completed" && !["success", "neutral", "skipped"].includes(run.conclusion ?? ""),
  );
  const firstUrl = checkRuns.data.check_runs[0]?.html_url
    ?? status.data.statuses[0]?.target_url
    ?? null;

  if (statusFailed || failedCheckRun) {
    const failedChecks = [...new Set([
      ...checkRuns.data.check_runs.filter((run) => run.status === "completed" && !["success", "neutral", "skipped"].includes(run.conclusion ?? "")).map((run) => run.name),
      ...status.data.statuses.filter((s) => s.state === "failure" || s.state === "error").map((s) => s.context),
    ].filter((n): n is string => typeof n === "string" && n.length > 0))].slice(0, 5);
    return { ok: true, data: { state: "failure", detailsUrl: firstUrl, failedChecks } };
  }
  if (statusPending || incompleteCheckRun) return { ok: true, data: { state: "pending", detailsUrl: firstUrl } };
  return { ok: true, data: { state: "success", detailsUrl: firstUrl } };
}

export interface CheckRunDigest {
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
  title: string | null;
  summary: string | null;
  details: string | null;
  annotations: Array<{ path: string; line: number | null; level: string; message: string }>;
  /** For a failed GitHub Actions job: the log lines around its errors (or its end). */
  logTail?: string;
  /** Why no log is shown for a failed GitHub Actions job, or that the log was cut. */
  logNote?: string;
}

export interface RefChecksDigest {
  ref: string;
  sha: string | null;
  state: "success" | "pending" | "failure" | "no_checks";
  checks: CheckRunDigest[];
  statuses: Array<{ context: string; state: string; description: string | null; url: string | null }>;
  truncated: boolean;
}

const CHECK_TEXT_LIMIT = 1500;
const MAX_FAILED_RUNS_WITH_ANNOTATIONS = 3;
const MAX_ANNOTATIONS_PER_RUN = 10;
const MAX_FAILED_JOB_LOGS = 2;
/** Only the end of a job log is kept while reading, so a huge log never fills memory. */
const JOB_LOG_KEEP_BYTES = 256 * 1024;

/**
 * The end of a GitHub Actions job log (GitHub redirects to a short-lived download address; the
 * token is not sent there). Read only. Returns null with a reason when the log cannot be read.
 */
async function readJobLogEnd(path: string, token: string): Promise<{ text: string } | { error: string }> {
  try {
    const response = await fetch(`${GITHUB_API}${path}`, { method: "GET", redirect: "follow", headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" } });
    if (!response.ok || !response.body) return { error: response.status === 403 || response.status === 404 ? "log_not_readable" : `log_unavailable_${response.status}` };
    const reader = response.body.getReader();
    let kept = new Uint8Array(0);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const joined = new Uint8Array(kept.length + value.length);
      joined.set(kept); joined.set(value, kept.length);
      kept = joined.length > JOB_LOG_KEEP_BYTES ? joined.slice(joined.length - JOB_LOG_KEEP_BYTES) : joined;
    }
    return { text: new TextDecoder("utf-8").decode(kept) };
  } catch {
    return { error: "log_unavailable" };
  }
}
const clip = (value: unknown, limit: number): string | null =>
  typeof value === "string" && value.trim() ? (value.length > limit ? `${value.slice(0, limit)}…` : value) : null;
const isFailedConclusion = (run: { status: string; conclusion: string | null }) =>
  run.status === "completed" && !["success", "neutral", "skipped"].includes(run.conclusion ?? "");

/**
 * Read-only CI digest for one branch, tag or commit: every latest check run
 * with its result, the output title/summary GitHub shows, and file/line
 * annotations for the first few failed runs, so the agent can fix what broke.
 * Check output is written by CI tools and is untrusted text, never instructions.
 */
export async function readChecksForRef(input: {
  owner: string;
  repo: string;
  ref: string;
  installationToken: string;
}): Promise<GithubWriteResult<RefChecksDigest>> {
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const commit = await gh<{ sha?: string }>(`${base}/commits/${encodeURIComponent(input.ref)}`, input.installationToken);
  if (!commit.ok) return { ok: false, error: commit.error };
  const sha = typeof commit.data.sha === "string" ? commit.data.sha : null;
  if (!sha) return { ok: false, error: "ref_not_found" };
  const [runs, status] = await Promise.all([
    gh<{ total_count?: number; check_runs: Array<{ id: number; name?: string; status: string; conclusion: string | null; html_url: string | null; app?: { slug?: string } | null; output?: { title?: string | null; summary?: string | null; text?: string | null; annotations_count?: number } | null }> }>(
      `${base}/commits/${sha}/check-runs?per_page=100&filter=latest`, input.installationToken),
    gh<{ state: "success" | "pending" | "failure"; total_count: number; statuses: Array<{ state: string; context?: string; description?: string | null; target_url: string | null }> }>(
      `${base}/commits/${sha}/status`, input.installationToken),
  ]);
  if (!runs.ok) return { ok: false, error: `commit_check_runs_unavailable: ${runs.error}` };
  if (!status.ok) return { ok: false, error: `commit_status_unavailable: ${status.error}` };

  const failedWithAnnotations = runs.data.check_runs
    .filter((run) => isFailedConclusion(run) && (run.output?.annotations_count ?? 0) > 0)
    .slice(0, MAX_FAILED_RUNS_WITH_ANNOTATIONS);
  const annotationsByRun = new Map<number, CheckRunDigest["annotations"]>();
  await Promise.all(failedWithAnnotations.map(async (run) => {
    const result = await gh<Array<{ path?: string; start_line?: number; annotation_level?: string; message?: string }>>(
      `${base}/check-runs/${run.id}/annotations?per_page=${MAX_ANNOTATIONS_PER_RUN}`, input.installationToken);
    if (!result.ok || !Array.isArray(result.data)) return;
    annotationsByRun.set(run.id, result.data.slice(0, MAX_ANNOTATIONS_PER_RUN).map((a) => ({
      path: typeof a.path === "string" ? a.path : "",
      line: typeof a.start_line === "number" ? a.start_line : null,
      level: typeof a.annotation_level === "string" ? a.annotation_level : "notice",
      message: clip(a.message, 500) ?? "",
    })));
  }));

  const failedJobs = runs.data.check_runs
    .filter((run) => isFailedConclusion(run) && run.app?.slug === "github-actions")
    .slice(0, MAX_FAILED_JOB_LOGS);
  const logsByRun = new Map<number, { logTail?: string; logNote?: string }>();
  await Promise.all(failedJobs.map(async (run) => {
    const log = await readJobLogEnd(`${base}/actions/jobs/${run.id}/logs`, input.installationToken);
    if ("error" in log) { logsByRun.set(run.id, { logNote: log.error === "log_not_readable" ? "V19 can't read this job's log. The GitHub app needs Actions: read." : "The job log could not be read just now." }); return; }
    const tail = jobLogTail(log.text);
    logsByRun.set(run.id, tail.text ? { logTail: tail.text, ...(tail.cut ? { logNote: "Only the part around the errors (or the end) is shown." } : {}) } : { logNote: "The job log is empty." });
  }));

  const checks: CheckRunDigest[] = runs.data.check_runs.map((run) => {
    const failed = isFailedConclusion(run);
    return {
      name: typeof run.name === "string" ? run.name : "check",
      status: run.status,
      conclusion: run.conclusion,
      url: run.html_url,
      title: clip(run.output?.title, 300),
      summary: failed ? clip(run.output?.summary, CHECK_TEXT_LIMIT) : null,
      details: failed ? clip(run.output?.text, CHECK_TEXT_LIMIT) : null,
      annotations: annotationsByRun.get(run.id) ?? [],
      ...(logsByRun.get(run.id) ?? {}),
    };
  });
  // Failures first so the most useful evidence survives any truncation by the caller.
  checks.sort((a, b) => Number(isFailedConclusion(b)) - Number(isFailedConclusion(a)));
  const statuses = status.data.statuses.map((s) => ({
    context: typeof s.context === "string" ? s.context : "status",
    state: s.state,
    description: clip(s.description, 300),
    url: s.target_url,
  }));

  const anyFailed = checks.some(isFailedConclusion) || statuses.some((s) => s.state === "failure" || s.state === "error");
  const anyPending = checks.some((c) => c.status !== "completed") || statuses.some((s) => s.state === "pending");
  const state: RefChecksDigest["state"] = checks.length === 0 && statuses.length === 0
    ? "no_checks" : anyFailed ? "failure" : anyPending ? "pending" : "success";
  const truncated = (runs.data.total_count ?? checks.length) > runs.data.check_runs.length;
  return { ok: true, data: { ref: input.ref, sha, state, checks, statuses, truncated } };
}

export interface RewindBranchInput extends GithubMutationAuthority {
  owner: string;
  repo: string;
  branch: string;
  /** Put the code back to the branch's last commit at or before this time. */
  before: string;
  installationToken: string;
  /** Checked against the files the rewind would change, before anything is written. */
  refusePath?: (path: string) => boolean;
}

export interface RewindBranchResult { fromSha: string; toSha: string; newSha: string; files: string[] }

const SHA = /^[a-f0-9]{40}$/;

/**
 * Rewind a branch to an earlier point WITHOUT rewriting history: a new commit on top of the
 * current head carries the earlier commit's tree, and the ref moves forward to it (force false).
 * Rewinding again, or reverting that commit, brings the later work back.
 */
export async function rewindBranch(input: RewindBranchInput): Promise<GithubWriteResult<RewindBranchResult>> {
  if (typeof input.beforeWrite !== "function") return { ok: false, error: "github_write_authority_unavailable" };
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const branch = encodeURIComponent(input.branch);
  const ref = await gh<{ object?: { sha?: unknown } }>(`${base}/git/ref/heads/${branch}`, input.installationToken);
  if (!ref.ok) return ref;
  const head = ref.data.object?.sha;
  if (typeof head !== "string" || !SHA.test(head)) return { ok: false, error: "github_branch_head_unavailable" };
  const earlier = await gh<Array<{ sha?: unknown }>>(`${base}/commits?sha=${branch}&until=${encodeURIComponent(input.before)}&per_page=1`, input.installationToken);
  if (!earlier.ok) return earlier;
  const toSha = Array.isArray(earlier.data) ? earlier.data[0]?.sha : undefined;
  if (typeof toSha !== "string" || !SHA.test(toSha)) return { ok: false, error: "rewind_no_earlier_commit" };
  if (toSha === head) return { ok: false, error: "rewind_nothing_to_undo" };
  const compare = await gh<{ status?: unknown; files?: Array<{ filename?: unknown; previous_filename?: unknown }> }>(`${base}/compare/${toSha}...${head}`, input.installationToken);
  if (!compare.ok) return compare;
  if (compare.data.status !== "ahead") return { ok: false, error: "rewind_point_not_on_branch" };
  const changed = Array.isArray(compare.data.files) ? compare.data.files : [];
  if (changed.length >= 300) return { ok: false, error: "rewind_too_large" };
  const files = [...new Set(changed.flatMap(file => [file.filename, file.previous_filename]).filter((path): path is string => typeof path === "string"))];
  if (input.refusePath && files.some(input.refusePath)) return { ok: false, error: "rewind_touches_protected_path" };
  const target = await gh<{ tree?: { sha?: unknown } }>(`${base}/git/commits/${toSha}`, input.installationToken);
  if (!target.ok) return target;
  const tree = target.data.tree?.sha;
  if (typeof tree !== "string" || !SHA.test(tree)) return { ok: false, error: "github_execution_base_unavailable" };
  const commit = await gh<{ sha?: unknown }>(`${base}/git/commits`, input.installationToken, {
    method: "POST", beforeWrite: input.beforeWrite,
    body: { message: `Rewind ${input.branch} to ${toSha.slice(0, 7)}\n\nPuts the code back to how it was at ${toSha}. Made from the V19 Agent; the later commits stay in history.`, tree, parents: [head] },
  });
  if (!commit.ok) return commit;
  const newSha = commit.data.sha;
  if (typeof newSha !== "string" || !SHA.test(newSha)) return { ok: false, error: "action_outcome_unknown" };
  const moved = await gh<unknown>(`${base}/git/refs/heads/${branch}`, input.installationToken, { method: "PATCH", beforeWrite: input.beforeWrite, body: { sha: newSha, force: false } });
  if (!moved.ok) return moved;
  return { ok: true, data: { fromSha: head, toSha, newSha, files } };
}

export interface CommitCompare {
  /** GitHub's word for how `head` relates to `base`: ahead, behind, diverged or identical. */
  status: "ahead" | "behind" | "diverged" | "identical";
  aheadBy: number;
  behindBy: number;
  /** Commits in `head` that are not in `base`, oldest first (GitHub returns at most 250). */
  commits: CommitSummary[];
  /** Files that differ between the two commits (GitHub returns at most 300). */
  files: Array<{ filename: string; status: string; additions: number; deletions: number }>;
}

/**
 * How two commits of one repository differ: GitHub's compare of `base...head`. Read-only and bounded (6 MB, the
 * caller's signal). Patches are dropped right away; only names and line counts are kept.
 */
export async function compareCommits(input: { owner: string; repo: string; base: string; head: string; installationToken: string; signal: AbortSignal }): Promise<GithubWriteResult<CommitCompare>> {
  if (!/^[0-9a-f]{40}$/.test(input.base) || !/^[0-9a-f]{40}$/.test(input.head)) return { ok: false, error: "compare_invalid_commit" };
  type Raw = { status?: unknown; ahead_by?: unknown; behind_by?: unknown; commits?: unknown; files?: unknown };
  const r = await gh<Raw>(`/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/compare/${input.base}...${input.head}?per_page=100`, input.installationToken, { bounded: { signal: input.signal, maxBytes: 6_000_000 } });
  if (!r.ok) return { ok: false, error: `compare_unavailable: ${r.error}` };
  const d = r.data;
  if (d.status !== "ahead" && d.status !== "behind" && d.status !== "diverged" && d.status !== "identical") return { ok: false, error: "compare_unavailable: bad_status" };
  const count = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);
  const commits = (Array.isArray(d.commits) ? d.commits : []).map((c) => commitSummary(c as RawCommit)).filter((c): c is CommitSummary => c !== null);
  const files = (Array.isArray(d.files) ? d.files : []).flatMap((f) => {
    const x = f as { filename?: unknown; status?: unknown; additions?: unknown; deletions?: unknown };
    return typeof x.filename === "string" ? [{ filename: x.filename.slice(0, 300), status: typeof x.status === "string" ? x.status.slice(0, 20) : "modified", additions: count(x.additions), deletions: count(x.deletions) }] : [];
  });
  return { ok: true, data: { status: d.status, aheadBy: count(d.ahead_by), behindBy: count(d.behind_by), commits, files } };
}

/** Open pull requests of a repository, most recently updated first. Read only. */
export async function listOpenPullsForAgent(input: { owner: string; repo: string; installationToken: string }): Promise<GithubWriteResult<{ pullRequests: PullSummary[]; more: boolean }>> {
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const pulls = await gh<unknown>(`${base}/pulls?state=open&sort=updated&direction=desc&per_page=${DIGEST_LIMITS.pulls + 1}`, input.installationToken);
  if (!pulls.ok) return pulls;
  return { ok: true, data: pullListDigest(pulls.data) };
}

/**
 * One pull request as a reviewer sees it: what it says, the files it changes with their diffs,
 * the reviews and the comments. A part GitHub would not return is named in `unread`, never
 * shown as empty. Read only.
 */
export async function readPullForAgent(input: { owner: string; repo: string; number: number; installationToken: string }): Promise<GithubWriteResult<PullDigest>> {
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const pull = await gh<unknown>(`${base}/pulls/${input.number}`, input.installationToken);
  if (!pull.ok) return pull;
  const part = async (path: string): Promise<unknown | null> => {
    const result = await gh<unknown>(path, input.installationToken);
    return result.ok && Array.isArray(result.data) ? result.data : null;
  };
  const [files, reviews, reviewComments, comments] = await Promise.all([
    part(`${base}/pulls/${input.number}/files?per_page=${DIGEST_LIMITS.files + 1}`),
    part(`${base}/pulls/${input.number}/reviews?per_page=100`),
    part(`${base}/pulls/${input.number}/comments?per_page=100`),
    part(`${base}/issues/${input.number}/comments?per_page=100`),
  ]);
  const digest = pullDigest({ pull: pull.data, files, reviews, reviewComments, comments });
  if (!digest) return { ok: false, error: "pull_request_not_found" };
  return { ok: true, data: digest };
}

/** The newest commits on a branch, tag or commit, optionally only those touching one path. Read only. */
export async function readCommitHistoryForAgent(input: { owner: string; repo: string; ref: string; path?: string; installationToken: string }): Promise<GithubWriteResult<{ commits: AgentCommitSummary[]; more: boolean }>> {
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const query = `sha=${encodeURIComponent(input.ref)}${input.path ? `&path=${encodeURIComponent(input.path)}` : ""}&per_page=${DIGEST_LIMITS.commits + 1}`;
  const commits = await gh<unknown>(`${base}/commits?${query}`, input.installationToken);
  if (!commits.ok) return commits;
  return { ok: true, data: commitListDigest(commits.data) };
}

/** What `head` has that `base` does not: its commits and the files they change, with diffs. Read only. */
export async function compareRefsForAgent(input: { owner: string; repo: string; base: string; head: string; installationToken: string }): Promise<GithubWriteResult<CompareDigest>> {
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const compare = await gh<unknown>(`${base}/compare/${encodeURIComponent(input.base)}...${encodeURIComponent(input.head)}?per_page=${DIGEST_LIMITS.commits}`, input.installationToken);
  if (!compare.ok) return compare;
  return { ok: true, data: compareDigest(compare.data) };
}
