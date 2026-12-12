import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { createGithubMergeCheckClient } from "@/lib/connectors/github/githubMergeCheckClient";
import { emailWroteChange, parseMergeReason, repositoryName, requesterLabel, staleMergeApproval } from "./approvalQueueKernel";

/**
 * IO for the approvals queue (desktop Deployments → Approvals, cockpit Governance → Approvals).
 *
 *  - Pending merge requests for GitHub pull requests close themselves (status "closed", with the reason)
 *    when the pull request was merged or closed, or a newer push replaced the commit they cover. Run
 *    when the queue is read and by the 5-minute merge check, so a merged pull request never waits.
 *  - The queue says, for each pull request, its title, number, link and author, and whether the person
 *    reading wrote or committed part of it (then their approval can't count: two-person rule).
 *  - Dismissing a request: an approver (or the requester) closes it with a reason without approving or
 *    rejecting it. A dismissed merge request isn't asked again for the same commit; a new push asks again.
 */

export interface QueuePull {
  number: number;
  title: string;
  url: string;
  author: string;
  targetBranch: string;
  open: boolean;
  merged: boolean;
  headSha: string;
  /** Commit emails, for "you wrote this" (lower case). Empty when not read. */
  writers: string[];
}

const pullKey = (repository: string, number: number) => `${repository.toLowerCase()}#${number}`;

async function withBudget<T>(work: (signal: AbortSignal) => Promise<T>, ms: number, fallback: T): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await work(controller.signal); } catch { return fallback; } finally { clearTimeout(timer); }
}

/**
 * Reads the GitHub pull requests behind the pending merge requests, closes the ones no longer needed and
 * returns what it read, by `owner/name#number`. Best-effort and bounded: at most `maxPulls` pull requests,
 * within `budgetMs`; a pull request V19 can't read stays as it is.
 */
export async function reconcileGithubMergeApprovals(organizationId: string, opts: { maxPulls?: number; budgetMs?: number; withWriters?: boolean; actorUserId?: string | null } = {}): Promise<Map<string, QueuePull>> {
  const pulls = new Map<string, QueuePull>();
  const rows = await prisma.deployApprovalRequest.findMany({
    where: { organizationId, kind: "merge", status: "pending", repositoryFullName: { startsWith: "github:" } },
    orderBy: { createdAt: "desc" }, take: 100,
    select: { id: true, environmentId: true, repositoryFullName: true, commitSha: true, reason: true },
  }).catch(() => [] as Array<{ id: string; environmentId: string; repositoryFullName: string; commitSha: string; reason: string }>);
  if (rows.length === 0) return pulls;
  // One read per pull request, newest first.
  const wanted = new Map<string, { owner: string; name: string; number: number; rows: typeof rows }>();
  for (const row of rows) {
    const parsed = parseMergeReason(row.reason);
    const [owner, name] = repositoryName(row.repositoryFullName).split("/");
    if (!parsed || !owner || !name) continue;
    const key = pullKey(`${owner}/${name}`, parsed.number);
    const entry = wanted.get(key) ?? { owner, name, number: parsed.number, rows: [] };
    entry.rows.push(row);
    wanted.set(key, entry);
  }
  const targets = [...wanted.entries()].slice(0, opts.maxPulls ?? 25);
  await withBudget(async (signal) => {
    const tokens = new Map<string, Promise<string | null>>();
    const tokenFor = (owner: string, name: string) => {
      const key = `${owner}/${name}`.toLowerCase();
      if (!tokens.has(key)) tokens.set(key, resolveTenantScopedToken(organizationId, { owner, repo: name }).then((r) => (r.ok ? r.token : null), () => null));
      return tokens.get(key)!;
    };
    // Five at a time keeps GitHub happy and the queue quick.
    for (let i = 0; i < targets.length; i += 5) {
      if (signal.aborted) break;
      await Promise.all(targets.slice(i, i + 5).map(async ([key, target]) => {
        const token = await tokenFor(target.owner, target.name);
        if (!token || signal.aborted) return;
        try {
          const client = createGithubMergeCheckClient(token, { owner: target.owner, name: target.name }, { signal });
          const pull = await client.getPullRequest(target.number);
          if (!pull) return;
          let writers: string[] = [];
          if (opts.withWriters && pull.open) writers = await client.listCommitContributors(target.number).then((c) => [...c.emails], () => [] as string[]);
          pulls.set(key, { number: pull.number, title: pull.title, url: pull.htmlUrl, author: pull.authorLogin, targetBranch: pull.targetBranch, open: pull.open, merged: pull.merged, headSha: pull.headSha, writers });
          for (const row of target.rows) {
            const stale = staleMergeApproval(row, target.number, { open: pull.open, merged: pull.merged, headSha: pull.headSha });
            if (!stale) continue;
            const closed = await prisma.deployApprovalRequest.updateMany({ where: { id: row.id, organizationId, status: "pending" }, data: { status: "closed", decidedNote: stale.note } });
            if (closed.count !== 1) continue;
            await appendAuditEvent(prisma as unknown as AuditEventRepo, {
              organizationId, kind: "deploy_approval.auto_closed", subjectKind: "environment", subjectId: row.environmentId,
              summary: `Closed the merge approval request for ${target.owner}/${target.name}#${target.number} (${row.commitSha.slice(0, 12)}): ${stale.reason === "merged" ? "the pull request was merged" : stale.reason === "closed" ? "the pull request was closed" : `a newer commit ${pull.headSha.slice(0, 12)} replaced it`}`,
              actorUserId: opts.actorUserId ?? null,
              detailJson: { requestId: row.id, number: target.number, reason: stale.reason, headSha: pull.headSha, automatic: true },
            }).catch(() => undefined);
          }
        } catch { /* unreadable: leave the request as it is */ }
      }));
    }
  }, opts.budgetMs ?? 6_000, undefined);
  return pulls;
}

