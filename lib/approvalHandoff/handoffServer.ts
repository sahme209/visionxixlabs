import "server-only";

/**
 * Approval hand-off IO: grant, take back, list, and the sweep that checks every active hand-off and
 * approves on the person's behalf when everything holds. The rules live in handoffKernel.ts (pure); the
 * approval itself goes through decideDeployApproval, so every check a person's approval passes (role,
 * approver group, "someone who wrote it can't approve it", expiry) runs again at that moment.
 *
 * The sweep runs from the 5-minute cron /api/cron/approval-handoffs and once right after a hand-off is
 * made. It never rejects anything: a hand-off that can't go ahead waits, or ends and says why.
 */
import { randomBytes } from "node:crypto";
import { Resend } from "resend";
import type { Prisma } from "@/lib/prismaClient";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { decideDeployApproval } from "@/lib/releaseops/decideDeployApproval";
import { approvalsOf } from "@/lib/releaseops/deployApprovals";
import { MAX_CHECKS_PER_WORKSPACE } from "@/lib/releaseops/deploymentChecks";
import { summarizeCommitChecks } from "@/lib/releaseops/commitCheckSummary";
import { evaluateChangeWindow, formatInRuleZone, parseChangeWindowRule } from "@/lib/releaseops/environmentChangeWindow";
import { guardReport } from "@/lib/guard/guardServer";
import { guardPolicyFor } from "@/lib/guard/guardKernel";
import { readWatchSignals } from "@/lib/watch/watchStore";
import { readReach } from "@/lib/reach/reachRead";
import type { ReachData } from "@/lib/reach/reach";
import {
  DECIDE_ENDS_HANDOFF, FRESH_TAP_TAG, GRANT_REFUSAL_TEXT, HANDOFF_ID_PREFIX, STANDING_DEFAULT_MAX_FILES,
  conditionLines, decideEndReason, evaluateHandoff, handoffApprovalNote, newRiskSince, overStandingLimits, parseLimits,
  requestGrantRefusal, standingCovers, standingGrantRefusal,
  type ConditionState, type GrantRefusal, type HandoffFacts, type HandoffScope, type HandoffStatus, type HandoffView, type RiskPicture, type StandingLimits,
} from "./handoffKernel";
import { resendSendOptions } from "@/lib/email/resendSend";

type Ctx = { organizationId: string; userId: string };
type Row = NonNullable<Awaited<ReturnType<typeof prisma.approvalHandoff.findFirst>>>;
type RequestRow = { id: string; organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; requestedBy: string; kind: string; status: string; requiredApprovals: number; approvals: unknown; expiresAt: Date };

const REQUEST_SELECT = { id: true, organizationId: true, environmentId: true, repositoryFullName: true, commitSha: true, requestedBy: true, kind: true, status: true, requiredApprovals: true, approvals: true, expiresAt: true } as const;
const DAY = 86_400_000;
/** At most this many hand-offs and requests are checked in one sweep, so a cron run stays short. */
const SWEEP_MAX_HANDOFFS = 200;
const SWEEP_MAX_REQUESTS_PER_STANDING = 10;

const audit = (organizationId: string, actorUserId: string | null, kind: string, summary: string, subjectId: string, detail: Record<string, unknown>) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, actorUserId, kind, summary, subjectKind: "approval_handoff", subjectId, detailJson: detail }).catch(() => undefined);

// ── Switches ────────────────────────────────────────────────────────────────

export async function handoffsSwitchedOn(organizationId: string): Promise<boolean> {
  const row = await prisma.workspaceAgentIdentity.findUnique({ where: { organizationId }, select: { approvalHandoffs: true } });
  return row?.approvalHandoffs === true;
}

/** Owners and admins only (the route checks the role). Switching on is a security alert; switching off pauses every hand-off. */
export async function setHandoffsSwitch(ctx: Ctx, on: boolean): Promise<void> {
  const before = await handoffsSwitchedOn(ctx.organizationId).catch(() => false);
  if (before === on) return;
  await prisma.workspaceAgentIdentity.upsert({ where: { organizationId: ctx.organizationId }, create: { organizationId: ctx.organizationId, approvalHandoffs: on, updatedBy: ctx.userId }, update: { approvalHandoffs: on, updatedBy: ctx.userId } });
  await audit(ctx.organizationId, ctx.userId, on ? "approval_handoff.switched_on" : "approval_handoff.switched_off", on ? "Approvers may now hand deploy approvals to the V19 Agent" : "Handing deploy approvals to the V19 Agent was switched off; every hand-off waits", ctx.organizationId, { on });
}

