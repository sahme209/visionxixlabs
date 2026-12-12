/**
 * Deploy lanes — the IO boundary. Applies laneKernel decisions to DeployLaneClaim rows under a
 * per-environment Postgres advisory lock, answers GitHub's deployment protection rule when it is a
 * run's turn, and records every step in DeployLaneEvent (the "who did what, when" log).
 *
 * Audit, webhook and GitHub calls are best-effort: a failure never loses a place in line, and the
 * every-minute sweep (/api/cron/external-gates) retries clearing a GitHub run whose turn it is.
 */
import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import {
  admitExternalGate, admitPipeline, admitV19Deploy, durationWords, boardEnvironment, externalProviderLabel, buildTimeline, busyMessage, holderOf, isLaneMode, lanesOn, laneKey, sameLine, laneStep, matchEnvironment, parseLaneSettings,
  parseProtectionRuleRequest, parseWorkflowRunCompleted, type LaneClaim, type LaneConflictKind,
  type LaneEndReason, type LaneEventKind, type LaneSettings, type LaneSource, type TimelineEntry, type LaneEventRow, type DeployLaneBoard,
} from "./laneKernel";
import { EARLY_GRACE_MS } from "@/lib/deployCalendar/calendarKernel";
import { slotGateEnabled, slotOpenAt } from "@/lib/deployCalendar/slotGate";

type Tx = Omit<typeof prisma, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;

const OPEN = ["waiting", "turn", "active"];

