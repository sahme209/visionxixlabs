/**
 * Pure: what each waiting approval is, in plain words, and when one is no longer needed.
 *
 * The approvals queue (desktop Deployments → Approvals, cockpit Governance → Approvals) shows every
 * request as: what it is (pull request title and number, or the deploy's reason), where it goes,
 * who asked, what approving does and how long it has waited. Merge requests for GitHub pull requests
 * close themselves once the pull request is merged or closed, or a newer push replaced the commit
 * they cover (lib/releaseops/approvalQueue.ts applies this).
 */

import { exceptionRuleNames, parseExceptionReason } from "../integrations/forgejo/exceptionReason";

/** "change" is a secret, flag or other settings change (V19 Secrets, V19 Flags, /api/v1/changes): it reuses deploy approvals under a "change:<kind>:<key>" pseudo-repository. */
/** "exception" lets one V19 Code pull request's head commit merge past named shape rules (lib/integrations/forgejo/mergeExceptions.ts). */
export type ApprovalKind = "merge" | "deploy" | "bypass" | "change" | "exception";

/** The reason every automatic and asked-for merge request starts with: "Merge owner/name#12 into main: Title". */
export interface MergeReason { owner: string; name: string; number: number; targetBranch: string; title: string }

const MERGE_REASON = /^Merge ([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})#(\d{1,9}) into ([^:\n]{1,255}): ([\s\S]*)$/;

export function parseMergeReason(reason: string | null | undefined): MergeReason | null {
  const match = MERGE_REASON.exec((reason ?? "").trim());
  if (!match) return null;
  const number = Number(match[3]);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  return { owner: match[1]!, name: match[2]!, number, targetBranch: match[4]!.trim(), title: match[5]!.trim() || `Pull request #${number}` };
}

export function approvalKind(kind: string | null | undefined, repositoryFullName?: string | null): ApprovalKind {
  if (kind === "merge" || kind === "bypass" || kind === "change" || kind === "exception") return kind;
  return repositoryFullName?.startsWith("change:") ? "change" : "deploy";
}

/** What a "change:<kind>:<key>" approval changes, in words. */
const CHANGE_WORDS: Record<string, string> = {
  secret: "secret", feature_flag: "flag", config: "configuration", policy: "policy", database: "database", iam: "access (IAM)", network: "network", infrastructure: "infrastructure", deploy_process: "deploy process", other: "settings",
};
export function changeApprovalWhat(repositoryFullName: string): string {
  const kind = repositoryFullName.split(":")[1] ?? "";
  return CHANGE_WORDS[kind] ?? "settings";
}

/** Where the change lives: "github", "forgejo" (V19 Code), or null for a plain owner/name deploy. */
export function approvalProvider(repositoryFullName: string): "github" | "forgejo" | null {
  if (repositoryFullName.startsWith("github:")) return "github";
  if (repositoryFullName.startsWith("forgejo:")) return "forgejo";
  return null;
}

/** Where V19 shows a GitHub pull request (cockpit); the merge check's status links here too. */
export function githubPullReviewPath(owner: string, name: string, number: number): string {
  return `/control/pulls/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${number}`;
}

/** owner/name without the provider prefix. */
export function repositoryName(repositoryFullName: string): string {
  return repositoryFullName.replace(/^(github|forgejo):/, "");
}

export interface PullState { open: boolean; merged: boolean; headSha: string }

export type StaleReason = "merged" | "closed" | "superseded";

/**
 * Whether a pending merge request can still matter. Null means keep it: the pull request is open on the
 * same commit, or V19 couldn't read it (an unreadable pull request is never a reason to close a request).
 */
