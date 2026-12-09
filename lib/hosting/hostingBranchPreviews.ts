/**
 * V19 Hosting branch previews: every push to a chosen branch gets its own preview at a stable address that
 * follows the branch, like Vercel's branch URLs. Pure rules, safe in the browser; IO in hostingApps.ts (pushes),
 * hostingRoutingStore.ts (the setting) and hostingStore.ts (idle expiry).
 *
 * The setting lives in the app's routing JSON (`routing.branchPreviews = { branches: string[], domains?: [{ branch,
 * domain }] }`), kept when the routing rules are saved. A branch can also have its own custom domain (like Vercel's
 * "assign a domain to a Git branch"): its preview answers on that domain too, from the next push or save on. A branch preview is a "preview" rollout without a pull request number, on the app's
 * preview server, with the same rules as pull-request previews: plain variables only, never V19 secrets.
 */
import { validBranch } from "@/lib/hosting/hostingOps";

export const MAX_BRANCH_PATTERNS = 10;
/** Live branch previews per app; a push to an eleventh branch retires the one pushed to longest ago. */
export const MAX_BRANCH_PREVIEWS = 10;
/** A branch preview nobody pushed to for this long is removed. */
export const BRANCH_PREVIEW_IDLE_DAYS = 14;

const PATTERN_RE = /^[A-Za-z0-9._*][A-Za-z0-9._/*-]{0,99}$/;

/** Branches that can have their own custom domain. */
export const MAX_BRANCH_DOMAINS = 5;
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export interface BranchDomain { branch: string; domain: string }
export interface BranchPreviews { branches: string[]; domains: BranchDomain[] }
export const NO_BRANCH_PREVIEWS: BranchPreviews = { branches: [], domains: [] };

function branchDomainOk(x: unknown): x is BranchDomain {
  if (!x || typeof x !== "object") return false;
  const d = x as Record<string, unknown>;
  return typeof d.branch === "string" && validBranch(d.branch) && typeof d.domain === "string" && DOMAIN_RE.test(d.domain);
}

/** A branch name or a pattern where `*` stands for anything (including "/"): "feature/*", "*". */
export function branchPatternOk(p: unknown): p is string {
  return typeof p === "string" && PATTERN_RE.test(p) && !p.includes("..") && !p.includes("//") && !p.endsWith("/") && !p.endsWith(".lock");
}

/** What was saved; anything that isn't a valid pattern is dropped. */
export function branchPreviewsOf(routing: unknown): BranchPreviews {
  const r = routing && typeof routing === "object" && !Array.isArray(routing) ? (routing as Record<string, unknown>).branchPreviews : null;
  const list = r && typeof r === "object" && !Array.isArray(r) ? (r as Record<string, unknown>).branches : null;
  if (!Array.isArray(list)) return NO_BRANCH_PREVIEWS;
  const branches = [...new Set(list.filter(branchPatternOk))].slice(0, MAX_BRANCH_PATTERNS);
  const rawDomains = (r as Record<string, unknown>).domains;
  const domains: BranchDomain[] = [];
  for (const d of Array.isArray(rawDomains) ? rawDomains : []) {
    if (domains.length >= MAX_BRANCH_DOMAINS || !branchDomainOk(d) || !branchMatches(branches, d.branch)) continue;
    if (domains.some((x) => x.branch === d.branch || x.domain === d.domain)) continue;
    domains.push({ branch: d.branch, domain: d.domain });
  }
  return { branches, domains };
}

export type BranchPreviewsError =
  | "branch_previews_invalid" | "too_many_branch_patterns"
  | "branch_domain_invalid" | "too_many_branch_domains" | "branch_domain_not_previewed" | "branch_domain_repeated";

/**
 * `raw` is the list of branch patterns; `rawDomains` (optional) the branch → custom domain pairs. A domain needs an
 * exact branch name (not a pattern) that the patterns cover, each branch and each domain at most once.
 */
export function validateBranchPreviews(raw: unknown, rawDomains: unknown = []): { ok: true; value: BranchPreviews } | { ok: false; error: BranchPreviewsError } {
  if (!Array.isArray(raw)) return { ok: false, error: "branch_previews_invalid" };
  const list = raw.map((x) => (typeof x === "string" ? x.trim() : x)).filter((x) => x !== "");
  if (!list.every(branchPatternOk)) return { ok: false, error: "branch_previews_invalid" };
  const unique = [...new Set(list as string[])];
  if (unique.length > MAX_BRANCH_PATTERNS) return { ok: false, error: "too_many_branch_patterns" };
  if (rawDomains === undefined || rawDomains === null) rawDomains = [];
  if (!Array.isArray(rawDomains)) return { ok: false, error: "branch_domain_invalid" };
  if (rawDomains.length > MAX_BRANCH_DOMAINS) return { ok: false, error: "too_many_branch_domains" };
  const domains: BranchDomain[] = [];
  for (const x of rawDomains) {
    const d = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
    const pair = { branch: typeof d.branch === "string" ? d.branch.trim() : d.branch, domain: typeof d.domain === "string" ? d.domain.trim().toLowerCase().replace(/\.$/, "") : d.domain };
    if (!branchDomainOk(pair)) return { ok: false, error: "branch_domain_invalid" };
    if (!branchMatches(unique, pair.branch)) return { ok: false, error: "branch_domain_not_previewed" };
    if (domains.some((y) => y.branch === pair.branch || y.domain === pair.domain)) return { ok: false, error: "branch_domain_repeated" };
    domains.push(pair);
  }
  return { ok: true, value: { branches: unique, domains } };
}

/** The custom domain chosen for `branch`, if any. */
export function branchDomainOf(b: BranchPreviews, branch: string): string | null {
  return b.domains.find((d) => d.branch === branch)?.domain ?? null;
}

export function branchMatches(patterns: readonly string[], branch: string): boolean {
  return patterns.some((p) => {
    if (!p.includes("*")) return p === branch;
    const re = new RegExp(`^${p.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    return re.test(branch);
  });
}

/** 32-bit FNV-1a, enough to keep two branches that slug the same apart. */
function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36).padStart(7, "0").slice(-6);
}

/** The slot (and so the address) a branch keeps across pushes: "web-b-feature-login-1x2y3z". At most 48 characters. */
export function branchPreviewSlot(appSlug: string, branch: string): string {
  const suffix = `-${fnv(branch)}`;
  const prefix = `${appSlug}-b-`;
  const room = Math.max(1, 48 - prefix.length - suffix.length);
  const middle = branch.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, room).replace(/-+$/, "") || "x";
  return `${prefix}${middle}${suffix}`;
}

export function describeBranchPreviews(b: BranchPreviews): string {
  if (!b.branches.length) return "Off: only pull requests get previews";
  const own = b.domains.length ? `; ${b.domains.map((d) => `${d.branch} on ${d.domain}`).join(", ")}` : "";
  if (b.branches.includes("*")) return `Every branch gets a preview at its own address${own}`;
  return `Branches matching ${b.branches.join(", ")} get a preview at their own address${own}`;
}

export type BranchPushDecision =
  | { action: "build"; installationId: string; repositoryFullName: string; branch: string; commitSha: string; title: string }
  | { action: "remove"; installationId: string; repositoryFullName: string; branch: string }
  | { action: "ignore"; reason: string };

interface PushPayload { ref?: unknown; after?: unknown; deleted?: unknown; installation?: { id?: unknown }; repository?: { full_name?: unknown }; head_commit?: { message?: unknown } | null }
const REPOSITORY_RE = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;

/** A GitHub push: build the branch's preview, remove it when the branch was deleted, or nothing. */
export function branchPushDecision(payload: unknown): BranchPushDecision {
  const p = (payload && typeof payload === "object" ? payload : {}) as PushPayload;
  const ref = typeof p.ref === "string" ? p.ref : "";
  if (!ref.startsWith("refs/heads/")) return { action: "ignore", reason: "not_a_branch" };
  const branch = ref.slice("refs/heads/".length);
  const installationId = typeof p.installation?.id === "number" && Number.isSafeInteger(p.installation.id) ? String(p.installation.id) : "";
  const repositoryFullName = typeof p.repository?.full_name === "string" ? p.repository.full_name.toLowerCase() : "";
  if (!installationId || !REPOSITORY_RE.test(repositoryFullName) || !validBranch(branch)) return { action: "ignore", reason: "not_a_push" };
  if (p.deleted === true) return { action: "remove", installationId, repositoryFullName, branch };
  const commitSha = typeof p.after === "string" && /^[0-9a-f]{40}$/.test(p.after) && !/^0+$/.test(p.after) ? p.after : "";
  if (!commitSha) return { action: "ignore", reason: "no_commit" };
  const message = typeof p.head_commit?.message === "string" ? p.head_commit.message : "";
  const title = (message.split("\n")[0] ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200);
  return { action: "build", installationId, repositoryFullName, branch, commitSha, title };
}

export type BranchPreviewSkip = "not_chosen" | "auto_deploys" | "has_pull_request" | "already_built";

/**
 * Whether a push to `branch` builds a branch preview. A branch an environment auto-deploys from gets that deploy
 * instead, and a branch with an open pull request already has that pull request's preview.
 */
export function branchPreviewSkip(input: { patterns: readonly string[]; branch: string; autoDeployBranches: readonly string[]; openPullRequestPreview: boolean; sameCommitLive: boolean }): BranchPreviewSkip | null {
  if (!branchMatches(input.patterns, input.branch)) return "not_chosen";
  if (input.autoDeployBranches.includes(input.branch)) return "auto_deploys";
  if (input.openPullRequestPreview) return "has_pull_request";
  if (input.sameCommitLive) return "already_built";
  return null;
}

/** Slots to retire so at most `max` branch previews stay live: the ones pushed to longest ago go first. */
export function branchSlotsToRetire(live: ReadonlyArray<{ slot: string; lastPushAt: Date }>, keepSlot: string, max = MAX_BRANCH_PREVIEWS): string[] {
  const others = live.filter((l) => l.slot !== keepSlot).sort((a, b) => b.lastPushAt.getTime() - a.lastPushAt.getTime());
  return others.slice(Math.max(0, max - 1)).map((l) => l.slot);
}

/** Slots whose newest push is older than `days` (rows in any order). */
export function idleBranchSlots(rows: ReadonlyArray<{ slot: string; createdAt: Date }>, now: Date, days = BRANCH_PREVIEW_IDLE_DAYS): string[] {
  const newest = new Map<string, number>();
  for (const r of rows) newest.set(r.slot, Math.max(newest.get(r.slot) ?? 0, r.createdAt.getTime()));
  return [...newest.entries()].filter(([, at]) => now.getTime() - at > days * 86_400_000).map(([slot]) => slot);
}