async function lockLane(tx: Tx, organizationId: string, environmentId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`deploy_lane:${organizationId}:${environmentId}`}))`;
}

function toClaim(r: { id: string; source: string; state: string; repositoryFullName: string; ref: string | null; runId: string | null; executionId: string | null; actorUserId: string | null; actorLabel: string; isRollback: boolean; requestedAt: Date; turnAt: Date | null; startedAt: Date | null; provider?: string | null; externalGateId?: string | null }): LaneClaim {
  return { ...r, source: r.source as LaneSource, state: r.state as LaneClaim["state"] };
}

/**
 * People whose own booked deploy slot on this environment is open now (calendar round 3: they go ahead
 * in line after rollbacks). Read inside the lane's transaction; when the calendar can't be read nobody
 * gets priority, so the line falls back to request order rather than failing the deploy.
 */
async function slotHolders(db: Pick<Tx, "deploySlot">, organizationId: string, environmentId: string | null, now: Date): Promise<Map<string, Set<string>>> {
  return (await slotsOpenNow(db, organizationId, environmentId, now)).holders;
}

/**
 * Open slots per environment: the people holding one, and the repositories the open slots name (lower
 * case). `readable` is false when the calendar couldn't be read: nobody gets priority then, and a run
 * that needs a slot (round 5) stays held rather than slipping through.
 */
async function slotsOpenNow(db: Pick<Tx, "deploySlot">, organizationId: string, environmentId: string | null, now: Date): Promise<{ holders: Map<string, Set<string>>; repos: Map<string, Set<string>>; readable: boolean }> {
  const holders = new Map<string, Set<string>>();
  const repos = new Map<string, Set<string>>();
  let readable = true;
  try {
    const rows = await db.deploySlot.findMany({
      where: { organizationId, ...(environmentId ? { environmentId } : {}), status: "booked", endsAt: { gt: now }, startsAt: { lte: new Date(now.getTime() + EARLY_GRACE_MS) } },
      select: { id: true, environmentId: true, title: true, startsAt: true, endsAt: true, status: true, bookedByLabel: true, bookedByUserId: true, repositoryFullName: true }, take: 500,
    });
    for (const r of rows) {
      const slot = { id: r.id, environmentId: r.environmentId, title: r.title, startsAt: r.startsAt.toISOString(), endsAt: r.endsAt.toISOString(), status: "booked" as const, bookedBy: r.bookedByLabel, bookedByUserId: r.bookedByUserId };
      if (!slotOpenAt(slot, r.environmentId, now)) continue;
      if (r.repositoryFullName) repos.set(r.environmentId, (repos.get(r.environmentId) ?? new Set<string>()).add(r.repositoryFullName.trim().toLowerCase()));
      if (!slot.bookedByUserId) continue;
      const set = holders.get(r.environmentId) ?? new Set<string>();
      set.add(slot.bookedByUserId);
      holders.set(r.environmentId, set);
    }
  } catch { readable = false; /* no priority; runs that need a slot stay held */ }
  return { holders, repos, readable };
}

/**
 * A GitHub run has no V19 person deploying it, so an open slot covers it by naming its repository: then
 * it goes ahead like a slot holder. On an environment that needs a booked slot, a run V19 would clear by
 * itself (no approval rule) with no covering slot is held. A run a person approves on the run map is
 * checked there instead, where the approver's own slot counts too.
 */
function markRunSlot(claim: LaneClaim, env: { slotRequired: boolean; needsApproval: boolean }, repos: Set<string> | undefined): LaneClaim {
  if (claim.source !== "github_run") return claim;
  if (repos?.has(claim.repositoryFullName.trim().toLowerCase())) return { ...claim, inSlot: true };
  return env.slotRequired && !env.needsApproval ? { ...claim, slotHeld: true } : claim;
}

function markInSlot(claim: LaneClaim, holders: Set<string> | undefined): LaneClaim {
  return holders && claim.actorUserId && holders.has(claim.actorUserId) ? { ...claim, inSlot: true } : claim;
}

/** A person as people read them: name, else email, else "A workspace member". */
export async function memberLabel(userId: string): Promise<string> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } }).catch(() => null);
  return u?.name?.trim() || u?.email || "A workspace member";
}

async function environmentSettings(tx: Tx, organizationId: string, environmentId: string): Promise<(LaneSettings & { name: string; slotRequired: boolean }) | null> {
  const env = await tx.environment.findFirst({ where: { id: environmentId, organizationId }, select: { name: true, laneMode: true, laneMaxHoldMinutes: true, approvalPolicyId: true, approverGroupId: true, tags: true } });
  if (!env) return null;
  let needsApproval = Boolean(env.approverGroupId);
  if (!needsApproval && env.approvalPolicyId) {
    const p = await tx.axiomApprovalPolicy.findFirst({ where: { id: env.approvalPolicyId, organizationId }, select: { enabled: true, requiredApprovals: true } });
    needsApproval = Boolean(p?.enabled && p.requiredApprovals > 0);
  }
  return { name: env.name, mode: isLaneMode(env.laneMode) ? env.laneMode : "off", maxHoldMinutes: env.laneMaxHoldMinutes, needsApproval, slotRequired: slotGateEnabled(env.tags) };
}

interface EventInput { organizationId: string; environmentId: string; claimId?: string | null; kind: LaneEventKind; actorLabel: string; repositoryFullName?: string | null; ref?: string | null; runId?: string | null; detail: string; dedupeKey?: string }

async function logEvent(tx: Tx, e: EventInput): Promise<boolean> {
  try {
    await tx.deployLaneEvent.create({ data: { organizationId: e.organizationId, environmentId: e.environmentId, claimId: e.claimId ?? null, kind: e.kind, actorLabel: e.actorLabel.slice(0, 200), repositoryFullName: e.repositoryFullName ?? null, ref: e.ref ?? null, runId: e.runId ?? null, detail: e.detail.slice(0, 900), dedupeKey: e.dedupeKey ?? null } });
    return true;
  } catch { return false; }
}

async function raiseConflict(organizationId: string, environmentId: string, environmentName: string, conflict: LaneConflictKind, summary: string, data: Record<string, unknown>): Promise<void> {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: `deploy_lane.conflict`, subjectKind: "environment", subjectId: environmentId, summary }); } catch { /* best-effort */ }
  try { await dispatchWebhookEvent({ organizationId, eventKind: "deploy_lane.conflict", data: { environmentId, environment: environmentName, conflict, summary, ...data } }); } catch { /* best-effort */ }
}

/* ── Advancing a lane ──────────────────────────────────────────────── */

type ClearJob = { organizationId: string; environmentId: string; environmentName: string; claimId: string; repositoryFullName: string; runId: string; githubEnvironment: string; actorLabel: string; ref: string | null };
type PostCommit = { clears: ClearJob[]; externalClears: Array<{ claimId: string; gateId: string }>; conflicts: Array<{ kind: LaneConflictKind; summary: string; data: Record<string, unknown> }>; turns: Array<{ claimId: string; actorLabel: string; repositoryFullName: string; source: LaneSource }>; slotWaits: Array<{ claimId: string; actorLabel: string; repositoryFullName: string; ref: string | null; runId: string | null }> };

/** Apply laneStep inside the caller's transaction (lock already held). */
async function stepLocked(tx: Tx, organizationId: string, environmentId: string, now: Date): Promise<PostCommit & { environmentName: string }> {
  const post: PostCommit = { clears: [], externalClears: [], conflicts: [], turns: [], slotWaits: [] };
  const settings = await environmentSettings(tx, organizationId, environmentId);
  if (!settings) return { ...post, environmentName: "" };
  const rows = await tx.deployLaneClaim.findMany({ where: { organizationId, environmentId, state: { in: OPEN } }, orderBy: { requestedAt: "asc" }, take: 200 });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const open = await slotsOpenNow(tx, organizationId, environmentId, now);
  const holders = open.holders.get(environmentId);
  const claims = rows.map((r) => markRunSlot(markInSlot(toClaim(r), holders), settings, open.repos.get(environmentId)));
  for (const c of claims) if (c.slotHeld) post.slotWaits.push({ claimId: c.id, actorLabel: c.actorLabel, repositoryFullName: c.repositoryFullName, ref: c.ref, runId: c.runId });
  for (const action of laneStep(claims, settings, now)) {
    const row = byId.get(action.claimId);
    if (!row) continue;
    const base = { organizationId, environmentId, claimId: row.id, actorLabel: row.actorLabel, repositoryFullName: row.repositoryFullName, ref: row.ref, runId: row.runId };
    if (action.kind === "expire") {
      await tx.deployLaneClaim.update({ where: { id: row.id }, data: { state: "expired", endedAt: now, endReason: action.reason } });
      if (action.reason === "hold_expired") {
        const summary = `${row.actorLabel} held ${settings.name} for more than ${settings.maxHoldMinutes} minutes deploying ${row.repositoryFullName}; V19 let the next deploy go. Check that the earlier deploy really finished.`;
        await logEvent(tx, { ...base, kind: "conflict", detail: summary });
        post.conflicts.push({ kind: "hold_expired", summary, data: { claimId: row.id, repositoryFullName: row.repositoryFullName, runId: row.runId, actor: row.actorLabel } });
      } else {
        await logEvent(tx, { ...base, kind: "expired", detail: row.source === "v19_deploy" ? `Did not start within the turn; the next deploy went ahead` : row.source === "pipeline" ? `Pipeline ${row.runId ?? ""} did not ask again within its turn; the next deploy went ahead` : row.source === "external_gate" ? `V19 could not reach ${externalProviderLabel(row.provider)} in time; the next deploy went ahead` : `Was not approved in time; the next deploy went ahead` });
      }
    } else if (action.kind === "turn") {
      await tx.deployLaneClaim.update({ where: { id: row.id }, data: { state: "turn", turnAt: now } });
      await logEvent(tx, { ...base, kind: "turn", detail: row.source === "v19_deploy" ? `Got the turn to deploy ${row.repositoryFullName}` : row.source === "pipeline" ? `Pipeline ${row.runId ?? ""}'s turn to deploy ${row.repositoryFullName}` : row.source === "external_gate" ? `${externalProviderLabel(row.provider)} run ${row.repositoryFullName}'s turn` : settings.needsApproval ? `Run ${row.runId}'s turn; waiting for an approver` : `Run ${row.runId}'s turn` });
      post.turns.push({ claimId: row.id, actorLabel: row.actorLabel, repositoryFullName: row.repositoryFullName, source: row.source as LaneSource });
    } else if (action.kind === "clear") {
      if (row.source === "external_gate") { if (row.externalGateId) post.externalClears.push({ claimId: row.id, gateId: row.externalGateId }); }
      else if (row.runId && row.githubEnvironment) post.clears.push({ organizationId, environmentId, environmentName: settings.name, claimId: row.id, repositoryFullName: row.repositoryFullName, runId: row.runId, githubEnvironment: row.githubEnvironment, actorLabel: row.actorLabel, ref: row.ref });
    } else if (action.kind === "cancel") {
      await tx.deployLaneClaim.update({ where: { id: row.id }, data: { state: "cancelled", endedAt: now, endReason: action.reason } });
      await logEvent(tx, { ...base, kind: "cancelled", detail: `Left the line: one-at-a-time was switched off` });
    }
  }
  return { ...post, environmentName: settings.name };
}

/** Tell GitHub a held run may go. Only ever "approved": V19 never rejects a run for waiting its turn. */
async function clearGithubRun(job: ClearJob, now: Date): Promise<boolean> {
  const repo = parseRepositoryFullName(job.repositoryFullName);
  if (!repo) return false;
  const token = await resolveTenantScopedToken(job.organizationId, repo).catch(() => null);
  if (!token?.ok) return false;
  let ok = false;
  try {
    const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/actions/runs/${job.runId}/deployment_protection_rule`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json", "User-Agent": "v19-deploy-lanes/1.0" },
      body: JSON.stringify({ environment_name: job.githubEnvironment, state: "approved", comment: `V19: ${job.environmentName} is free and it is this run's turn. One deploy at a time.` }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    ok = res.status === 204 || res.ok;
  } catch { ok = false; }
  if (!ok) return false;
  await prisma.$transaction(async (tx) => {
    const moved = await tx.deployLaneClaim.updateMany({ where: { id: job.claimId, state: "turn" }, data: { state: "active", startedAt: now } });
    if (moved.count) await logEvent(tx, { organizationId: job.organizationId, environmentId: job.environmentId, claimId: job.claimId, kind: "cleared", actorLabel: "V19", repositoryFullName: job.repositoryFullName, ref: job.ref, runId: job.runId, detail: `Cleared ${job.actorLabel}'s run ${job.runId} to deploy: the environment was free` });
  }).catch(() => undefined);
  return true;
}