/** Mark an environment "approvals need a fresh tap" (no hand-offs) or lift it. Lifting is a security alert. */
export async function setFreshTap(ctx: Ctx, environmentId: string, on: boolean): Promise<{ ok: true } | { ok: false; error: "environment_not_found" }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "environment_not_found" };
  const has = env.tags.includes(FRESH_TAP_TAG);
  if (has === on) return { ok: true };
  const tags = on ? [...env.tags, FRESH_TAP_TAG] : env.tags.filter((t) => t !== FRESH_TAP_TAG);
  await prisma.environment.update({ where: { id: env.id }, data: { tags } });
  if (on) {
    // Hand-offs already made for this environment stop at once.
    const ended = await prisma.approvalHandoff.updateMany({ where: { organizationId: ctx.organizationId, environmentId: env.id, status: "active" }, data: { status: "ended", endedAt: new Date(), endedReason: `${env.name} now needs a live decision for every approval, so the hand-off ended.` } });
    await audit(ctx.organizationId, ctx.userId, "approval_handoff.fresh_tap_required", `${env.name} now needs a live decision for every approval${ended.count ? ` (${ended.count} hand-off${ended.count === 1 ? "" : "s"} ended)` : ""}`, env.id, { environmentId: env.id, ended: ended.count });
  } else {
    await audit(ctx.organizationId, ctx.userId, "approval_handoff.fresh_tap_removed", `${env.name} may now take approval hand-offs`, env.id, { environmentId: env.id });
  }
  return { ok: true };
}

// ── Who may approve ─────────────────────────────────────────────────────────

/** Whether this person may approve deploys to this environment now: its approver group, else owners and admins. */
export async function mayApproveEnvironment(organizationId: string, environmentId: string, userId: string): Promise<{ may: boolean; role: string | null }> {
  const [env, membership] = await Promise.all([
    prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { approverGroupId: true } }),
    prisma.orgMembership.findFirst({ where: { organizationId, userId, acceptedAt: { not: null } }, select: { role: true } }),
  ]);
  if (!env || !membership) return { may: false, role: membership?.role ?? null };
  if (env.approverGroupId) {
    const group = await prisma.approverGroup.findFirst({ where: { id: env.approverGroupId, organizationId }, select: { memberUserIds: true } });
    return { may: !!group?.memberUserIds.includes(userId), role: membership.role };
  }
  return { may: membership.role === "owner" || membership.role === "admin", role: membership.role };
}

// ── Facts ───────────────────────────────────────────────────────────────────

export function riskPicture(r: ReachData): RiskPicture {
  return {
    apps: r.apps.map((a) => ({ id: a.id, name: a.name, liveCommit: a.liveCommit })),
    customers: r.customers.map((c) => ({ key: c.key, value: c.value })),
    secrets: r.secrets.map((s) => ({ name: s.name })),
    code: {
      state: r.code.state, files: r.code.files, rollback: r.code.rollback,
      reviews: ([["Kubernetes", r.code.kube], ["dependency", r.code.deps], ["workflow", r.code.workflows], ["Dockerfile", r.code.dockerfiles], ["Terraform", r.code.terraform]] as const).flatMap(([name, report]) => (report ? [{ name, verdict: report.verdict }] : [])),
      ...(r.code.reviewsFailed?.length ? { reviewsFailed: r.code.reviewsFailed } : {}),
    },
    history: r.history.map((h) => ({ id: h.id, outcome: h.outcome, incidents: h.incidents.map((i) => ({ title: i.title, reportedAt: i.reportedAt })) })),
  };
}

function parseRisk(raw: unknown): RiskPicture | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<RiskPicture>;
  if (!Array.isArray(r.apps) || !Array.isArray(r.customers) || !Array.isArray(r.secrets) || !Array.isArray(r.history) || !r.code || typeof r.code !== "object") return null;
  return r as RiskPicture;
}

const settle = <T,>(p: Promise<T>): Promise<T | null> => p.then((v) => v, () => null);

