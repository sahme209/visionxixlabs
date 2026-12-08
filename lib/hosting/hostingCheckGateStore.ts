import "server-only";
/**
 * Git auto-deploy that waits for checks (hostingCheckGate.ts is the pure verdict). A push to an environment with
 * "Wait for checks" on is parked as the environment's pending commit (a newer push replaces it); it is looked at
 * again when GitHub reports a finished check or status for that commit, and every 5 minutes as a fallback. Passing
 * deploys it through every rule of the environment, exactly like an ordinary auto-deploy; failing or running past
 * the limit leaves it undeployed with the reason on the environment card and in the audit trail.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { deployOutcome, governedAppDeploy } from "@/lib/hosting/appDeploy";
import { checkGateVerdict, checkItems, shortSha, type GateVerdict } from "@/lib/hosting/hostingCheckGate";
import { readChecksForRef, resolveGitReference } from "@/lib/connectors/github/githubWriteClient";
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";

const SHA_RE = /^[0-9a-f]{40}$/;

type PushTarget = { id: string; organizationId: string; environmentId: string; appId: string | null; autoDeployUserId: string | null };

async function audit(organizationId: string, userId: string | null, kind: string, subjectId: string, summary: string, detailJson: Record<string, unknown>) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "hosting_app", subjectId, summary, actorUserId: userId, detailJson }).catch(() => undefined);
}
async function envName(organizationId: string, environmentId: string) {
  return (await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { name: true } }))?.name ?? "an environment";
}

/** One governed deploy of a pushed commit's branch, keyed by commit so a webhook and the sweep never deploy it twice. */
export async function startPushDeploy(t: PushTarget, branch: string, commitSha: string, why?: string) {
  const res = await governedAppDeploy({ organizationId: t.organizationId, userId: t.autoDeployUserId as string, appId: t.appId as string, idempotencyKey: `hosting-push:${t.id}:${commitSha}`, input: { environmentId: t.environmentId, ref: branch } }).catch(() => null);
  const outcome = res ? await deployOutcome(res) : { ok: false, error: "deploy_unavailable", status: 503, executionId: null, approvalRequired: false };
  const env = await envName(t.organizationId, t.environmentId);
  const lead = `Push to ${branch} (${commitSha.slice(0, 12)})${why ? ` ${why},` : ""}`;
  await audit(t.organizationId, t.autoDeployUserId, outcome.ok ? "hosting.auto_deploy_started" : "hosting.auto_deploy_refused", t.appId as string,
    outcome.ok ? `${lead} started a deploy to ${env}` : `${lead} did not deploy to ${env}: ${outcome.approvalRequired ? "an approval is required first" : (outcome.error ?? "refused")}`,
    { targetId: t.id, commitSha, executionId: outcome.executionId, error: outcome.error });
  return outcome;
}

/** Park a pushed commit until its checks pass. A newer push replaces an older waiting one. */
export async function queueForChecks(t: PushTarget, branch: string, commitSha: string, now = new Date()) {
  await prisma.hostingTarget.update({ where: { id: t.id }, data: {
    autoDeployPendingSha: commitSha, autoDeployPendingSince: now,
    autoDeployCheckState: "waiting", autoDeployCheckNote: `Waiting for checks to start on ${shortSha(commitSha)}`, autoDeployCheckAt: now,
  } });
  await audit(t.organizationId, t.autoDeployUserId, "hosting.auto_deploy_waiting", t.appId as string,
    `Push to ${branch} (${commitSha.slice(0, 12)}) waits for its checks before deploying to ${await envName(t.organizationId, t.environmentId)}`, { targetId: t.id, commitSha });
}

type Waiting = PushTarget & { repositoryFullName: string; autoDeployBranch: string | null; autoDeployWaitChecks: boolean; autoDeployPendingSha: string | null; autoDeployPendingSince: Date | null };

/** Clears the pending commit only if it is still the one this run looked at, so a newer push is never lost. */
async function settle(t: Waiting, sha: string, state: string, note: string, now: Date) {
  const r = await prisma.hostingTarget.updateMany({ where: { id: t.id, autoDeployPendingSha: sha }, data: {
    autoDeployPendingSha: null, autoDeployPendingSince: null, autoDeployCheckState: state, autoDeployCheckNote: note.slice(0, 300), autoDeployCheckAt: now,
  } });
  return r.count === 1;
}

export type GateRun = { targetId: string; outcome: "deploying" | "refused" | "held" | "gave_up" | "waiting" | "moved" | "unreadable" | "stale" | "deferred" };