async function runPostCommit(post: PostCommit & { environmentName: string }, organizationId: string, environmentId: string, now: Date): Promise<void> {
  for (const c of post.conflicts) await raiseConflict(organizationId, environmentId, post.environmentName, c.kind, c.summary, c.data);
  for (const t of post.turns) {
    try { await dispatchWebhookEvent({ organizationId, eventKind: "deploy_lane.turn", data: { environmentId, environment: post.environmentName, claimId: t.claimId, actor: t.actorLabel, repositoryFullName: t.repositoryFullName, source: t.source } }); } catch { /* best-effort */ }
  }
  // Said once per run (the key is unique), outside the lane's transaction so a repeat can't undo the step.
  for (const w of post.slotWaits) {
    await logEvent(prisma, { organizationId, environmentId, claimId: w.claimId, kind: "queued", actorLabel: w.actorLabel, repositoryFullName: w.repositoryFullName, ref: w.ref, runId: w.runId, dedupeKey: `slot_wait:${w.claimId}`, detail: `Run ${w.runId ?? w.repositoryFullName} waits for a booked slot: ${post.environmentName} takes deploys only in one, and no open slot names ${w.repositoryFullName}. It goes on by itself when one opens` });
  }
  for (const job of post.clears) await clearGithubRun(job, now).catch(() => false);
  if (post.externalClears.length) {
    // Loaded on demand: the gate service reports to the outside tool and comes back here to start the hold.
    const { settleGateById } = await import("@/lib/externalGates/externalGateService");
    for (const c of post.externalClears) await settleGateById(c.gateId, now).catch(() => "skipped");
  }
}

/** Move a lane on: expire stale holders, give the next one its turn, clear GitHub runs. */
export async function advanceLane(organizationId: string, environmentId: string, now = new Date()): Promise<void> {
  const post = await prisma.$transaction(async (tx) => { await lockLane(tx, organizationId, environmentId); return stepLocked(tx, organizationId, environmentId, now); });
  await runPostCommit(post, organizationId, environmentId, now);
}

/* ── V19 deploys (desktop, cockpit, API, agents) ───────────────────── */

export type V19LaneGate =
  | { ok: true; claimId: string | null }
  | { ok: false; status: 409 | 503; body: { ok: false; error: "environment_busy" | "deploy_lanes_unavailable"; message: string; lane?: { holder: string | null; position: number; ahead: number } } };

/**
 * Call right before a V19 deploy dispatches. With the environment's lane off this records nothing and
 * lets it go. With it on, the deploy takes the lane (or uses its turn), or joins the line and is refused
 * with who is deploying and where the person stands.
 */
export async function enterLaneForV19Deploy(input: { organizationId: string; environmentId: string; userId: string; repositoryFullName: string; ref: string | null; commitSha: string | null; isRollback?: boolean; now?: Date }): Promise<V19LaneGate> {
  const now = input.now ?? new Date();
  const isRollback = Boolean(input.isRollback);
  try {
    const label = await memberLabel(input.userId);
    let stepped: (PostCommit & { environmentName: string }) | null = null;
    const gate = await prisma.$transaction(async (tx): Promise<V19LaneGate> => {
      await lockLane(tx, input.organizationId, input.environmentId);
      // Free the lane of stale holders first, so an expired hold never blocks a fresh deploy.
      stepped = await stepLocked(tx, input.organizationId, input.environmentId, now);
      const settings = await environmentSettings(tx, input.organizationId, input.environmentId);
      if (!settings || settings.mode === "off") return { ok: true as const, claimId: null };
      const rows = await tx.deployLaneClaim.findMany({ where: { organizationId: input.organizationId, environmentId: input.environmentId, state: { in: OPEN } }, take: 200 });
      const holders = (await slotHolders(tx, input.organizationId, input.environmentId, now)).get(input.environmentId);
      const inSlot = Boolean(holders?.has(input.userId));
      const admission = admitV19Deploy(rows.map((r) => markInSlot(toClaim(r), holders)), settings, { userId: input.userId, repositoryFullName: input.repositoryFullName, isRollback, inSlot });
      const base = { organizationId: input.organizationId, environmentId: input.environmentId, actorLabel: label, repositoryFullName: input.repositoryFullName, ref: input.ref };
      if (admission.kind === "go") {
        const claim = admission.reuseClaimId
          ? await tx.deployLaneClaim.update({ where: { id: admission.reuseClaimId }, data: { state: "active", startedAt: now, ref: input.ref, commitSha: input.commitSha } })
          : await tx.deployLaneClaim.create({ data: { ...base, source: "v19_deploy", state: "active", commitSha: input.commitSha, actorUserId: input.userId, isRollback, turnAt: now, startedAt: now } });
        await logEvent(tx, { ...base, claimId: claim.id, kind: "started", detail: `${isRollback ? "Started a rollback of" : "Started deploying"} ${input.repositoryFullName}${input.ref ? `@${input.ref}` : ""}` });
        return { ok: true as const, claimId: claim.id };
      }
      if (!admission.joinClaimId) {
        const claim = await tx.deployLaneClaim.create({ data: { ...base, source: "v19_deploy", state: "waiting", commitSha: input.commitSha, actorUserId: input.userId, isRollback } });
        await logEvent(tx, { ...base, claimId: claim.id, kind: "queued", detail: `Joined the line ${admission.position === 1 ? "as next" : `at place ${admission.position}`}${isRollback ? " (rollback, ahead of ordinary deploys)" : inSlot ? " (in their booked slot, ahead of deploys without one)" : ""}` });
      }
      return { ok: false as const, status: 409 as const, body: { ok: false as const, error: "environment_busy" as const, message: busyMessage(settings.name, admission, now, inSlot && !isRollback), lane: { holder: admission.holder?.actorLabel ?? null, position: admission.position, ahead: admission.ahead } } };
    });
    const post = stepped as (PostCommit & { environmentName: string }) | null;
    if (post) await runPostCommit(post, input.organizationId, input.environmentId, now).catch(() => undefined);
    return gate;
  } catch {
    return { ok: false, status: 503, body: { ok: false, error: "deploy_lanes_unavailable", message: "V19 could not check who else is deploying to this environment. Try again in a moment." } };
  }
}

/** Link the claim to the deploy it became, so its completion frees the lane. */
export async function attachLaneExecution(claimId: string | null, executionId: string): Promise<void> {
  if (!claimId) return;
  await prisma.deployLaneClaim.updateMany({ where: { id: claimId }, data: { executionId } }).catch(() => undefined);
}

/** The deploy never went out (a later gate refused or GitHub failed): give the lane back. */
export async function abandonLaneClaim(organizationId: string, environmentId: string, claimId: string | null): Promise<void> {
  if (!claimId) return;
  try {
    const ended = await prisma.deployLaneClaim.updateMany({ where: { id: claimId, organizationId, state: { in: OPEN } }, data: { state: "cancelled", endedAt: new Date(), endReason: "dispatch_failed" satisfies LaneEndReason } });
    if (ended.count) {
      await logEvent(prisma, { organizationId, environmentId, claimId, kind: "cancelled", actorLabel: "V19", detail: "The deploy did not go out, so the lane was given back" });
      await advanceLane(organizationId, environmentId);
    }
  } catch { /* the sweep frees it at the hold limit */ }
}