/** Everything the conditions need for one request, read in parallel. Anything that fails to read is null ("not known"). */
export async function readHandoffFacts(request: RequestRow, risk: { seen: RiskPicture | null; limits: StandingLimits | null }, now: Date): Promise<HandoffFacts> {
  const organizationId = request.organizationId;
  const env = await settle(prisma.environment.findFirst({ where: { id: request.environmentId, organizationId }, select: { id: true, organizationId: true, slug: true, name: true, tier: true, tags: true, changeWindowRuleJson: true } }));
  const checks = settle((async () => {
    const blocking = await prisma.deploymentCheck.findMany({ where: { organizationId, enabled: true, mode: "blocking" }, take: MAX_CHECKS_PER_WORKSPACE, select: { key: true } });
    const keys = blocking.map((b) => b.key);
    const sha = request.commitSha.toLowerCase();
    const results = keys.length ? await prisma.deploymentCheckResult.findMany({ where: { organizationId, releaseRef: sha, checkKey: { in: keys } }, orderBy: { reportedAt: "desc" }, take: 500, select: { checkKey: true, releaseRef: true, status: true, reportedAt: true } }) : [];
    return summarizeCommitChecks([sha], keys, results)[sha];
  })());
  const guard = env ? settle(guardReport(env, { repositoryFullName: request.repositoryFullName, commitSha: request.commitSha }, now)).then((r) => r) : Promise.resolve(undefined);
  const watch = settle(readWatchSignals(organizationId, { environmentId: request.environmentId }, now));
  const reach = settle(readReach(organizationId, { kind: "approval", id: request.id }, now));
  const [c, g, w, rr] = await Promise.all([checks, guard, watch, reach]);

  let guardFact: HandoffFacts["guard"];
  if (!env) guardFact = "unreadable";
  else if (g === undefined) guardFact = "unreadable";
  else if (g === null) {
    // null is "guard off" from guardReport, but also a failed read from settle: tell them apart by the policy.
    guardFact = guardPolicyFor(env.tags, env.tier) ? "unreadable" : null;
  } else {
    const firstBad = g.rules.find((r) => r.status === "broken") ?? g.rules.find((r) => r.status === "unknown");
    guardFact = { verdict: g.verdict, why: firstBad ? firstBad.why : null };
  }

  let windowFact: HandoffFacts["window"] = null;
  if (env) {
    const parsed = parseChangeWindowRule(env.changeWindowRuleJson);
    if (parsed.kind !== "unreadable") {
      const d = evaluateChangeWindow(parsed, now);
      const zone = parsed.kind === "rule" ? parsed.rule.timeZone : undefined;
      windowFact = d.open ? { open: true } : { open: false, reason: d.reason, ...(d.reason === "freeze" ? { freezeReason: d.freezeReason } : {}), nextOpen: d.nextOpen ? formatInRuleZone(d.nextOpen.startUtc, zone) : null };
    }
  }

  let riskFact: HandoffFacts["risk"] = null;
  if (rr) {
    const now2 = riskPicture(rr);
    riskFact = { newRisk: risk.seen ? newRiskSince(risk.seen, now2) : [], overLimit: risk.limits ? overStandingLimits(now2, risk.limits) : [] };
  }

  return {
    checks: c ?? null,
    guard: guardFact,
    watch: w ? { services: w.length, failing: w.filter((s) => s.verdict === "failing").map((s) => s.service), degraded: w.filter((s) => s.verdict === "degraded").map((s) => s.service) } : null,
    window: windowFact,
    risk: riskFact,
  };
}

// ── Grant, take back, list ──────────────────────────────────────────────────

const newId = () => `${HANDOFF_ID_PREFIX}${randomBytes(12).toString("hex")}`;

export type GrantResult = { ok: true; handoff: HandoffView } | { ok: false; error: GrantRefusal | "handoffs_unavailable"; message: string };

/** Hand one waiting deploy approval to the Agent. Checks it once straight away. */
export async function grantRequestHandoff(ctx: Ctx, input: { requestId: unknown; note: unknown }, now = new Date()): Promise<GrantResult> {
  const requestId = typeof input.requestId === "string" ? input.requestId : "";
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) : "";
  const [on, request] = await Promise.all([handoffsSwitchedOn(ctx.organizationId), prisma.deployApprovalRequest.findFirst({ where: { id: requestId, organizationId: ctx.organizationId }, select: REQUEST_SELECT })]);
  const env = request ? await prisma.environment.findFirst({ where: { id: request.environmentId, organizationId: ctx.organizationId }, select: { tags: true } }) : null;
  const may = request ? await mayApproveEnvironment(ctx.organizationId, request.environmentId, ctx.userId) : { may: false };
  const already = request ? await prisma.approvalHandoff.count({ where: { organizationId: ctx.organizationId, requestId: request.id, grantedBy: ctx.userId, status: "active" } }) : 0;
  const refusal = requestGrantRefusal({ switchOn: on, userId: ctx.userId, mayApprove: may.may, freshTap: !!env?.tags.includes(FRESH_TAP_TAG), note, request: request ? { ...request, approvals: approvalsOf(request.approvals) } : null, alreadyHanded: already > 0, now });
  if (refusal) return { ok: false, error: refusal, message: GRANT_REFUSAL_TEXT[refusal] };
  // What it reached when they handed it over: the yardstick for "nothing riskier than what you agreed to".
  const reach = await settle(readReach(ctx.organizationId, { kind: "approval", id: request!.id }, now));
  const row = await prisma.approvalHandoff.create({ data: {
    id: newId(), organizationId: ctx.organizationId, grantedBy: ctx.userId, scope: "request", requestId: request!.id, environmentId: request!.environmentId,
    repositoryFullName: request!.repositoryFullName, note, seenReach: reach ? (riskPicture(reach) as unknown as Prisma.InputJsonValue) : undefined, maxUses: 1, expiresAt: request!.expiresAt,
  } });
  await audit(ctx.organizationId, ctx.userId, "approval_handoff.granted", `Handed the approval of ${request!.repositoryFullName}@${request!.commitSha.slice(0, 12)} to the V19 Agent`, row.id, { handoffId: row.id, scope: "request", requestId: request!.id, note, reachRead: !!reach });
  await checkHandoff(row, now).catch(() => undefined);
  const fresh = await prisma.approvalHandoff.findUnique({ where: { id: row.id } });
  return { ok: true, handoff: (await toViews([fresh ?? row]))[0] };
}

