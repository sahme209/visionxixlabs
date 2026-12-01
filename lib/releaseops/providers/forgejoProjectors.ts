/**
 * Self-hosted Git (Forgejo / Gitea) → discovery-row projectors.
 *
 * Phase 1 of the "no GitHub dependency" plan: V19 governance must work
 * the same whether a customer's code lives on GitHub, GitLab, Azure
 * DevOps or their own self-hosted Forgejo / Gitea server. Forgejo and
 * Gitea share the same `/api/v1` REST shapes, so one projector set
 * covers both.
 *
 * Maps pull requests, releases and Actions runs into the same
 * UpsertPrInput / UpsertReleaseTagInput / UpsertWorkflowRunInput rows the
 * GitHub and GitLab projectors produce. Pure functions; no I/O.
 */

import type {
  UpsertPrInput,
  UpsertReleaseTagInput,
  UpsertWorkflowRunInput,
  PrState,
  CiStatus,
  WorkflowRunStatus,
  WorkflowRunConclusion,
} from "../gitDiscoveryRepo";
import { classifyRunKind } from "./githubProjectors";

export type SelfHostedGitFlavor = "forgejo" | "gitea";

type Context = { organizationId: string; repositoryId: string };

/* ──────────────────────────────────────────────────────────────────
   Pull request → PR row.
   ────────────────────────────────────────────────────────────── */

/** Combined commit status state from /repos/{o}/{r}/commits/{sha}/status. */
export type ForgejoCombinedStatus = "pending" | "success" | "error" | "failure" | "warning";

export interface ForgejoPullRequestPayload {
  number: number;
  title: string;
  body?: string | null;
  state: "open" | "closed";
  merged?: boolean;
  merged_at?: string | null;
  merged_by?: { login: string } | null;
  head: { ref: string; sha: string };
  base: { ref: string };
  html_url: string;
  labels?: ReadonlyArray<{ name: string }>;
  /** Counted by the caller from /pulls/{n}/reviews (APPROVED, not dismissed/stale). */
  approvalsObservedCount?: number;
  /** From branch protection `required_approvals`. */
  approvalsRequiredCount?: number;
  /** Forgejo/Gitea can block on CODEOWNERS reviews; caller resolves it. */
  codeownersApproved?: boolean;
  /** Combined status of the head commit, when fetched. */
  headCombinedStatus?: ForgejoCombinedStatus | null;
}

export function projectForgejoPullRequest(
  payload: ForgejoPullRequestPayload,
  context: Context,
): UpsertPrInput {
  const body = payload.body ?? "";
  const labels = (payload.labels ?? []).map((l) => l.name);
  return {
    organizationId: context.organizationId,
    repositoryId: context.repositoryId,
    number: payload.number,
    title: payload.title,
    state: projectForgejoPrState(payload),
    sourceBranch: payload.head.ref,
    targetBranch: payload.base.ref,
    commitShaHead: payload.head.sha,
    mergedAt: payload.merged_at ? new Date(payload.merged_at) : null,
    mergedByUserId: payload.merged_by?.login ?? null,
    linkedStories: extractStories(body, labels),
    linkedTickets: extractTickets(body, labels),
    approvalsRequiredCount: payload.approvalsRequiredCount ?? 0,
    approvalsObservedCount: payload.approvalsObservedCount ?? 0,
    codeownersApproved: payload.codeownersApproved ?? false,
    ciStatus: projectForgejoCombinedStatus(payload.headCombinedStatus ?? null),
    webUrl: payload.html_url,
  };
}

function projectForgejoPrState(p: ForgejoPullRequestPayload): PrState {
  if (p.merged || p.merged_at) return "merged";
  if (p.state === "closed") return "closed";
  return "open";
}

export function projectForgejoCombinedStatus(s: ForgejoCombinedStatus | null): CiStatus {
  switch (s) {
    case "success": return "passing";
    case "failure":
    case "error":   return "failing";
    // "warning" is a non-blocking signal in Forgejo/Gitea, but V19 does not
    // treat it as a pass: a governed release needs an explicit success.
    case "warning":
    case "pending": return "pending";
    case null:      return "not_run";
  }
}

const STORY_PATTERN = /\b([A-Z]+-\d+)\b/g;
const TICKET_PREFIX = /^(CHG|INC|REQ)/;
const TICKET_PATTERN = /\b(CHG\d{4,}|INC\d{4,}|REQ\d{4,})\b/g;