/** End claims whose run or deploy finished, then move their lanes on. */
async function finishClaims(where: { organizationId: string; ids: string[] }, reason: LaneEndReason, detail: (c: { actorLabel: string; repositoryFullName: string; runId: string | null }) => string, now: Date): Promise<void> {
  if (!where.ids.length) return;
  const rows = await prisma.deployLaneClaim.findMany({ where: { organizationId: where.organizationId, id: { in: where.ids }, state: { in: OPEN } } });
  const lanes = new Set<string>();
  for (const r of rows) {
    const holding = r.state === "turn" || r.state === "active";
    const state = holding ? "finished" : "cancelled";
    const moved = await prisma.deployLaneClaim.updateMany({ where: { id: r.id, state: r.state }, data: { state, endedAt: now, endReason: reason } });
    if (!moved.count) continue;
    await logEvent(prisma, { organizationId: r.organizationId, environmentId: r.environmentId, claimId: r.id, kind: holding ? "finished" : "cancelled", actorLabel: r.actorLabel, repositoryFullName: r.repositoryFullName, ref: r.ref, runId: r.runId, detail: holding ? detail(r) : `Left the line: run ${r.runId ?? r.repositoryFullName} ended before its turn` });
    lanes.add(r.environmentId);
  }
  for (const environmentId of lanes) await advanceLane(where.organizationId, environmentId, now).catch(() => undefined);
}

/* ── Outside pipelines (Azure DevOps, GitLab, Harness, Octopus Deploy) ── */

export type ExternalLaneTurn = { kind: "go"; claimId: string | null } | { kind: "wait" };

/**
 * An outside run's V19 gate was approved. With the environment's lane off (or no named V19 environment)
 * the gate may report at once. With it on, the run takes its place in line and the gate reports only on
 * its turn; the lane sweep reports it the moment its turn comes. Unreadable lanes mean wait: a minute
 * later the gate sweep asks again, so nothing goes out while V19 can't tell who else is deploying.
 */
export async function externalGateLaneTurn(gate: { id: string; organizationId: string; gatewayRequestId: string; provider: string; label: string }, now = new Date()): Promise<ExternalLaneTurn> {
  try {
    const request = await prisma.agentGatewayRequest.findFirst({ where: { id: gate.gatewayRequestId, organizationId: gate.organizationId }, select: { environmentId: true } });
    const environmentId = request?.environmentId;
    if (!environmentId) return { kind: "go", claimId: null };
    const providerLabel = externalProviderLabel(gate.provider);
    let posts: Array<PostCommit & { environmentName: string }> = [];
    const turn = await prisma.$transaction(async (tx): Promise<ExternalLaneTurn> => {
      await lockLane(tx, gate.organizationId, environmentId);
      posts = [await stepLocked(tx, gate.organizationId, environmentId, now)];
      const settings = await environmentSettings(tx, gate.organizationId, environmentId);
      if (!settings || settings.mode === "off") return { kind: "go", claimId: null };
      const read = async () => admitExternalGate((await tx.deployLaneClaim.findMany({ where: { organizationId: gate.organizationId, environmentId, state: { in: OPEN } }, take: 200 })).map(toClaim), settings, gate.id);
      let admission = await read();
      if (admission.kind === "join") {
        const claim = await tx.deployLaneClaim.create({ data: { organizationId: gate.organizationId, environmentId, source: "external_gate", state: "waiting", repositoryFullName: gate.label, actorLabel: providerLabel, externalGateId: gate.id, provider: gate.provider } });
        await logEvent(tx, { organizationId: gate.organizationId, environmentId, claimId: claim.id, kind: "queued", actorLabel: providerLabel, repositoryFullName: gate.label, detail: `${providerLabel} run ${gate.label} was approved in V19 and joined the line` });
        posts.push(await stepLocked(tx, gate.organizationId, environmentId, now));
        admission = await read();
      }
      return admission.kind === "go" ? { kind: "go", claimId: admission.claimId } : { kind: "wait" };
    });
    // This gate reports by itself right after; only other lanes' work runs here.
    for (const post of posts) await runPostCommit({ ...post, externalClears: post.externalClears.filter((c) => c.gateId !== gate.id) }, gate.organizationId, environmentId, now).catch(() => undefined);
    return turn;
  } catch {
    return { kind: "wait" };
  }
}

/** The outside tool heard "go": the run now holds the lane until it reports finished or the hold runs out. */
export async function markExternalGateStarted(organizationId: string, claimId: string | null, now = new Date()): Promise<void> {
  if (!claimId) return;
  await prisma.$transaction(async (tx) => {
    const row = await tx.deployLaneClaim.findFirst({ where: { id: claimId, organizationId, state: "turn" } });
    if (!row) return;
    await tx.deployLaneClaim.update({ where: { id: row.id }, data: { state: "active", startedAt: now } });
    await logEvent(tx, { organizationId, environmentId: row.environmentId, claimId: row.id, kind: "cleared", actorLabel: "V19", repositoryFullName: row.repositoryFullName, detail: `Told ${externalProviderLabel(row.provider)} that ${row.repositoryFullName} may deploy: the environment was free` });
  }).catch(() => undefined);
}

/** The run will never deploy (V19 gave up reporting, or it was cancelled in the tool): give its place back. */
export async function abandonExternalGateClaims(organizationId: string, gateId: string, why: string, now = new Date()): Promise<void> {
  try {
    const rows = await prisma.deployLaneClaim.findMany({ where: { organizationId, externalGateId: gateId, state: { in: OPEN } } });
    for (const r of rows) {
      const moved = await prisma.deployLaneClaim.updateMany({ where: { id: r.id, state: r.state }, data: { state: "cancelled", endedAt: now, endReason: "dispatch_failed" satisfies LaneEndReason } });
      if (!moved.count) continue;
      await logEvent(prisma, { organizationId, environmentId: r.environmentId, claimId: r.id, kind: "cancelled", actorLabel: r.actorLabel, repositoryFullName: r.repositoryFullName, detail: `Left the line: ${why}` });
      await advanceLane(organizationId, r.environmentId, now).catch(() => undefined);
    }
  } catch { /* the sweep frees it at the hold limit */ }
}

/** The outside run finished (GitLab's own webhook, or the pipeline's "finished" call): free its lane. */
export async function finishExternalGateClaims(organizationId: string, gateIds: string[], outcome: string, now = new Date()): Promise<number> {
  if (!gateIds.length) return 0;
  const rows = await prisma.deployLaneClaim.findMany({ where: { organizationId, externalGateId: { in: gateIds }, state: { in: OPEN } }, select: { id: true } });
  await finishClaims({ organizationId, ids: rows.map((r) => r.id) }, "run_completed", (c) => `${c.actorLabel} run ${c.repositoryFullName} ${outcome}; the lane is free`, now);
  return rows.length;
}

/* ── GitHub webhooks ───────────────────────────────────────────────── */

/**
 * `deployment_protection_rule` (requested): the V19 App is a protection rule on a GitHub environment
 * and a run wants to deploy there. When that environment matches a V19 environment with one-at-a-time
 * on, the run joins the lane; it is cleared when it is its turn. Otherwise nothing changes here and the
 * run waits for a person on the run map, as before.
 */