/** A standing hand-off: future deploy requests to one environment (optionally one repository), within limits. */
export async function grantStandingHandoff(ctx: Ctx, input: { environmentId: unknown; repositoryFullName?: unknown; days: unknown; maxUses: unknown; maxFiles?: unknown; allowMigrations?: unknown; note: unknown }, now = new Date()): Promise<GrantResult> {
  const environmentId = typeof input.environmentId === "string" ? input.environmentId : "";
  const repo = typeof input.repositoryFullName === "string" && input.repositoryFullName.trim() ? input.repositoryFullName.trim().slice(0, 200) : null;
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) : "";
  const maxFiles = input.maxFiles === undefined ? STANDING_DEFAULT_MAX_FILES : input.maxFiles;
  const [on, env] = await Promise.all([handoffsSwitchedOn(ctx.organizationId), prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } })]);
  const may = env ? await mayApproveEnvironment(ctx.organizationId, env.id, ctx.userId) : { may: false };
  const refusal = standingGrantRefusal({ switchOn: on, environmentFound: !!env, mayApprove: may.may, freshTap: !!env?.tags.includes(FRESH_TAP_TAG), note, days: input.days, maxUses: input.maxUses, maxFiles });
  if (refusal) return { ok: false, error: refusal, message: GRANT_REFUSAL_TEXT[refusal] };
  const limits: StandingLimits = { maxFiles: maxFiles as number, allowMigrations: input.allowMigrations === true };
  const row = await prisma.approvalHandoff.create({ data: {
    id: newId(), organizationId: ctx.organizationId, grantedBy: ctx.userId, scope: "standing", environmentId: env!.id, repositoryFullName: repo, note,
    limits: limits as unknown as Prisma.InputJsonValue, maxUses: input.maxUses as number, expiresAt: new Date(now.getTime() + (input.days as number) * DAY),
  } });
  await audit(ctx.organizationId, ctx.userId, "approval_handoff.granted", `Handed deploy approvals for ${env!.name}${repo ? ` (${repo})` : ""} to the V19 Agent for ${input.days} day${input.days === 1 ? "" : "s"}, up to ${input.maxUses} deploy${input.maxUses === 1 ? "" : "s"}`, row.id, { handoffId: row.id, scope: "standing", environmentId: env!.id, repositoryFullName: repo, limits, maxUses: input.maxUses, days: input.days, note });
  await sweepStanding(row, now).catch(() => undefined);
  const fresh = await prisma.approvalHandoff.findUnique({ where: { id: row.id } });
  return { ok: true, handoff: (await toViews([fresh ?? row]))[0] };
}

/** Take a hand-off back. The person who made it may; owners and admins may take back anyone's. */
export async function revokeHandoff(ctx: Ctx & { isAdmin: boolean }, id: unknown): Promise<{ ok: true } | { ok: false; error: "handoff_not_found" | "not_yours" | "not_active" }> {
  const row = typeof id === "string" ? await prisma.approvalHandoff.findFirst({ where: { id, organizationId: ctx.organizationId } }) : null;
  if (!row) return { ok: false, error: "handoff_not_found" };
  if (row.grantedBy !== ctx.userId && !ctx.isAdmin) return { ok: false, error: "not_yours" };
  const r = await prisma.approvalHandoff.updateMany({ where: { id: row.id, status: "active" }, data: { status: "revoked", revokedBy: ctx.userId, endedAt: new Date() } });
  if (r.count !== 1) return { ok: false, error: "not_active" };
  await audit(ctx.organizationId, ctx.userId, "approval_handoff.revoked", row.grantedBy === ctx.userId ? "Took back an approval hand-off from the V19 Agent" : "An admin took back someone's approval hand-off from the V19 Agent", row.id, { handoffId: row.id, grantedBy: row.grantedBy, scope: row.scope });
  return { ok: true };
}