function extractStories(body: string, labels: ReadonlyArray<string>): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(STORY_PATTERN)) if (!TICKET_PREFIX.test(m[1])) out.add(m[1]);
  for (const l of labels) if (/^[A-Z]+-\d+$/.test(l) && !TICKET_PREFIX.test(l)) out.add(l);
  return Array.from(out);
}

function extractTickets(body: string, labels: ReadonlyArray<string>): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(TICKET_PATTERN)) out.add(m[1]);
  for (const l of labels) if (/^(CHG|INC|REQ)\d{4,}$/.test(l)) out.add(l);
  return Array.from(out);
}

/* ──────────────────────────────────────────────────────────────────
   Release → ReleaseTagRecord.
   ────────────────────────────────────────────────────────────── */

export interface ForgejoReleasePayload {
  tag_name: string;
  /**
   * Commit the tag points at. The release object only carries
   * `target_commitish` (often a branch name), so the caller resolves the
   * real SHA from /repos/{o}/{r}/tags/{tag} and passes it here.
   */
  commitSha: string;
  created_at?: string;
  published_at?: string | null;
  body?: string | null;
  author?: { login: string } | null;
  prListSincePrevious?: ReadonlyArray<string>;
  commitListSincePrevious?: ReadonlyArray<string>;
}

export function projectForgejoRelease(
  payload: ForgejoReleasePayload,
  context: Context,
): UpsertReleaseTagInput {
  if (!/^[0-9a-f]{7,64}$/i.test(payload.commitSha)) {
    throw new Error(`Forgejo release ${payload.tag_name}: commitSha must be a resolved commit SHA`);
  }
  const createdAtIso = payload.published_at ?? payload.created_at ?? null;
  return {
    organizationId: context.organizationId,
    repositoryId: context.repositoryId,
    tagName: payload.tag_name,
    commitSha: payload.commitSha,
    createdAt: createdAtIso ? new Date(createdAtIso) : new Date(),
    taggerUserId: payload.author?.login ?? null,
    prListJson: payload.prListSincePrevious ? Array.from(payload.prListSincePrevious) : null,
    commitListJson: payload.commitListSincePrevious ? Array.from(payload.commitListSincePrevious) : null,
    diffAgainstPreviousProdJson: null,
    notes: payload.body ?? null,
  };
}

/* ──────────────────────────────────────────────────────────────────
   Actions run → WorkflowRunRecord.
   ────────────────────────────────────────────────────────────── */

/**
 * Forgejo/Gitea Actions run, from /repos/{o}/{r}/actions/runs.
 * Status uses the native run states; both servers expose them.
 */
export interface ForgejoActionRunPayload {
  id: number;
  /** Workflow file, e.g. ".forgejo/workflows/deploy.yml". */
  path: string;
  /** Display title of the run (workflow name or commit title). */
  name?: string | null;
  head_sha: string;
  head_branch?: string | null;
  status:
    | "unknown" | "waiting" | "blocked" | "queued" | "running"
    | "success" | "failure" | "cancelled" | "skipped";
  started_at?: string | null;
  completed_at?: string | null;
  html_url: string;
}

export function projectForgejoActionRun(
  payload: ForgejoActionRunPayload,
  context: Context,
): UpsertWorkflowRunInput {
  const [status, conclusion] = projectForgejoRunStatus(payload.status);
  const name = payload.name?.trim() || payload.path;
  return {
    organizationId: context.organizationId,
    repositoryId: context.repositoryId,
    workflowName: name,
    externalRunId: String(payload.id),
    status,
    conclusion,
    runKind: classifyRunKind(payload.path, name),
    commitSha: payload.head_sha,
    ref: payload.head_branch ?? null,
    startedAt: payload.started_at ? new Date(payload.started_at) : null,
    completedAt: payload.completed_at ? new Date(payload.completed_at) : null,
    webUrl: payload.html_url,
    artifactsJson: null,
  };
}

export function projectForgejoRunStatus(
  s: ForgejoActionRunPayload["status"],
): [WorkflowRunStatus, WorkflowRunConclusion | null] {
  switch (s) {
    // "unknown" is never treated as finished: an unreadable run must not
    // satisfy a deployment gate.
    case "unknown":
    case "waiting":
    case "blocked":
    case "queued":    return ["queued", null];
    case "running":   return ["in_progress", null];
    case "success":   return ["completed", "success"];
    case "failure":   return ["completed", "failure"];
    case "cancelled": return ["completed", "cancelled"];
    case "skipped":   return ["completed", "skipped"];
  }
}