export async function handleLaneProtectionRequest(payload: unknown, now = new Date()): Promise<void> {
  const req = parseProtectionRuleRequest(payload);
  if (!req) return;
  const [owner, name] = req.repositoryFullName.split("/");
  const repos = await prisma.repository.findMany({ where: { provider: "github", remoteOwner: { equals: owner, mode: "insensitive" }, remoteName: { equals: name, mode: "insensitive" } }, select: { organizationId: true }, take: 10 });
  for (const organizationId of new Set(repos.map((r) => r.organizationId))) {
    const envs = await prisma.environment.findMany({ where: { organizationId }, select: { id: true, slug: true, name: true, laneMode: true } });
    const env = matchEnvironment(envs, req.environment);
    if (!env || !isLaneMode(env.laneMode) || !lanesOn(env.laneMode)) continue;
    const label = req.actorLogin ? `@${req.actorLogin}` : "A GitHub run";
    const created = await prisma.$transaction(async (tx) => {
      await lockLane(tx, organizationId, env.id);
      const existing = await tx.deployLaneClaim.findFirst({ where: { organizationId, environmentId: env.id, runId: req.runId, state: { in: OPEN } }, select: { id: true } });
      if (existing) return false;
      const claim = await tx.deployLaneClaim.create({ data: { organizationId, environmentId: env.id, source: "github_run", state: "waiting", repositoryFullName: req.repositoryFullName, ref: req.ref, commitSha: req.sha, runId: req.runId, githubEnvironment: req.environment, actorLabel: label } });
      await logEvent(tx, { organizationId, environmentId: env.id, claimId: claim.id, kind: "queued", actorLabel: label, repositoryFullName: req.repositoryFullName, ref: req.ref, runId: req.runId, detail: `Run ${req.runId} asked to deploy ${req.repositoryFullName}${req.ref ? `@${req.ref}` : ""} and joined the line` });
      return true;
    }).catch(() => false);
    if (created) await advanceLane(organizationId, env.id, now).catch(() => undefined);
  }
}

/** `workflow_run` (completed): a held run, or the run of a V19 deploy, finished; free its lane. */
export async function handleLaneWorkflowRunCompleted(payload: unknown, now = new Date()): Promise<void> {
  const done = parseWorkflowRunCompleted(payload);
  if (!done) return;
  const [owner, name] = done.repositoryFullName.split("/");
  const repos = await prisma.repository.findMany({ where: { provider: "github", remoteOwner: { equals: owner, mode: "insensitive" }, remoteName: { equals: name, mode: "insensitive" } }, select: { organizationId: true }, take: 10 });
  for (const organizationId of new Set(repos.map((r) => r.organizationId))) {
    const executions = await prisma.deploymentExecution.findMany({ where: { organizationId, workflowRunId: done.runId }, select: { id: true }, take: 5 });
    const claims = await prisma.deployLaneClaim.findMany({ where: { organizationId, state: { in: OPEN }, OR: [{ runId: done.runId, repositoryFullName: { equals: done.repositoryFullName, mode: "insensitive" } }, ...(executions.length ? [{ executionId: { in: executions.map((e) => e.id) } }] : [])] }, select: { id: true } });
    const ended = done.conclusion === "success" ? "finished" : `ended (${(done.conclusion ?? "unknown").replace(/_/g, " ")})`;
    await finishClaims({ organizationId, ids: claims.map((c) => c.id) }, "run_completed", (c) => `${c.repositoryFullName} run ${done.runId} ${ended}; the lane is free`, now);
  }
}

/* ── Run map approvals ─────────────────────────────────────────────── */

/**
 * A person is about to approve a GitHub environment review from the run map. With the lane on, only the
 * run whose turn it is may be approved; approving it starts its hold.
 */
export async function laneAllowsRunApproval(organizationId: string, repositoryFullName: string, runId: number, githubEnvironment: string): Promise<{ ok: true; claimId: string | null } | { ok: false; message: string }> {
  const claim = await prisma.deployLaneClaim.findFirst({ where: { organizationId, runId: String(runId), githubEnvironment, state: { in: OPEN }, repositoryFullName: { equals: repositoryFullName, mode: "insensitive" } }, select: { id: true, environmentId: true, state: true } }).catch(() => null);
  if (!claim) return { ok: true, claimId: null };
  if (claim.state === "turn" || claim.state === "active") return { ok: true, claimId: claim.id };
  const open = await prisma.deployLaneClaim.findMany({ where: { organizationId, environmentId: claim.environmentId, state: { in: OPEN } }, take: 200 }).catch(() => []);
  const envRow = await prisma.environment.findFirst({ where: { id: claim.environmentId, organizationId }, select: { laneMode: true } }).catch(() => null);
  const mode = envRow && isLaneMode(envRow.laneMode) ? envRow.laneMode : "one_at_a_time";
  const line = sameLine(open.map(toClaim), mode, repositoryFullName);
  const holder = holderOf(line);
  const waiting = line.filter((c) => c.state === "waiting").sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());
  const place = waiting.findIndex((c) => c.id === claim.id) + 1;
  return { ok: false, message: `${holder ? `${holder.actorLabel} is deploying to this environment. ` : ""}This run is ${place > 0 ? `number ${place}` : "waiting"} in line; approve it when it is its turn.` };
}

export async function markRunApproved(organizationId: string, claimId: string | null, actorUserId: string): Promise<void> {
  if (!claimId) return;
  const label = await memberLabel(actorUserId);
  await prisma.$transaction(async (tx) => {
    const row = await tx.deployLaneClaim.findFirst({ where: { id: claimId, organizationId, state: "turn" } });
    if (!row) return;
    await tx.deployLaneClaim.update({ where: { id: row.id }, data: { state: "active", startedAt: new Date() } });
    await logEvent(tx, { organizationId, environmentId: row.environmentId, claimId, kind: "cleared", actorLabel: label, repositoryFullName: row.repositoryFullName, ref: row.ref, runId: row.runId, detail: `Approved ${row.actorLabel}'s run ${row.runId}; it now holds the lane` });
  }).catch(() => undefined);
}

/* ── Owner/admin actions ───────────────────────────────────────────── */

export type LaneAdminError = "environment_not_found" | "invalid_lane_mode" | "invalid_max_hold" | "claim_not_found" | "deploy_lanes_unavailable" | "forbidden";