export async function listHandoffs(organizationId: string, filter: { grantedBy?: string; activeOnly?: boolean; sinceDays?: number } = {}): Promise<HandoffView[]> {
  const since = new Date(Date.now() - (filter.sinceDays ?? 14) * DAY);
  const rows = await prisma.approvalHandoff.findMany({
    where: { organizationId, ...(filter.grantedBy ? { grantedBy: filter.grantedBy } : {}), ...(filter.activeOnly ? { status: "active" } : { OR: [{ status: "active" }, { createdAt: { gt: since } }] }) },
    orderBy: { createdAt: "desc" }, take: 100,
  });
  return toViews(rows);
}

async function toViews(rows: Row[]): Promise<HandoffView[]> {
  if (!rows.length) return [];
  const organizationId = rows[0].organizationId;
  const [users, envs, requests] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.grantedBy))] } }, select: { id: true, name: true, email: true } }).catch(() => []),
    prisma.environment.findMany({ where: { organizationId, id: { in: [...new Set(rows.map((r) => r.environmentId))] } }, select: { id: true, name: true } }).catch(() => []),
    prisma.deployApprovalRequest.findMany({ where: { organizationId, id: { in: rows.flatMap((r) => (r.requestId ? [r.requestId] : [])) } }, select: { id: true, commitSha: true } }).catch(() => []),
  ]);
  return rows.map((r) => {
    const check = (r.lastCheck ?? null) as { headline?: string | null; conditions?: ConditionState[] } | null;
    const u = users.find((x) => x.id === r.grantedBy);
    return {
      id: r.id, scope: r.scope as HandoffScope, status: r.status as HandoffStatus, grantedBy: r.grantedBy, grantedByName: u?.name ?? u?.email ?? null,
      environmentId: r.environmentId, environment: envs.find((e) => e.id === r.environmentId)?.name ?? null, repositoryFullName: r.repositoryFullName,
      requestId: r.requestId, commitSha: requests.find((q) => q.id === r.requestId)?.commitSha ?? null,
      note: r.note, maxUses: r.maxUses, uses: r.uses, limits: r.scope === "standing" ? parseLimits(r.limits) : null,
      createdAt: r.createdAt.toISOString(), expiresAt: r.expiresAt.toISOString(),
      lastCheckAt: r.lastCheckAt?.toISOString() ?? null, headline: check?.headline ?? null, conditions: Array.isArray(check?.conditions) ? check!.conditions : [],
      endedReason: r.endedReason, endedAt: r.endedAt?.toISOString() ?? null,
    };
  });
}

// ── The sweep ───────────────────────────────────────────────────────────────

async function endHandoff(row: Row, status: "ended" | "expired" | "used", reason: string | null, now: Date): Promise<void> {
  const r = await prisma.approvalHandoff.updateMany({ where: { id: row.id, status: "active" }, data: { status, endedAt: now, endedReason: reason } });
  if (r.count !== 1) return;
  if (status === "used") return;
  await audit(row.organizationId, null, status === "expired" ? "approval_handoff.expired" : "approval_handoff.handed_back", reason ?? (status === "expired" ? "An approval hand-off ran out of time" : "The V19 Agent handed an approval back"), row.id, { handoffId: row.id, grantedBy: row.grantedBy, reason });
  if (status === "ended") await notify(row.grantedBy, "The V19 Agent handed an approval back to you", `${reason ?? "Something changed."}\n\nOpen the V19 desktop app under Deployments → Approvals to decide it yourself.`);
}

async function recordCheck(row: Row, headline: string | null, conditions: ConditionState[], now: Date): Promise<void> {
  await prisma.approvalHandoff.updateMany({ where: { id: row.id, status: "active" }, data: { lastCheckAt: now, lastCheck: { headline, conditions } as unknown as Prisma.InputJsonValue } });
}

async function notify(userId: string, subject: string, text: string): Promise<void> {
  try {
    const key = process.env.RESEND_API_KEY;
    if (!key?.startsWith("re_")) return;
    const user = await prisma.user.findFirst({ where: { id: userId, emailVerifiedAt: { not: null } }, select: { email: true } });
    if (!user?.email) return;
    await new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to: user.email, subject, text: `${text}\n\nYou're getting this because you handed a deploy approval to the V19 Agent. You can take hand-offs back at any time in the desktop app.` }, resendSendOptions());
  } catch { /* best-effort */ }
}