/** Look at one environment's waiting commit and act on what GitHub says now. */
export async function evaluateWaitingTarget(t: Waiting, now = new Date()): Promise<GateRun> {
  const sha = t.autoDeployPendingSha;
  const branch = t.autoDeployBranch;
  if (!sha || !SHA_RE.test(sha) || !t.appId || !t.autoDeployUserId || !branch || !t.autoDeployWaitChecks) {
    // Auto-deploy or waiting was turned off while a commit waited: drop it quietly.
    if (sha) await prisma.hostingTarget.updateMany({ where: { id: t.id, autoDeployPendingSha: sha }, data: { autoDeployPendingSha: null, autoDeployPendingSince: null, autoDeployCheckState: null, autoDeployCheckNote: null, autoDeployCheckAt: now } });
    return { targetId: t.id, outcome: "stale" };
  }
  const [owner, repo] = t.repositoryFullName.split("/");
  const token = owner && repo ? await resolveTenantScopedToken(t.organizationId, { owner, repo }).catch(() => null) : null;
  const waited = now.getTime() - (t.autoDeployPendingSince ?? now).getTime();
  const unreadable = async (why: string) => {
    // GitHub can't be asked right now: keep waiting (and say so) until the limit, never deploy unchecked.
    const verdict: GateVerdict = waited >= 2 * 60 * 60_000 ? { kind: "give_up", note: `Not deployed: V19 couldn't read the checks of ${shortSha(sha)} for 2 hours (${why})` } : { kind: "wait", done: 0, total: 0, note: `Couldn't read the checks of ${shortSha(sha)} just now; trying again` };
    if (verdict.kind === "give_up") {
      if (await settle(t, sha, "gave_up", verdict.note, now)) await audit(t.organizationId, t.autoDeployUserId, "hosting.auto_deploy_held", t.appId as string, verdict.note, { targetId: t.id, commitSha: sha, reason: why });
      return { targetId: t.id, outcome: "gave_up" as const };
    }
    await prisma.hostingTarget.updateMany({ where: { id: t.id, autoDeployPendingSha: sha }, data: { autoDeployCheckNote: verdict.note, autoDeployCheckAt: now } });
    return { targetId: t.id, outcome: "unreadable" as const };
  };
  if (!token?.ok) return unreadable("no GitHub access to the repository");
  const digest = await readChecksForRef({ owner: owner as string, repo: repo as string, ref: sha, installationToken: token.token }).catch(() => null);
  if (!digest?.ok) return unreadable("GitHub didn't answer");
  const verdict = checkGateVerdict(checkItems(digest.data), sha, waited);

  if (verdict.kind === "wait") {
    await prisma.hostingTarget.updateMany({ where: { id: t.id, autoDeployPendingSha: sha }, data: { autoDeployCheckState: "waiting", autoDeployCheckNote: verdict.note, autoDeployCheckAt: now } });
    return { targetId: t.id, outcome: "waiting" };
  }
  if (verdict.kind === "hold" || verdict.kind === "give_up") {
    if (await settle(t, sha, verdict.kind === "hold" ? "held" : "gave_up", verdict.note, now)) {
      await audit(t.organizationId, t.autoDeployUserId, "hosting.auto_deploy_held", t.appId as string, `${verdict.note} (${await envName(t.organizationId, t.environmentId)})`,
        { targetId: t.id, commitSha: sha, ...(verdict.kind === "hold" ? { failedChecks: verdict.failed } : { reason: "checks_timed_out" }) });
    }
    return { targetId: t.id, outcome: verdict.kind === "hold" ? "held" : "gave_up" };
  }

  // Passed. Deploys take the branch, so make sure the branch still points at the commit that passed.
  const head = await resolveGitReference({ owner: owner as string, repo: repo as string, ref: branch, kind: "branch", installationToken: token.token }).catch(() => null);
  if (!head?.ok) return unreadable("the branch couldn't be read");
  if (head.data.commitSha !== sha) {
    const moved = await prisma.hostingTarget.updateMany({ where: { id: t.id, autoDeployPendingSha: sha }, data: {
      autoDeployPendingSha: head.data.commitSha, autoDeployPendingSince: now, autoDeployCheckState: "waiting",
      autoDeployCheckNote: `${branch} moved on to ${shortSha(head.data.commitSha)}; waiting for its checks`, autoDeployCheckAt: now,
    } });
    if (moved.count === 1) await audit(t.organizationId, t.autoDeployUserId, "hosting.auto_deploy_waiting", t.appId as string, `${branch} moved from ${sha.slice(0, 12)} to ${head.data.commitSha.slice(0, 12)} while checks ran; the newer commit now waits for its own checks`, { targetId: t.id, commitSha: head.data.commitSha, replaced: sha });
    return { targetId: t.id, outcome: "moved" };
  }
  // Claim the commit first so a webhook and the sweep arriving together deploy it once.
  if (!(await settle(t, sha, "deployed", `${verdict.note}; deploy started`, now))) return { targetId: t.id, outcome: "stale" };
  const outcome = await startPushDeploy(t, branch, sha, verdict.checked ? "passed its checks" : "has no checks");
  if (!outcome.ok) {
    const note = `${verdict.note}, but the deploy was refused: ${outcome.approvalRequired ? "an approval is required first" : (outcome.error ?? "refused")}`;
    await prisma.hostingTarget.updateMany({ where: { id: t.id, autoDeployPendingSha: null, autoDeployCheckState: "deployed" }, data: { autoDeployCheckState: "refused", autoDeployCheckNote: note.slice(0, 300) } });
    return { targetId: t.id, outcome: "refused" };
  }
  return { targetId: t.id, outcome: "deploying" };
}