export async function setLaneSettings(input: { organizationId: string; environmentId: string; userId: string; canManage: boolean; mode: unknown; maxHoldMinutes: unknown }): Promise<{ ok: true } | { ok: false; error: LaneAdminError; status: number }> {
  if (!input.canManage) return { ok: false, error: "forbidden", status: 403 };
  const parsed = parseLaneSettings({ mode: input.mode, maxHoldMinutes: input.maxHoldMinutes });
  if (!parsed.ok) return { ok: false, error: parsed.error, status: 400 };
  const label = await memberLabel(input.userId);
  try {
    const result = await prisma.$transaction(async (tx) => {
      await lockLane(tx, input.organizationId, input.environmentId);
      const env = await tx.environment.findFirst({ where: { id: input.environmentId, organizationId: input.organizationId }, select: { name: true, laneMode: true, laneMaxHoldMinutes: true } });
      if (!env) return null;
      if (env.laneMode === parsed.mode && env.laneMaxHoldMinutes === parsed.maxHoldMinutes) return env;
      await tx.environment.update({ where: { id: input.environmentId }, data: { laneMode: parsed.mode, laneMaxHoldMinutes: parsed.maxHoldMinutes } });
      await logEvent(tx, { organizationId: input.organizationId, environmentId: input.environmentId, kind: "setting_changed", actorLabel: label, detail: parsed.mode === "off" ? "Turned off one deploy at a time" : `Turned on one deploy at a time${parsed.mode === "one_per_repository" ? " per repository" : ""} (longest hold ${parsed.maxHoldMinutes} min)` });
      return env;
    });
    if (!result) return { ok: false, error: "environment_not_found", status: 404 };
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_lane.settings_changed", subjectKind: "environment", subjectId: input.environmentId, summary: parsed.mode === "off" ? `Turned off one deploy at a time for ${result.name}` : `Turned on one deploy at a time${parsed.mode === "one_per_repository" ? " per repository" : ""} for ${result.name} (longest hold ${parsed.maxHoldMinutes} min)`, actorUserId: input.userId }).catch(() => undefined);
    await advanceLane(input.organizationId, input.environmentId).catch(() => undefined);
    return { ok: true };
  } catch {
    return { ok: false, error: "deploy_lanes_unavailable", status: 503 };
  }
}

/**
 * Release a claim by hand: the holder's deploy is stuck or a person in line gave up. Owners and admins
 * may release anyone; anyone may leave the line themselves. Releasing a holder raises a conflict alert,
 * because the earlier deploy may still be running.
 */
export async function releaseLaneClaim(input: { organizationId: string; claimId: string; userId: string; canManage: boolean; now?: Date }): Promise<{ ok: true } | { ok: false; error: LaneAdminError; status: number }> {
  const now = input.now ?? new Date();
  const row = await prisma.deployLaneClaim.findFirst({ where: { id: input.claimId, organizationId: input.organizationId, state: { in: OPEN } } }).catch(() => null);
  if (!row) return { ok: false, error: "claim_not_found", status: 404 };
  const own = row.actorUserId === input.userId;
  if (!input.canManage && !own) return { ok: false, error: "forbidden", status: 403 };
  const label = await memberLabel(input.userId);
  const holding = row.state === "turn" || row.state === "active";
  const reason: LaneEndReason = own && !holding ? "cancelled_by_requester" : "released_by_admin";
  const moved = await prisma.deployLaneClaim.updateMany({ where: { id: row.id, state: row.state }, data: { state: holding ? "released" : "cancelled", endedAt: now, endReason: reason, endedByUserId: input.userId } }).catch(() => ({ count: 0 }));
  if (!moved.count) return { ok: false, error: "claim_not_found", status: 404 };
  const env = await prisma.environment.findFirst({ where: { id: row.environmentId }, select: { name: true } }).catch(() => null);
  const envName = env?.name ?? "the environment";
  const detail = holding
    ? `Released ${row.actorLabel}'s hold on ${envName} (${row.repositoryFullName}${row.runId ? `, run ${row.runId}` : ""}); the next deploy may go`
    : own ? `Left the line for ${envName}` : `Removed ${row.actorLabel} from the line for ${envName}`;
  await logEvent(prisma, { organizationId: input.organizationId, environmentId: row.environmentId, claimId: row.id, kind: holding ? "released" : "cancelled", actorLabel: label, repositoryFullName: row.repositoryFullName, ref: row.ref, runId: row.runId, detail });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: holding ? "deploy_lane.released" : "deploy_lane.left", subjectKind: "environment", subjectId: row.environmentId, summary: detail, actorUserId: input.userId }).catch(() => undefined);
  if (holding) await raiseConflict(input.organizationId, row.environmentId, envName, "released_by_admin", `${label} released ${row.actorLabel}'s hold on ${envName} by hand. If that deploy is still running, the next one may overlap it.`, { claimId: row.id, repositoryFullName: row.repositoryFullName, runId: row.runId, actor: row.actorLabel, releasedBy: label });
  await advanceLane(input.organizationId, row.environmentId, now).catch(() => undefined);
  return { ok: true };
}

/* ── Any pipeline (/api/v1/lanes) ──────────────────────────────────── */

export interface PipelineLaneView {
  status: "go" | "wait";
  /** null when the environment's lane is off: nothing to release. */
  claimId: string | null;
  lane: "on" | "off";
  /** Place in line while waiting (1 = next), null when going. */
  position: number | null;
  ahead: number;
  holder: { actor: string; repository: string; ref: string | null; source: LaneSource; minutes: number } | null;
  /** True when this run already held the lane (a retried step): nothing new was recorded. */
  alreadyHolding: boolean;
  environment: { slug: string; name: string };
  message: string;
}

export type PipelineLaneResult = { ok: true; view: PipelineLaneView } | { ok: false; status: 404 | 503; error: "environment_not_found" | "deploy_lanes_unavailable" | "claim_not_found" };

/**
 * A pipeline asks for its turn on an environment, naming itself with a run key it can say again. The
 * same line V19 deploys, GitHub runs and gated outside runs share: it holds the lane when it is free or
 * its turn came, otherwise it joins once and keeps its place on every retry. It ends its hold with
 * finishPipelineRun; a pipeline that never says so is ended at the environment's hold limit.
 */