/** ended: this request can't be approved under the hand-off; `everything` when the person can't approve here at all any more. */
type Attempt = { outcome: "approved" | "waiting" | "back" | "ended" | "skipped"; headline: string | null; conditions: ConditionState[]; endReason?: string; everything?: boolean };
const PERSON_LEVEL: ReadonlySet<string> = new Set(["not_in_approver_group", "workspace_admin_required"]);

/** Evaluate one request for one hand-off and approve when everything holds. */
async function attempt(row: Row, request: RequestRow, risk: { seen: RiskPicture | null; limits: StandingLimits | null }, now: Date): Promise<Attempt> {
  if (request.status !== "pending") return { outcome: "ended", headline: null, conditions: [], endReason: decideEndReason("request_not_pending") };
  if (request.expiresAt <= now) return { outcome: "ended", headline: null, conditions: [], endReason: decideEndReason("request_expired") };
  if (approvalsOf(request.approvals).some((a) => a.userId === row.grantedBy)) return { outcome: row.scope === "request" ? "ended" : "skipped", headline: null, conditions: [], endReason: decideEndReason("already_approved_by_you") };
  const env = await prisma.environment.findFirst({ where: { id: request.environmentId, organizationId: request.organizationId }, select: { tags: true, name: true } });
  if (!env) return { outcome: "ended", headline: null, conditions: [], endReason: "The environment no longer exists.", everything: true };
  if (env.tags.includes(FRESH_TAP_TAG)) return { outcome: "ended", headline: null, conditions: [], endReason: `${env.name} now needs a live decision for every approval, so the hand-off ended.`, everything: true };
  const facts = await readHandoffFacts(request, risk, now);
  const verdict = evaluateHandoff(facts);
  if (verdict.act === "back") return { outcome: "back", headline: verdict.headline, conditions: verdict.conditions };
  if (verdict.act === "wait") return { outcome: "waiting", headline: verdict.headline, conditions: verdict.conditions };
  const membership = await prisma.orgMembership.findFirst({ where: { organizationId: request.organizationId, userId: row.grantedBy, acceptedAt: { not: null } }, select: { role: true } });
  if (!membership) return { outcome: "ended", headline: null, conditions: verdict.conditions, endReason: "You're no longer a member of this workspace, so the Agent stopped.", everything: true };
  const result = await decideDeployApproval({
    organizationId: request.organizationId, userId: row.grantedBy, roles: [membership.role], id: request.id, decision: "approve",
    note: handoffApprovalNote({ personNote: row.note, conditions: verdict.conditions }),
    byAgent: { handoffId: row.id, conditions: conditionLines(verdict.conditions) },
  });
  if (result.ok) return { outcome: "approved", headline: result.status === "approved" ? "Approved for you. The requester can deploy now." : `Approved for you (${result.approvals} of ${result.requiredApprovals}). Waiting for the other approvers.`, conditions: verdict.conditions };
  if (result.error === "needs_a_live_decision") return { outcome: row.scope === "request" ? "back" : "skipped", headline: "This rule needs more than one approval, and one of them must be a person deciding live. The others are handed-over approvals already.", conditions: verdict.conditions };
  if (DECIDE_ENDS_HANDOFF.has(result.error)) return { outcome: "ended", headline: null, conditions: verdict.conditions, endReason: decideEndReason(result.error), everything: PERSON_LEVEL.has(result.error) };
  // Anything else (GitHub unreachable for the "who wrote it" check, the service busy): wait and try again.
  return { outcome: "waiting", headline: `Not known yet: ${result.message ?? "the approval couldn't be saved"}. The Agent tries again in a few minutes.`, conditions: verdict.conditions };
}

/** Check one request hand-off now. */
export async function checkHandoff(row: Row, now = new Date()): Promise<void> {
  if (row.status !== "active") return;
  if (row.scope === "standing") return sweepStanding(row, now);
  if (row.expiresAt <= now) return endHandoff(row, "expired", null, now);
  if (!(await handoffsSwitchedOn(row.organizationId).catch(() => false))) return recordCheck(row, "Paused: an admin switched approval hand-offs off.", [], now);
  const request = row.requestId ? await prisma.deployApprovalRequest.findFirst({ where: { id: row.requestId, organizationId: row.organizationId }, select: REQUEST_SELECT }) : null;
  if (!request) return endHandoff(row, "ended", "The request no longer exists.", now);
  const a = await attempt(row, request, { seen: parseRisk(row.seenReach), limits: null }, now);
  if (a.outcome === "approved") {
    await prisma.approvalHandoff.updateMany({ where: { id: row.id, status: "active" }, data: { status: "used", uses: 1, endedAt: now, lastCheckAt: now, lastCheck: { headline: a.headline, conditions: a.conditions } as unknown as Prisma.InputJsonValue } });
    await notify(row.grantedBy, "The V19 Agent approved a deploy for you", `${request.repositoryFullName}@${request.commitSha.slice(0, 12)}: ${a.headline}\n\nWhat held:\n${conditionLines(a.conditions).map((l) => `- ${l}`).join("\n")}`);
    return;
  }
  if (a.outcome === "back") {
    await recordCheck(row, a.headline, a.conditions, now);
    return endHandoff(row, "ended", `Handed back to you: ${a.headline}`, now);
  }
  if (a.outcome === "ended") return endHandoff(row, "ended", a.endReason ?? null, now);
  await recordCheck(row, a.headline, a.conditions, now);
}