export function staleMergeApproval(row: { commitSha: string }, number: number, pull: PullState | null): { reason: StaleReason; note: string } | null {
  if (!pull) return null;
  if (pull.merged) return { reason: "merged", note: `Closed by V19: pull request #${number} was merged, so this approval is no longer needed.` };
  if (!pull.open) return { reason: "closed", note: `Closed by V19: pull request #${number} was closed without merging.` };
  if (/^[a-f0-9]{40}$/.test(pull.headSha) && pull.headSha !== row.commitSha) return { reason: "superseded", note: `Closed by V19: a newer commit (${pull.headSha.slice(0, 7)}) replaced ${row.commitSha.slice(0, 7)} on pull request #${number}. The newer commit gets its own request.` };
  return null;
}

/** Who asked, in words. `people` maps V19 user ids to a display name or email. */
export function requesterLabel(requestedBy: string, people: ReadonlyMap<string, string>): { label: string; automatic: boolean } {
  if (requestedBy.startsWith("github:")) return { label: `${requestedBy.slice(7)} on GitHub`, automatic: true };
  const person = people.get(requestedBy);
  return { label: person ?? "Someone no longer in this workspace", automatic: false };
}

export interface ApprovalSummary {
  kind: ApprovalKind;
  /** The headline: the pull request title, or the deploy's reason. */
  title: string;
  /** Pull request number when the request is for one. */
  number: number | null;
  repository: string;
  targetBranch: string | null;
  /** One sentence: what pressing Approve does. */
  approving: string;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

export function summarizeApproval(row: { kind: string; repositoryFullName: string; commitSha: string; reason: string }, environmentName: string, requester: string): ApprovalSummary {
  const kind = approvalKind(row.kind, row.repositoryFullName);
  if (kind === "change") {
    const what = changeApprovalWhat(row.repositoryFullName);
    return { kind, repository: `V19 ${what} change`, number: null, targetBranch: null, title: clip(row.reason || `A ${what} change`, 160), approving: `Lets V19 make this ${what} change in ${environmentName} for ${requester}, once, when the environment's rules allow it. Nothing is deployed and no code changes.` };
  }
  const repository = repositoryName(row.repositoryFullName);
  const commit = row.commitSha.slice(0, 7);
  if (kind === "merge") {
    const parsed = parseMergeReason(row.reason);
    const where = approvalProvider(row.repositoryFullName) === "forgejo" ? " on V19 Code" : "";
    return {
      kind, repository, number: parsed?.number ?? null, targetBranch: parsed?.targetBranch ?? null,
      title: clip(parsed?.title ?? `Merge ${repository} @ ${commit}`, 160),
      approving: `Lets ${parsed ? `#${parsed.number}` : "this change"} merge into ${parsed?.targetBranch ?? "its branch"}${where} at commit ${commit}, which feeds ${environmentName}. It doesn't deploy anything.`,
    };
  }
  if (kind === "exception") {
    const parsed = parseExceptionReason(row.reason);
    const rules = parsed ? exceptionRuleNames(parsed.rules) : "some merge rules";
    return {
      kind, repository, number: parsed?.number ?? null, targetBranch: parsed?.targetBranch ?? null,
      title: clip(parsed ? `Exception from ${rules}: ${parsed.why}` : row.reason || `Exception to merge rules for ${repository}`, 160),
      approving: `Lets ${parsed ? `#${parsed.number}` : "this pull request"} merge into ${parsed?.targetBranch ?? "its branch"} on V19 Code at commit ${commit} without ${rules} for ${environmentName}, for 24 hours or until a new push. Review, approvals, tests, change tickets, code owners and credential checks still apply. It doesn't deploy anything.`,
    };
  }
  if (kind === "bypass") {
    return { kind, repository, number: null, targetBranch: null, title: clip(row.reason || `Emergency deploy of ${repository}`, 160), approving: `Lets ${requester} make one emergency deployment of ${commit} to ${environmentName} within the hour, skipping policy, checks, rings, windows and change tickets.` };
  }
  return { kind, repository, number: null, targetBranch: null, title: clip(row.reason || `Deploy ${repository}`, 160), approving: `Lets ${requester} deploy ${repository} at ${commit} to ${environmentName} once, within 24 hours.` };
}

/** The order and names of the queue's groups: the riskiest first. */
export const APPROVAL_GROUPS: ReadonlyArray<{ kind: ApprovalKind; label: string }> = [
  { kind: "bypass", label: "Emergency bypasses" },
  { kind: "exception", label: "Exceptions to merge rules" },
  { kind: "deploy", label: "Deployments" },
  { kind: "change", label: "Secret, flag and settings changes" },
  { kind: "merge", label: "Pull requests to merge" },
];

export function groupApprovals<T extends { kind?: string | null; repositoryFullName?: string | null }>(items: readonly T[]): Array<{ kind: ApprovalKind; label: string; items: T[] }> {
  return APPROVAL_GROUPS.map((group) => ({ ...group, items: items.filter((item) => approvalKind(item.kind, item.repositoryFullName) === group.kind) })).filter((group) => group.items.length > 0);
}

/** "just now", "12 min", "3 h", "2 days". */
export function waitedFor(createdAt: string | Date, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(createdAt).getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** Shown when the person reading wrote or committed part of the change: their approval can't count. */
export function wroteChangeSentence(number: number | null): string {
  return `You wrote or committed part of ${number ? `#${number}` : "this change"}, so your approval can't count: someone else on the team has to approve it (two-person rule). You can still reject or dismiss it.`;
}

/** Whether `email` is among the change's commit emails (case-insensitive). */
export function emailWroteChange(email: string | null | undefined, writers: readonly string[]): boolean {
  const mine = (email ?? "").trim().toLowerCase();
  return mine.length > 0 && writers.some((writer) => writer.trim().toLowerCase() === mine);
}

/** Statuses that end a request without it being used. */
export const CLOSED_STATUS_LABEL: Readonly<Record<string, string>> = {
  closed: "Closed by V19: no longer needed",
  dismissed: "Dismissed",
};

/**
 * Urgency of a waiting approval, so the one that most needs a careful look is read first. Lower ranks first:
 * 0 Reach says something went wrong where it lands (open incident, last release went wrong),
 * 1 it expires within two hours, 2 Reach says look closer (a bad release in the last ten, rollback needs a plan),
 * 3 everything else, including approvals Reach couldn't read. Ties: the one that waited longest first.
 * `tone` comes from lib/reach/reach.ts reachGlance; this kernel never reads Reach itself.
 */
export type UrgencyTone = "bad" | "wait" | "ok" | "none";
export const EXPIRES_SOON_MS = 2 * 60 * 60 * 1000;

export function approvalUrgency(item: { tone?: UrgencyTone | null; expiresAt: string | Date }, now: Date = new Date()): { rank: number; expiresSoon: string | null } {
  const left = new Date(item.expiresAt).getTime() - now.getTime();
  const expiresSoon = left > 0 && left <= EXPIRES_SOON_MS ? expiresIn(left) : null;
  const rank = item.tone === "bad" ? 0 : expiresSoon ? 1 : item.tone === "wait" ? 2 : 3;
  return { rank, expiresSoon };
}

/** "Expires in 40 min", "Expires in 2 h". */
function expiresIn(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes < 60 ? `Expires in ${minutes} min` : `Expires in ${Math.round(minutes / 60)} h`;
}

/** Stable sort by urgency, then by who waited longest. Does not move items between groups. */
export function sortByUrgency<T>(items: readonly T[], facts: (item: T) => { tone?: UrgencyTone | null; expiresAt: string | Date; createdAt: string | Date }, now: Date = new Date()): T[] {
  return items
    .map((item, index) => { const f = facts(item); return { item, index, rank: approvalUrgency(f, now).rank, created: new Date(f.createdAt).getTime() }; })
    .sort((a, b) => a.rank - b.rank || a.created - b.created || a.index - b.index)
    .map((entry) => entry.item);
}