export async function pipelineLaneTurn(input: { organizationId: string; environmentSlug: string; userId: string; runKey: string; repositoryFullName: string; ref: string | null; commitSha: string | null; isRollback: boolean; now?: Date }): Promise<PipelineLaneResult> {
  const now = input.now ?? new Date();
  try {
    const env = await prisma.environment.findFirst({ where: { organizationId: input.organizationId, slug: input.environmentSlug }, select: { id: true, slug: true, name: true } });
    if (!env) return { ok: false, status: 404, error: "environment_not_found" };
    const label = await memberLabel(input.userId);
    let stepped: (PostCommit & { environmentName: string }) | null = null;
    const view = await prisma.$transaction(async (tx): Promise<PipelineLaneView> => {
      await lockLane(tx, input.organizationId, env.id);
      stepped = await stepLocked(tx, input.organizationId, env.id, now);
      const settings = await environmentSettings(tx, input.organizationId, env.id);
      const environment = { slug: env.slug, name: env.name };
      if (!settings || settings.mode === "off") {
        return { status: "go", claimId: null, lane: "off", position: null, ahead: 0, holder: null, alreadyHolding: false, environment, message: `${env.name} allows several deploys at once, so this pipeline may go. V19 still records who deploys there.` };
      }
      const rows = await tx.deployLaneClaim.findMany({ where: { organizationId: input.organizationId, environmentId: env.id, state: { in: OPEN } }, take: 200 });
      const slotUsers = (await slotHolders(tx, input.organizationId, env.id, now)).get(env.id);
      const inSlot = Boolean(slotUsers?.has(input.userId));
      const admission = admitPipeline(rows.map((r) => markInSlot(toClaim(r), slotUsers)), settings, { runKey: input.runKey, repositoryFullName: input.repositoryFullName, isRollback: input.isRollback, inSlot });
      const base = { organizationId: input.organizationId, environmentId: env.id, actorLabel: label, repositoryFullName: input.repositoryFullName, ref: input.ref };
      const what = `${input.repositoryFullName}${input.ref ? `@${input.ref}` : ""}`;
      if (admission.kind === "go") {
        if (admission.alreadyHolding) {
          return { status: "go", claimId: admission.reuseClaimId, lane: "on", position: null, ahead: 0, holder: null, alreadyHolding: true, environment, message: `This pipeline already holds ${env.name}. Deploy, then tell V19 it finished.` };
        }
        const claim = admission.reuseClaimId
          ? await tx.deployLaneClaim.update({ where: { id: admission.reuseClaimId }, data: { state: "active", startedAt: now, ref: input.ref, commitSha: input.commitSha } })
          : await tx.deployLaneClaim.create({ data: { ...base, source: "pipeline", state: "active", runId: input.runKey, commitSha: input.commitSha, actorUserId: input.userId, isRollback: input.isRollback, turnAt: now, startedAt: now } });
        await logEvent(tx, { ...base, claimId: claim.id, runId: input.runKey, kind: "started", detail: `Pipeline ${input.runKey} ${input.isRollback ? "started a rollback of" : "started deploying"} ${what}` });
        return { status: "go", claimId: claim.id, lane: "on", position: null, ahead: 0, holder: null, alreadyHolding: false, environment, message: `${env.name} is yours. Deploy, then tell V19 it finished; after ${durationWords(settings.maxHoldMinutes)} V19 lets the next deploy go anyway.` };
      }
      let claimId = admission.joinClaimId;
      if (!claimId) {
        const claim = await tx.deployLaneClaim.create({ data: { ...base, source: "pipeline", state: "waiting", runId: input.runKey, commitSha: input.commitSha, actorUserId: input.userId, isRollback: input.isRollback } });
        claimId = claim.id;
        await logEvent(tx, { ...base, claimId, runId: input.runKey, kind: "queued", detail: `Pipeline ${input.runKey} joined the line ${admission.position === 1 ? "as next" : `at place ${admission.position}`}${input.isRollback ? " (rollback, ahead of ordinary deploys)" : inSlot ? " (in its owner's booked slot)" : ""}` });
      }
      const h = admission.holder;
      return {
        status: "wait", claimId, lane: "on", position: admission.position, ahead: admission.ahead,
        holder: h ? { actor: h.actorLabel, repository: h.repositoryFullName, ref: h.ref, source: h.source, minutes: Math.max(0, Math.floor((now.getTime() - (h.startedAt ?? h.turnAt ?? h.requestedAt).getTime()) / 60_000)) } : null,
        alreadyHolding: false, environment,
        message: busyMessage(env.name, admission, now, inSlot && !input.isRollback, true),
      };
    });
    const post = stepped as (PostCommit & { environmentName: string }) | null;
    if (post) await runPostCommit(post, input.organizationId, env.id, now).catch(() => undefined);
    return { ok: true, view };
  } catch {
    return { ok: false, status: 503, error: "deploy_lanes_unavailable" };
  }
}

/**
 * A pipeline says it is done (deployed, failed or gave up): its hold ends, or it leaves the line, and the
 * next deploy gets its turn. Only claims the key's owner made. Saying it twice is fine.
 */
export async function finishPipelineRun(input: { organizationId: string; environmentSlug: string; userId: string; runKey: string; result: "succeeded" | "failed" | "cancelled" | null; now?: Date }): Promise<{ ok: true; ended: number } | { ok: false; status: 404 | 503; error: "environment_not_found" | "deploy_lanes_unavailable" }> {
  const now = input.now ?? new Date();
  try {
    const env = await prisma.environment.findFirst({ where: { organizationId: input.organizationId, slug: input.environmentSlug }, select: { id: true } });
    if (!env) return { ok: false, status: 404, error: "environment_not_found" };
    const rows = await prisma.deployLaneClaim.findMany({ where: { organizationId: input.organizationId, environmentId: env.id, source: "pipeline", runId: input.runKey, actorUserId: input.userId, state: { in: OPEN } }, select: { id: true } });
    const outcome = input.result ? ` (${input.result})` : "";
    await finishClaims({ organizationId: input.organizationId, ids: rows.map((r) => r.id) }, "pipeline_finished", (c) => `Pipeline ${c.runId ?? ""} finished deploying ${c.repositoryFullName}${outcome}; the lane is free`, now);
    return { ok: true, ended: rows.length };
  } catch {
    return { ok: false, status: 503, error: "deploy_lanes_unavailable" };
  }
}

/* ── Reads ─────────────────────────────────────────────────────────── */

const RUNNING = ["queued", "in_progress"];

async function labelsFor(userIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }).catch(() => []);
  return new Map(users.map((u) => [u.id, u.name?.trim() || u.email || "A workspace member"]));
}

/** "Who's deploying right now": every environment, its holder, its line and any V19 deploys running. */
export async function readDeployLaneBoard(organizationId: string, viewerUserId: string | null, now = new Date()): Promise<DeployLaneBoard> {
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const [envs, claims, executions, conflicts] = await Promise.all([
    prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, slug: true, tier: true, laneMode: true, laneMaxHoldMinutes: true, approvalPolicyId: true, approverGroupId: true, tags: true }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 200 }),
    prisma.deployLaneClaim.findMany({ where: { organizationId, state: { in: OPEN } }, take: 1000 }),
    prisma.deploymentExecution.findMany({ where: { organizationId, status: { in: RUNNING }, createdAt: { gte: since } }, select: { id: true, environmentId: true, repositoryFullName: true, sourceRef: true, triggeredByUserId: true, createdAt: true }, take: 500 }),
    prisma.deployLaneEvent.findMany({ where: { organizationId, kind: "conflict", at: { gte: since } }, orderBy: { at: "desc" }, take: 20 }),
  ]);
  const policyIds = envs.flatMap((e) => (e.approvalPolicyId ? [e.approvalPolicyId] : []));
  const policies = policyIds.length ? await prisma.axiomApprovalPolicy.findMany({ where: { organizationId, id: { in: policyIds } }, select: { id: true, enabled: true, requiredApprovals: true } }).catch(() => []) : [];
  const labels = await labelsFor(executions.map((x) => x.triggeredByUserId));
  const open = await slotsOpenNow(prisma, organizationId, null, now);
  const holders = open.holders;
  const envName = new Map(envs.map((e) => [e.id, e.name]));
  return {
    generatedAt: now.toISOString(),
    environments: envs.map((e) => {
      const p = e.approvalPolicyId ? policies.find((x) => x.id === e.approvalPolicyId) : undefined;
      const needsApproval = Boolean(e.approverGroupId || (p?.enabled && p.requiredApprovals > 0));
      const view = boardEnvironment({
        environmentId: e.id, name: e.name, slug: e.slug, tier: String(e.tier),
        settings: { mode: isLaneMode(e.laneMode) ? e.laneMode : "off", maxHoldMinutes: e.laneMaxHoldMinutes, needsApproval },
        claims: claims.filter((c) => c.environmentId === e.id).map((c) => markRunSlot(markInSlot(toClaim(c), holders.get(e.id)), { slotRequired: slotGateEnabled(e.tags), needsApproval }, open.repos.get(e.id))),
        running: executions.filter((x) => x.environmentId === e.id).map((x) => ({ executionId: x.id, repositoryFullName: x.repositoryFullName, ref: x.sourceRef, actorLabel: labels.get(x.triggeredByUserId) ?? "A workspace member", actorUserId: x.triggeredByUserId, startedAt: x.createdAt })),
        viewerUserId, now,
      });
      return { ...view, running: view.running.map((r) => ({ executionId: r.executionId, repositoryFullName: r.repositoryFullName, ref: r.ref, actorLabel: r.actorLabel, minutes: r.minutes })) };
    }),
    conflicts: conflicts.map((c) => ({ id: c.id, environmentId: c.environmentId, environment: envName.get(c.environmentId) ?? "An environment", at: c.at.toISOString(), detail: c.detail })),
  };
}