/** A standing hand-off: look at the waiting deploy requests it covers and approve the ones where everything holds. */
async function sweepStanding(row: Row, now: Date): Promise<void> {
  if (row.status !== "active") return;
  if (row.expiresAt <= now) return endHandoff(row, "expired", null, now);
  if (row.uses >= row.maxUses) return endHandoff(row, "used", null, now);
  if (!(await handoffsSwitchedOn(row.organizationId).catch(() => false))) return recordCheck(row, "Paused: an admin switched approval hand-offs off.", [], now);
  const may = await mayApproveEnvironment(row.organizationId, row.environmentId, row.grantedBy).catch(() => null);
  if (may && !may.may) return endHandoff(row, "ended", "You can no longer approve deploys to this environment, so the Agent stopped.", now);
  const candidates = await prisma.deployApprovalRequest.findMany({
    where: { organizationId: row.organizationId, environmentId: row.environmentId, kind: "deploy", status: "pending", expiresAt: { gt: now }, NOT: { requestedBy: row.grantedBy } },
    orderBy: { createdAt: "asc" }, take: SWEEP_MAX_REQUESTS_PER_STANDING, select: REQUEST_SELECT,
  });
  const limits = parseLimits(row.limits);
  // Requests already left for a person are said once in the audit log, not every five minutes.
  const prior = (row.lastCheck ?? null) as { leftFor?: unknown } | null;
  const leftFor = new Set(Array.isArray(prior?.leftFor) ? (prior!.leftFor as unknown[]).filter((x): x is string => typeof x === "string") : []);
  let uses = row.uses;
  let latest: { headline: string | null; conditions: ConditionState[] } | null = null;
  for (const request of candidates) {
    if (uses >= row.maxUses) break;
    if (!standingCovers({ environmentId: row.environmentId, repositoryFullName: row.repositoryFullName, grantedBy: row.grantedBy }, request)) continue;
    const a = await attempt(row, request, { seen: null, limits }, now);
    const label = `${request.repositoryFullName.replace(/^(github|forgejo|gitlab):/, "")}@${request.commitSha.slice(0, 7)}`;
    if (a.outcome === "approved") {
      // Count the use only if this hand-off is still active (a take-back racing the sweep wins).
      const r = await prisma.approvalHandoff.updateMany({ where: { id: row.id, status: "active", uses }, data: { uses: { increment: 1 } } });
      if (r.count !== 1) return;
      uses += 1;
      latest = { headline: `${label}: ${a.headline}`, conditions: a.conditions };
      await notify(row.grantedBy, "The V19 Agent approved a deploy for you", `${label}: ${a.headline}\n\nUnder your standing hand-off (${uses} of ${row.maxUses}).\n\nWhat held:\n${conditionLines(a.conditions).map((l) => `- ${l}`).join("\n")}`);
    } else if (a.outcome === "back") {
      latest = { headline: `${label} is left for you: ${a.headline}`, conditions: a.conditions };
      if (!leftFor.has(request.id)) {
        leftFor.add(request.id);
        await audit(row.organizationId, null, "approval_handoff.left_for_a_person", `The V19 Agent left ${label} for a person: ${a.headline}`.slice(0, 500), row.id, { handoffId: row.id, requestId: request.id, why: a.headline });
      }
    } else if (a.outcome === "waiting") latest = { headline: `${label}: ${a.headline}`, conditions: a.conditions };
    else if (a.outcome === "ended" && a.everything) return endHandoff(row, "ended", a.endReason ?? null, now);
  }
  if (uses >= row.maxUses) return endHandoff(row, "used", null, now);
  await prisma.approvalHandoff.updateMany({ where: { id: row.id, status: "active" }, data: { lastCheckAt: now, lastCheck: { headline: latest?.headline ?? (candidates.length ? null : "No deploy is waiting for approval here right now."), conditions: latest?.conditions ?? [], leftFor: [...leftFor].slice(-50) } as unknown as Prisma.InputJsonValue } });
}