export interface QueueFacts {
  pull?: { number: number; title: string; url: string; author: string; targetBranch: string };
  requester: string;
  automatic: boolean;
  /** The reader wrote or committed part of the change: their approval can't count. */
  wroteIt?: boolean;
}

/** What the queue shows next to each request, beyond the stored row. */
export async function describeQueue(organizationId: string, rows: ReadonlyArray<{ id: string; repositoryFullName: string; reason: string; requestedBy: string }>, pulls: ReadonlyMap<string, QueuePull>, viewerEmail: string | null): Promise<Map<string, QueueFacts>> {
  const ids = [...new Set(rows.map((row) => row.requestedBy).filter((id) => !id.startsWith("github:")))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
  const people = new Map(users.map((user) => [user.id, user.name || user.email || "A member"]));
  const facts = new Map<string, QueueFacts>();
  for (const row of rows) {
    const who = requesterLabel(row.requestedBy, people);
    const parsed = parseMergeReason(row.reason);
    const pull = parsed ? pulls.get(pullKey(repositoryName(row.repositoryFullName), parsed.number)) : undefined;
    facts.set(row.id, {
      requester: who.label, automatic: who.automatic,
      ...(pull ? { pull: { number: pull.number, title: pull.title, url: pull.url, author: pull.author, targetBranch: pull.targetBranch } } : {}),
      ...(pull && emailWroteChange(viewerEmail, pull.writers) ? { wroteIt: true } : {}),
    });
  }
  return facts;
}

export type DismissResult = { ok: true; status: "dismissed" } | { ok: false; httpStatus: number; error: string };

/**
 * Close one pending request without approving or rejecting it ("not needed", "duplicate"). Who may: the
 * people who may decide it (its approver group, or owners and admins) and the person who asked. A reason
 * is required and recorded. Dismissing never counts as an approval.
 */
export async function dismissDeployApproval(input: { organizationId: string; userId: string; roles: string[]; id: string; note?: unknown }): Promise<DismissResult> {
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 2000) : "";
  if (note.length < 3) return { ok: false, httpStatus: 400, error: "dismiss_reason_required" };
  try {
    const row = await prisma.deployApprovalRequest.findFirst({ where: { id: input.id, organizationId: input.organizationId }, select: { id: true, status: true, approverGroupId: true, requestedBy: true, environmentId: true, repositoryFullName: true, commitSha: true, kind: true } });
    if (!row) return { ok: false, httpStatus: 404, error: "request_not_found" };
    if (row.status !== "pending") return { ok: false, httpStatus: 409, error: "request_not_pending" };
    let allowed = row.requestedBy === input.userId;
    if (!allowed && row.approverGroupId) {
      const group = await prisma.approverGroup.findFirst({ where: { id: row.approverGroupId, organizationId: input.organizationId }, select: { memberUserIds: true } });
      allowed = Boolean(group?.memberUserIds.includes(input.userId));
    } else if (!allowed) allowed = input.roles.includes("owner") || input.roles.includes("admin");
    if (!allowed) return { ok: false, httpStatus: 403, error: row.approverGroupId ? "not_in_approver_group" : "workspace_admin_required" };
    const done = await prisma.deployApprovalRequest.updateMany({ where: { id: row.id, organizationId: input.organizationId, status: "pending" }, data: { status: "dismissed", decidedNote: note } });
    if (done.count !== 1) return { ok: false, httpStatus: 409, error: "request_not_pending" };
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId, kind: "deploy_approval.dismissed", subjectKind: "environment", subjectId: row.environmentId,
      summary: `Dismissed the ${row.kind === "merge" ? "merge" : row.kind === "bypass" ? "emergency bypass" : row.kind === "exception" ? "merge rule exception" : "deploy"} approval request for ${row.repositoryFullName}@${row.commitSha.slice(0, 12)}: ${note.slice(0, 200)}`,
      actorUserId: input.userId, detailJson: { requestId: row.id, kind: row.kind, note },
    }).catch(() => undefined);
    return { ok: true, status: "dismissed" };
  } catch {
    return { ok: false, httpStatus: 503, error: "deploy_approvals_unavailable" };
  }
}

/**
 * Before an approval of a GitHub merge request is saved: would the merge check count it? It doesn't when
 * the approver's email is on one of the pull request's commits (nobody approves what they wrote). Saving
 * such an approval would mark the request approved while the pull request stays blocked, so refuse it and
 * say why. Null when it would count, or when GitHub can't be read (the merge check decides then).
 */
export async function mergeApprovalWouldNotCount(organizationId: string, userId: string, row: { repositoryFullName: string; reason: string }): Promise<{ error: "approver_wrote_change"; message: string } | null> {
  if (!row.repositoryFullName.startsWith("github:")) return null;
  const parsed = parseMergeReason(row.reason);
  const [owner, name] = repositoryName(row.repositoryFullName).split("/");
  if (!parsed || !owner || !name) return null;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }).catch(() => null);
  if (!user?.email) return null;
  const writers = await withBudget(async (signal) => {
    const token = await resolveTenantScopedToken(organizationId, { owner, repo: name });
    if (!token.ok) return [] as string[];
    return [...(await createGithubMergeCheckClient(token.token, { owner, name }, { signal }).listCommitContributors(parsed.number)).emails];
  }, 5_000, [] as string[]);
  if (!emailWroteChange(user.email, writers)) return null;
  return { error: "approver_wrote_change", message: `Your email is on a commit in #${parsed.number}, so your approval can't count: the V19 merge check needs someone who didn't write the change (two-person rule). Ask another owner or admin to approve it, or reject or dismiss it.` };
}