/** One environment's timeline: who did what, when (lane events and V19 deploys), newest first. */
export async function readLaneTimeline(organizationId: string, environmentId: string, opts: { days?: number; limit?: number } = {}, now = new Date()): Promise<{ environment: { id: string; name: string }; entries: TimelineEntry[] } | null> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true, name: true } });
  if (!env) return null;
  const days = Math.min(Math.max(Math.floor(opts.days ?? 7), 1), 90);
  const limit = Math.min(Math.max(Math.floor(opts.limit ?? 100), 1), 500);
  const since = new Date(now.getTime() - days * 86_400_000);
  const [events, executions] = await Promise.all([
    prisma.deployLaneEvent.findMany({ where: { organizationId, environmentId, at: { gte: since } }, orderBy: { at: "desc" }, take: limit }),
    prisma.deploymentExecution.findMany({ where: { organizationId, environmentId, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: limit, select: { id: true, repositoryFullName: true, sourceRef: true, status: true, conclusion: true, createdAt: true, completedAt: true, workflowUrl: true, triggeredByUserId: true } }),
  ]);
  const labels = await labelsFor(executions.map((x) => x.triggeredByUserId));
  return {
    environment: env,
    entries: buildTimeline(events.map((e) => ({ ...e, kind: e.kind as LaneEventRow["kind"] })), executions.map((x) => ({ id: x.id, actorLabel: labels.get(x.triggeredByUserId) ?? "A workspace member", repositoryFullName: x.repositoryFullName, ref: x.sourceRef, status: x.status, conclusion: x.conclusion, createdAt: x.createdAt, completedAt: x.completedAt, workflowUrl: x.workflowUrl })), limit),
  };
}

/* ── Every-minute sweep ────────────────────────────────────────────── */

/**
 * Runs from /api/cron/external-gates. For every environment with an open claim: free the lane when its
 * V19 deploy finished, move the lane on (expiries, turns, GitHub clears). For every environment with
 * more than one V19 deploy running at once (lanes on or off), raise one overlap conflict per pair.
 */
export async function sweepDeployLanes(now = new Date(), signal?: AbortSignal): Promise<{ lanes: number; finished: number; overlaps: number }> {
  let finished = 0;
  let overlaps = 0;
  const open = await prisma.deployLaneClaim.findMany({ where: { state: { in: OPEN } }, select: { id: true, organizationId: true, environmentId: true, state: true, executionId: true }, take: 2000 }).catch(() => []);
  // A V19 deploy's hold ends when its deploy completes.
  const withExecution = open.filter((c) => c.state === "active" && c.executionId);
  if (withExecution.length) {
    const executions = await prisma.deploymentExecution.findMany({ where: { id: { in: withExecution.map((c) => c.executionId as string) } }, select: { id: true, organizationId: true, status: true, conclusion: true } }).catch(() => []);
    for (const x of executions) {
      if (signal?.aborted) break;
      if (x.status !== "completed" && x.status !== "tracking_unavailable") continue;
      const claimIds = withExecution.filter((c) => c.executionId === x.id && c.organizationId === x.organizationId).map((c) => c.id);
      await finishClaims({ organizationId: x.organizationId, ids: claimIds }, "deploy_completed", (c) => `${c.actorLabel}'s deploy of ${c.repositoryFullName} ${x.conclusion === "success" ? "succeeded" : x.status === "tracking_unavailable" ? "could not be followed" : `ended (${(x.conclusion ?? "unknown").replace(/_/g, " ")})`}; the lane is free`, now).catch(() => undefined);
      finished += claimIds.length;
    }
  }
  const lanes = new Map<string, { organizationId: string; environmentId: string }>();
  for (const c of open) lanes.set(`${c.organizationId}:${c.environmentId}`, { organizationId: c.organizationId, environmentId: c.environmentId });
  for (const lane of lanes.values()) {
    if (signal?.aborted) break;
    await advanceLane(lane.organizationId, lane.environmentId, now).catch(() => undefined);
  }
  // Overlaps: two or more V19 deploys running on one environment at the same time.
  const running = await prisma.deploymentExecution.findMany({ where: { status: { in: RUNNING }, createdAt: { gte: new Date(now.getTime() - 6 * 3_600_000) } }, select: { id: true, organizationId: true, environmentId: true, repositoryFullName: true, triggeredByUserId: true }, orderBy: { createdAt: "asc" }, take: 2000 }).catch(() => []);
  const byEnv = new Map<string, typeof running>();
  for (const x of running) byEnv.set(`${x.organizationId}:${x.environmentId}`, [...(byEnv.get(`${x.organizationId}:${x.environmentId}`) ?? []), x]);
  for (const group of byEnv.values()) {
    if (group.length < 2 || signal?.aborted) continue;
    const [first, ...rest] = group;
    const labels = await labelsFor(group.map((x) => x.triggeredByUserId));
    const env = await prisma.environment.findFirst({ where: { id: first.environmentId, organizationId: first.organizationId }, select: { name: true, laneMode: true } }).catch(() => null);
    const envName = env?.name ?? "an environment";
    const mode = env && isLaneMode(env.laneMode) ? env.laneMode : "off";
    for (const later of rest) {
      // One deploy per repository: only two deploys of the same repository overlap.
      const first = group.find((x) => laneKey(x, mode) === laneKey(later, mode));
      const other = later;
      if (!first || first === other) continue;
      const detail = `${labels.get(other.triggeredByUserId) ?? "A workspace member"} started deploying ${other.repositoryFullName} to ${envName} while ${labels.get(first.triggeredByUserId) ?? "a workspace member"}'s deploy of ${first.repositoryFullName} was still running.`;
      const logged = await logEvent(prisma, { organizationId: first.organizationId, environmentId: first.environmentId, kind: "conflict", actorLabel: labels.get(other.triggeredByUserId) ?? "A workspace member", repositoryFullName: other.repositoryFullName, detail, dedupeKey: `overlap:${first.id}:${other.id}` });
      if (!logged) continue; // already raised (unique dedupe key)
      overlaps += 1;
      await raiseConflict(first.organizationId, first.environmentId, envName, "overlap", detail, { executionIds: [first.id, other.id] });
    }
  }
  return { lanes: lanes.size, finished, overlaps };
}