/** Time one cron run spends on hand-offs before leaving the rest for the next run (the route may run 300 s). */
const SWEEP_BUDGET_MS = 240_000;

/**
 * The cron: every active hand-off, least recently checked first, bounded. Each runs on its own so one
 * failure doesn't stop the rest. A run stops starting new checks after SWEEP_BUDGET_MS so it ends before
 * the route's time limit (and before the next run starts); the ones left are `deferred` and, being the
 * least recently checked, go first next time.
 */
export async function runApprovalHandoffs(
  now = new Date(),
  opts: { check?: (row: Row, now: Date) => Promise<void>; clock?: () => number; budgetMs?: number } = {},
): Promise<{ checked: number; failed: number; deferred: number; ran?: false; skipped?: string }> {
  if (process.env.V19_APPROVAL_HANDOFFS === "off") return { checked: 0, failed: 0, deferred: 0, ran: false, skipped: "Paused: V19_APPROVAL_HANDOFFS is off, so no hand-off is checked or used" };
  const check = opts.check ?? checkHandoff;
  const clock = opts.clock ?? Date.now;
  const deadline = clock() + (opts.budgetMs ?? SWEEP_BUDGET_MS);
  const rows = await prisma.approvalHandoff.findMany({ where: { status: "active" }, orderBy: [{ lastCheckAt: { sort: "asc", nulls: "first" } }], take: SWEEP_MAX_HANDOFFS });
  let checked = 0;
  let failed = 0;
  let deferred = 0;
  for (const row of rows) {
    if (clock() > deadline) { deferred += 1; continue; }
    checked += 1;
    try { await check(row, now); } catch { failed += 1; }
  }
  return { checked, failed, deferred };
}

/** A hand-off checked this recently is left alone when another check result lands (a push finishes many checks at once). */
export const RECHECK_MIN_GAP_MS = 15_000;
/** Time one webhook-triggered recheck may spend; the rest waits for the 5-minute run. */
const RECHECK_BUDGET_MS = 20_000;

/**
 * A check or status finished on a commit (GitHub webhook): recheck now, instead of at the next 5-minute run,
 * every active hand-off covering a deploy request waiting on that commit. Same checks as the cron (checkHandoff);
 * this only changes when they run. Hand-offs checked in the last RECHECK_MIN_GAP_MS are skipped, and the cron
 * still catches anything missed.
 */
export async function recheckHandoffsForCommit(
  commitSha: string,
  now = new Date(),
  opts: { check?: (row: Row, now: Date) => Promise<void>; clock?: () => number } = {},
): Promise<{ checked: number; failed: number; skipped: number }> {
  if (process.env.V19_APPROVAL_HANDOFFS === "off") return { checked: 0, failed: 0, skipped: 0 };
  const requests = await prisma.deployApprovalRequest.findMany({
    where: { commitSha, kind: "deploy", status: "pending", expiresAt: { gt: now } },
    select: { id: true, organizationId: true, environmentId: true }, take: 20,
  });
  if (!requests.length) return { checked: 0, failed: 0, skipped: 0 };
  const rows = await prisma.approvalHandoff.findMany({
    where: {
      status: "active",
      OR: [
        { scope: "request", requestId: { in: requests.map((r) => r.id) } },
        ...requests.map((r) => ({ scope: "standing", organizationId: r.organizationId, environmentId: r.environmentId })),
      ],
    },
    take: 50,
  });
  const check = opts.check ?? checkHandoff;
  const clock = opts.clock ?? Date.now;
  const deadline = clock() + RECHECK_BUDGET_MS;
  let checked = 0, failed = 0, skipped = 0;
  for (const row of rows) {
    if (clock() > deadline || (row.lastCheckAt && now.getTime() - row.lastCheckAt.getTime() < RECHECK_MIN_GAP_MS)) { skipped += 1; continue; }
    checked += 1;
    try { await check(row, now); } catch { failed += 1; }
  }
  return { checked, failed, skipped };
}

/** Pending requests in this workspace that the person handed over and are still waiting, by request id (for the approvals list). */
export async function activeHandoffsByRequest(organizationId: string, userId: string): Promise<Record<string, HandoffView>> {
  const rows = await prisma.approvalHandoff.findMany({ where: { organizationId, grantedBy: userId, scope: "request", status: "active" }, take: 100 });
  const views = await toViews(rows);
  return Object.fromEntries(views.flatMap((v) => (v.requestId ? [[v.requestId, v]] : [])));
}

export { GRANT_REFUSAL_TEXT };