const WAITING_SELECT = { id: true, organizationId: true, environmentId: true, appId: true, autoDeployUserId: true, repositoryFullName: true, autoDeployBranch: true, autoDeployWaitChecks: true, autoDeployPendingSha: true, autoDeployPendingSince: true } as const;

/** GitHub said a check or status finished on a commit: look at every environment waiting on exactly that commit. */
export async function handleHostingCheckDelivery(eventKind: string, payload: unknown, now = new Date()): Promise<GateRun[]> {
  const sha = checkEventSha(eventKind, payload);
  if (!sha) return [];
  const targets = await prisma.hostingTarget.findMany({ where: { autoDeployPendingSha: sha }, select: WAITING_SELECT, take: 20 });
  const out: GateRun[] = [];
  for (const t of targets) out.push(await evaluateWaitingTarget(t, now).catch(() => ({ targetId: t.id, outcome: "unreadable" as const })));
  return out;
}

/** The commit a finished check suite, check run or commit status is about (pending statuses and V19's own are ignored). */
export function checkEventSha(eventKind: string, payload: unknown): string | null {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const pick = (v: unknown) => (typeof v === "string" && SHA_RE.test(v) ? v : null);
  if (eventKind === "check_suite" || eventKind === "check_run") {
    if (p.action !== "completed") return null;
    const o = (eventKind === "check_suite" ? p.check_suite : p.check_run) as Record<string, unknown> | undefined;
    return pick(o?.head_sha);
  }
  if (eventKind === "status") {
    if (p.state === "pending" || (typeof p.context === "string" && (/^v19\//i.test(p.context) || /^V19 Hosting \//.test(p.context)))) return null;
    return pick(p.sha);
  }
  return null;
}

/** The 5-minute fallback: every waiting commit, oldest first, in case a webhook was missed. */
export async function sweepWaitingAutoDeploys(now = new Date(), limit = 50, clock: () => number = Date.now): Promise<GateRun[]> {
  const startedAt = clock();
  const targets = await prisma.hostingTarget.findMany({ where: { autoDeployPendingSha: { not: null } }, select: WAITING_SELECT, orderBy: { autoDeployCheckAt: "asc" }, take: limit });
  // A few environments at a time (each is its own commit and claim); once the budget is spent the rest are
  // left for the next run, which starts with them because they were looked at longest ago.
  const queue = [...targets];
  const out: GateRun[] = [];
  const worker = async () => {
    for (let t = queue.shift(); t !== undefined; t = queue.shift()) {
      if (clock() - startedAt > HOSTING_SWEEP_BUDGET_MS) { out.push({ targetId: t.id, outcome: "deferred" }); continue; }
      out.push(await evaluateWaitingTarget(t, now).catch(() => ({ targetId: t.id, outcome: "unreadable" as const })));
    }
  };
  await Promise.all(Array.from({ length: Math.min(HOSTING_SWEEP_CONCURRENCY, queue.length) }, worker));
  return out;
}

/** Environments looked at once by the 5-minute sweep. */
export const HOSTING_SWEEP_CONCURRENCY = 5;
/** The sweep stops starting new environments after this, well inside the route's 120 s limit. */
export const HOSTING_SWEEP_BUDGET_MS = 75_000;
