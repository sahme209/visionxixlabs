import "server-only";
/**
 * V19 Batch storage and orchestration (docs/product/v19-batch.md). Composes the pure rules in batchKernel.ts with
 * Prisma, the V19 Hosting agent (pull model) and email alerts. Every decision is audited.
 */
import { Resend } from "resend";
import { secretsForWorkload } from "@/lib/secrets/secretsStore";
import { secretEnvKey } from "@/lib/hosting/hostingPlatform";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { activeFreezes } from "@/lib/releaseops/deploymentFreeze";
import { readSoloWorkspaceFacts, soloSelfApprovalDecision, type SoloWorkspaceRepo } from "@/lib/releaseops/soloSelfApproval";
import {
  BATCH_LEASE_MS, BATCH_MAX_BACKFILL_RUNS, TASK_FINAL, afterFailedAttempt, appendTail, attemptsOf, backfillTimes, definitionDigest,
  attentionItems, BATCH_MAX_CATCH_UP_RUNS, downstreamToStart, dueScheduleTimes, mergeMissed, type MissedWindow, flowTriggerCycle, initialTaskStates, runDataDate, nextScheduledRun, parseDefinition, propagate, retryTaskStates, runEvidence, runStatusOf, slaDueAt, summarizeChange,
  afterWaitAttempt, definitionServers, outputEnvKey, outputsOf, parseTaskOutputs, recordAttempt, runParams, storedOverrides, taskImage, taskServerId, upstreamOf,
  type AttemptRecord, type BatchDefinition, type RunStatus, type TaskState, type TaskStatus,
} from "./batchKernel";
import { resendSendOptions } from "@/lib/email/resendSend";

export interface BatchActor {
  organizationId: string;
  userId: string;
  roles: string[];
  surface: "cockpit" | "desktop";
  /** When the current sign-in was issued (desktop); needed only for a solo owner's self-approval. */
  signedInAt?: Date | null;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: string; status: number; detail?: string };
const fail = (error: string, status: number, detail?: string): { ok: false; error: string; status: number; detail?: string } => ({ ok: false, error, status, ...(detail ? { detail } : {}) });
const isAdmin = (a: BatchActor) => a.roles.includes("owner") || a.roles.includes("admin");
const canOperate = (a: BatchActor) => isAdmin(a) || a.roles.includes("operator");
const audit = (organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string | null, detailJson?: unknown, outcome = "ok") =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "batch_flow", subjectId, summary, actorUserId, outcome, detailJson }).catch(() => false);

function definitionOf(raw: unknown): BatchDefinition | null {
  const parsed = parseDefinition(raw);
  return parsed.ok ? parsed.definition : null;
}

async function frozen(organizationId: string, environmentId: string | null, now: Date): Promise<string | null> {
  if (!environmentId) return null;
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true, name: true, tier: true, changeWindowRuleJson: true } });
  if (!env) return null;
  const { freezes, unreadable } = activeFreezes([env as never], now);
  if (unreadable.length) return "freeze rule unreadable";
  return freezes[0]?.reason ?? null;
}

/** The approved change that produced a definition digest: every run reads its tasks from here, not the flow's latest. */
function approvedChangeFor(flowId: string, digest: string) {
  return prisma.batchFlowChange.findFirst({ where: { flowId, definitionDigest: digest, status: "approved" }, orderBy: { decidedAt: "desc" } });
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * "Runs after" links across the workspace for a proposed definition: every named flow must exist, a flow other flows
 * run after can't be renamed (their links would silently break), and the links must not form a loop.
 * Checked when a change is proposed and again, under a workspace lock, when it is approved.
 */
async function triggerProblem(db: Tx | typeof prisma, organizationId: string, flowId: string | null, def: BatchDefinition): Promise<{ error: string; detail?: string } | null> {
  const flows = await db.batchFlow.findMany({ where: { organizationId }, select: { id: true, name: true, definition: true }, take: 500 });
  const others = flows.filter((f) => f.id !== flowId);
  const current = flowId ? flows.find((f) => f.id === flowId) : null;
  if (current && current.name !== def.name) {
    const users = others.filter((f) => definitionOf(f.definition)?.after?.includes(current.name)).map((f) => f.name);
    if (users.length) return { error: "flow_name_used_by_trigger", detail: users.join(", ") };
  }
  const after = def.after ?? [];
  const unknown = after.filter((n) => !others.some((f) => f.name === n));
  if (unknown.length) return { error: "after_unknown_flow", detail: unknown.join(", ") };
  if (!after.length) return null;
  const graph: Record<string, string[]> = {};
  for (const f of others) graph[f.name] = definitionOf(f.definition)?.after ?? [];
  graph[def.name] = after;
  const cycle = flowTriggerCycle(graph);
  return cycle ? { error: "flow_trigger_cycle", detail: cycle.join(" → ") } : null;
}

/**
 * An upstream run succeeded: start every active flow that runs after it and whose other upstream flows already
 * succeeded for the same data date. Each downstream run is for that date (V19_LOGICAL_DATE), on the downstream
 * flow's current approved version; the unique (flow, trigger, date) key makes this safe to call more than once.
 */
async function startDownstream(run: { id: string; organizationId: string; flowId: string; logicalDate: Date; retryForDate: Date | null }, upstreamName: string, now: Date): Promise<void> {
  const flows = await prisma.batchFlow.findMany({ where: { organizationId: run.organizationId, status: "active" }, take: 500 });
  const candidates = flows.map((f) => ({ flow: f, def: definitionOf(f.definition) })).filter((x) => x.def?.after?.includes(upstreamName));
  if (!candidates.length) return;
  const date = runDataDate(run);
  const names = [...new Set(candidates.flatMap((c) => c.def!.after ?? []))];
  const byName = await prisma.batchFlow.findMany({ where: { organizationId: run.organizationId, name: { in: names } }, select: { id: true, name: true } });
  const done = await prisma.batchRun.findMany({ where: { flowId: { in: byName.map((f) => f.id) }, status: "succeeded", OR: [{ retryForDate: date }, { retryForDate: null, logicalDate: date }] }, select: { flowId: true } });
  const succeeded = new Set(done.map((d) => byName.find((f) => f.id === d.flowId)?.name).filter(Boolean) as string[]);
  const ids = downstreamToStart(upstreamName, candidates.map((c) => ({ id: c.flow.id, name: c.flow.name, status: c.flow.status, after: c.def!.after ?? [] })), succeeded);
  for (const id of ids) {
    const c = candidates.find((x) => x.flow.id === id)!;
    const newId = await createRun(c.flow, c.def!, "upstream", date, null, false, run.id);
    if (newId) await audit(run.organizationId, "batch.run_triggered", c.flow.id, `Started batch flow ${c.flow.name} version ${c.flow.version} after ${c.def!.after!.join(", ")} succeeded for ${date.toISOString()}`, null, { runId: newId, triggeredByRunId: run.id, upstream: c.def!.after, dataDate: date.toISOString(), at: now.toISOString() });
  }
}

// ---------- reading ----------

type MissedColumns = { missedFrom: Date | null; missedTo: Date | null; missedCount: number; missedAtLeast: boolean };
function missedOf(f: MissedColumns): MissedWindow | null {
  return f.missedCount > 0 && f.missedFrom && f.missedTo ? { from: f.missedFrom, to: f.missedTo, count: f.missedCount, atLeast: f.missedAtLeast } : null;
}
function missedColumns(w: MissedWindow | null): MissedColumns {
  return w && w.count > 0 ? { missedFrom: w.from, missedTo: w.to, missedCount: w.count, missedAtLeast: w.atLeast } : { missedFrom: null, missedTo: null, missedCount: 0, missedAtLeast: false };
}

export async function batchOverview(actor: BatchActor) {
  const { organizationId } = actor;
  const [flows, changes, servers, environments] = await Promise.all([
    prisma.batchFlow.findMany({ where: { organizationId }, orderBy: { name: "asc" }, take: 200 }),
    prisma.batchFlowChange.findMany({ where: { organizationId, status: "pending" }, orderBy: { createdAt: "asc" }, take: 100 }),
    prisma.hostingServer.findMany({ where: { organizationId, status: "active" }, select: { id: true, name: true, lastSeenAt: true }, orderBy: { name: "asc" }, take: 100 }),
    prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, tier: true }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 100 }),
  ]);
  const flowIds = flows.map((f) => f.id);
  const recent = flowIds.length ? await prisma.batchRun.findMany({ where: { flowId: { in: flowIds } }, orderBy: { logicalDate: "desc" }, take: Math.min(flowIds.length * 12, 1000), select: { id: true, flowId: true, status: true, trigger: true, logicalDate: true, slaMissed: true, finishedAt: true, startedAt: true, createdAt: true, retryOfRunId: true, retryForDate: true } }) : [];
  const now = new Date();
  const online = (s: { lastSeenAt: Date | null }) => Boolean(s.lastSeenAt && now.getTime() - s.lastSeenAt.getTime() < 5 * 60_000);
  return {
    canAdminister: isAdmin(actor), canOperate: canOperate(actor), userId: actor.userId,
    servers: servers.map((s) => ({ id: s.id, name: s.name, online: online(s) })),
    environments,
    flows: flows.map((f) => {
      const def = definitionOf(f.definition);
      const runs = recent.filter((r) => r.flowId === f.id).slice(0, 12);
      return {
        id: f.id, name: f.name, status: f.status, version: f.version, serverId: f.serverId, environmentId: f.environmentId,
        schedule: def?.schedule ?? null, taskCount: def?.tasks.length ?? 0, slaMinutes: def?.slaMinutes ?? null,
        nextRunAt: f.status === "active" ? f.nextRunAt : null, definition: def, missed: missedOf(f),
        recentRuns: runs, pendingChangeId: changes.find((c) => c.flowId === f.id)?.id ?? null,
      };
    }),
    needsYou: attentionItems({
      flows: flows.map((f) => ({ id: f.id, name: f.name, status: f.status, serverId: f.serverId, serverIds: (() => { const d = definitionOf(f.definition); return d ? definitionServers(d) : undefined; })(), schedule: definitionOf(f.definition)?.schedule ?? null, missed: missedOf(f) })),
      runs: recent,
      changes: changes.map((c) => ({ id: c.id, flowId: c.flowId, flowName: flows.find((f) => f.id === c.flowId)?.name ?? "", createdAt: c.createdAt, mine: c.requestedByUserId === actor.userId })),
      // A flow's server that isn't an active server any more counts as offline.
      serversOnline: Object.fromEntries(flows.flatMap((f) => { const d = definitionOf(f.definition); return d ? definitionServers(d) : f.serverId ? [f.serverId] : []; }).map((id) => { const srv = servers.find((x) => x.id === id); return [id, srv ? online(srv) : false]; })),
    }),
    pendingChanges: changes.map((c) => ({ id: c.id, flowId: c.flowId, flowName: flows.find((f) => f.id === c.flowId)?.name ?? "", baseVersion: c.baseVersion, summary: c.summary, reason: c.reason, requestedByUserId: c.requestedByUserId, createdAt: c.createdAt, definition: c.definition, definitionDigest: c.definitionDigest, mine: c.requestedByUserId === actor.userId })),
  };
}

export async function batchFlowDetail(actor: BatchActor, flowId: string) {
  const flow = await prisma.batchFlow.findFirst({ where: { id: flowId, organizationId: actor.organizationId } });
  if (!flow) return fail("flow_not_found", 404);
  const [runs, changes] = await Promise.all([
    prisma.batchRun.findMany({ where: { flowId }, orderBy: [{ logicalDate: "desc" }, { createdAt: "desc" }], take: 50 }),
    prisma.batchFlowChange.findMany({ where: { flowId }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  return { ok: true as const, data: { flow: { ...flow, definition: definitionOf(flow.definition) }, runs: runs.map(({ evidence: _e, ...r }) => r), changes } };
}

export async function batchRunDetail(actor: BatchActor, runId: string) {
  const run = await prisma.batchRun.findFirst({ where: { id: runId, organizationId: actor.organizationId } });
  if (!run) return fail("run_not_found", 404);
  const tasks = await prisma.batchTaskRun.findMany({ where: { runId }, orderBy: { createdAt: "asc" } });
  return { ok: true as const, data: { run, tasks: tasks.map((t) => ({ ...t, attempts: attemptsOf(t.attempts) })) } };
}

// ---------- governed changes ----------

export async function proposeBatchChange(actor: BatchActor, input: { flowId?: unknown; definition: unknown; reason: unknown }): Promise<Result<{ changeId: string; flowId: string }>> {
  if (!canOperate(actor)) return fail("operator_required", 403);
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  if (reason.length < 3) return fail("reason_required", 400);
  const parsed = parseDefinition(input.definition);
  if (!parsed.ok) return fail(parsed.error, 400, parsed.detail);
  const def = parsed.definition;
  const wanted = definitionServers(def);
  const servers = await prisma.hostingServer.findMany({ where: { id: { in: wanted }, organizationId: actor.organizationId, status: "active" }, select: { id: true } });
  if (!servers.some((x) => x.id === def.serverId)) return fail("server_not_found", 400);
  const missingFor = def.tasks.find((t) => !servers.some((x) => x.id === taskServerId(def, t)));
  if (missingFor) return fail("task_server_not_found", 400, missingFor.name);
  if (def.environmentId && !(await prisma.environment.findFirst({ where: { id: def.environmentId, organizationId: actor.organizationId }, select: { id: true } }))) return fail("environment_not_found", 400);
  const digest = definitionDigest(def);
  const links = await triggerProblem(prisma, actor.organizationId, typeof input.flowId === "string" ? input.flowId : null, def).catch(() => ({ error: "batch_unavailable" }));
  if (links) return fail(links.error, links.error === "batch_unavailable" ? 503 : 400, (links as { detail?: string }).detail);
  try {
    const out = await prisma.$transaction(async (tx) => {
      let flow = typeof input.flowId === "string" ? await tx.batchFlow.findFirst({ where: { id: input.flowId, organizationId: actor.organizationId } }) : null;
      if (typeof input.flowId === "string" && !flow) return fail("flow_not_found", 404);
      if (flow) {
        if (await tx.batchFlowChange.findFirst({ where: { flowId: flow.id, status: "pending" }, select: { id: true } })) return fail("change_pending_exists", 409);
        if (def.name !== flow.name && await tx.batchFlow.findFirst({ where: { organizationId: actor.organizationId, name: def.name, NOT: { id: flow.id } }, select: { id: true } })) return fail("name_taken", 409);
      } else {
        if (await tx.batchFlow.findFirst({ where: { organizationId: actor.organizationId, name: def.name }, select: { id: true } })) return fail("name_taken", 409);
        flow = await tx.batchFlow.create({ data: { organizationId: actor.organizationId, name: def.name, createdByUserId: actor.userId } });
      }
      const summary = summarizeChange(definitionOf(flow.definition), def);
      const change = await tx.batchFlowChange.create({ data: { organizationId: actor.organizationId, flowId: flow.id, baseVersion: flow.version, definition: def as object, definitionDigest: digest, summary: summary as object[], reason, requestedByUserId: actor.userId } });
      return { ok: true as const, data: { changeId: change.id, flowId: flow.id, summary } };
    });
    if (!out.ok) return out;
    await audit(actor.organizationId, "batch.change_proposed", out.data.flowId, `Proposed a change to batch flow ${def.name}: ${out.data.summary.map((s) => s.detail).join("; ").slice(0, 300)}`, actor.userId, { changeId: out.data.changeId, definitionDigest: digest, surface: actor.surface });
    return { ok: true, data: { changeId: out.data.changeId, flowId: out.data.flowId } };
  } catch {
    return fail("batch_unavailable", 503);
  }
}

/**
 * Someone other than the requester approves or rejects a change. Owners and admins decide, or only the members of
 * the environment's approver group when it names one. The owner of a one-person workspace may approve their own
 * change from the desktop app after a fresh sign-in. A freeze on the environment blocks approval (not rejection).
 */
export async function decideBatchChange(actor: BatchActor, input: { changeId: string; decision: unknown; note?: unknown }, now = new Date()): Promise<Result<{ status: string; version: number }>> {
  const decision = input.decision;
  if (decision !== "approve" && decision !== "reject") return fail("invalid_payload", 400);
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 1000) : "";
  const change = await prisma.batchFlowChange.findFirst({ where: { id: input.changeId, organizationId: actor.organizationId } });
  if (!change) return fail("change_not_found", 404);
  if (change.status !== "pending") return fail("change_not_pending", 409);
  const def = definitionOf(change.definition);
  if (!def) return fail("definition_not_object", 409);
  // Authority: approver group of the (proposed) environment, else owners/admins.
  const env = def.environmentId ? await prisma.environment.findFirst({ where: { id: def.environmentId, organizationId: actor.organizationId }, select: { approverGroupId: true } }) : null;
  if (env?.approverGroupId) {
    const group = await prisma.approverGroup.findFirst({ where: { id: env.approverGroupId, organizationId: actor.organizationId }, select: { memberUserIds: true } });
    if (!group?.memberUserIds.includes(actor.userId)) return fail("not_in_approver_group", 403);
  } else if (!isAdmin(actor)) return fail("workspace_admin_required", 403);
  let selfApproved = false;
  if (decision === "approve" && change.requestedByUserId === actor.userId) {
    if (actor.surface !== "desktop") return fail("self_approval_desktop_only", 403);
    const facts = await readSoloWorkspaceFacts(prisma as unknown as SoloWorkspaceRepo, actor.organizationId, actor.userId, now);
    const solo = soloSelfApprovalDecision(facts, { userId: actor.userId, signedInAt: actor.signedInAt ?? null, now });
    if (!solo.ok) return fail(solo.error, 403);
    selfApproved = true;
  }
  if (decision === "approve") {
    const freeze = await frozen(actor.organizationId, def.environmentId, now);
    if (freeze) return fail("environment_frozen", 409, freeze);
  }
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:batch_flow:${change.flowId}`}, 0))`;
    const current = await tx.batchFlowChange.findFirst({ where: { id: change.id } });
    if (!current || current.status !== "pending") return fail("change_not_pending", 409);
    const flow = await tx.batchFlow.findFirst({ where: { id: change.flowId, organizationId: actor.organizationId } });
    if (!flow) return fail("flow_not_found", 404);
    if (decision === "reject") {
      await tx.batchFlowChange.update({ where: { id: change.id }, data: { status: "rejected", decidedByUserId: actor.userId, decidedAt: now, decisionNote: note || null } });
      return { ok: true as const, data: { status: "rejected", version: flow.version, name: flow.name } };
    }
    if (flow.version !== change.baseVersion) {
      await tx.batchFlowChange.update({ where: { id: change.id }, data: { status: "superseded", decidedAt: now } });
      return fail("change_stale", 409);
    }
    // Links across flows are re-checked under one workspace lock, so two approvals can't build a loop between them.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:batch_triggers:${actor.organizationId}`}, 0))`;
    const links = await triggerProblem(tx, actor.organizationId, flow.id, def);
    if (links) return fail(links.error, 409, links.detail);
    const version = flow.version + 1;
    const status = flow.status === "paused" ? "paused" : "active";
    await tx.batchFlow.update({ where: { id: flow.id }, data: {
      name: def.name, version, status, definition: def as object, definitionDigest: change.definitionDigest, approvedChangeId: change.id,
      serverId: def.serverId, environmentId: def.environmentId, nextRunAt: nextScheduledRun(def, now),
    } });
    await tx.batchFlowChange.update({ where: { id: change.id }, data: { status: "approved", decidedByUserId: actor.userId, decidedAt: now, decisionNote: note || null, selfApproved } });
    return { ok: true as const, data: { status: "approved", version, name: def.name } };
  });
  if (!result.ok) return result;
  await audit(actor.organizationId, decision === "approve" ? "batch.change_approved" : "batch.change_rejected", change.flowId,
    `${decision === "approve" ? `Approved version ${result.data.version} of` : "Rejected a change to"} batch flow ${result.data.name}${selfApproved ? " (self-approved in a one-person workspace)" : ""}`,
    actor.userId, { changeId: change.id, requestedByUserId: change.requestedByUserId, definitionDigest: change.definitionDigest, selfApproved, surface: actor.surface });
  return { ok: true, data: { status: result.data.status, version: result.data.version } };
}

export async function setBatchFlowPaused(actor: BatchActor, flowId: string, paused: boolean, now = new Date()): Promise<Result<{ status: string }>> {
  if (!isAdmin(actor)) return fail("workspace_admin_required", 403);
  const flow = await prisma.batchFlow.findFirst({ where: { id: flowId, organizationId: actor.organizationId } });
  if (!flow) return fail("flow_not_found", 404);
  if (flow.status === "draft") return fail("flow_not_active", 409);
  const def = definitionOf(flow.definition);
  const status = paused ? "paused" : "active";
  if (flow.status === status) return { ok: true, data: { status } };
  // Times skipped while paused are never run by themselves (the pause was a choice): they wait as "missed" for a
  // person to run or leave. Counted from when it was paused, or from its last schedule time if that is unknown.
  const since = flow.pausedAt ?? null;
  const skipped = !paused && def?.schedule && since ? dueScheduleTimes(def.schedule, new Date(since.getTime() + 1), now, 0, def.timezone).missed : null;
  const missed = mergeMissed(missedOf(flow), skipped);
  const moved = await prisma.batchFlow.updateMany({
    where: { id: flow.id, status: flow.status, missedCount: flow.missedCount },
    data: paused ? { status, nextRunAt: null, pausedAt: now } : { status, nextRunAt: def ? nextScheduledRun(def, now) : null, pausedAt: null, ...missedColumns(missed) },
  });
  if (moved.count !== 1) return fail("batch_unavailable", 503);
  await audit(actor.organizationId, paused ? "batch.flow_paused" : "batch.flow_resumed", flow.id,
    `${paused ? "Paused" : "Resumed"} batch flow ${flow.name}${skipped ? ` (${skipped.atLeast ? "at least " : ""}${skipped.count} schedule time${skipped.count === 1 ? "" : "s"} skipped while paused, waiting for a decision)` : ""}`,
    actor.userId, { surface: actor.surface, ...(skipped ? { skipped: skipped.count, skippedFrom: skipped.from.toISOString(), skippedTo: skipped.to.toISOString() } : {}) });
  return { ok: true, data: { status } };
}

/**
 * Decide about a flow's missed schedule times: "run" starts them as backfill runs (newest first up to the backfill
 * limit, older ones stay missed; same freeze rule as a backfill, no SLA), "leave" drops them. Both are audited.
 */
export async function decideMissedRuns(actor: BatchActor, flowId: string, decision: unknown, now = new Date()): Promise<Result<{ runIds: string[]; left: number }>> {
  if (!isAdmin(actor)) return fail("workspace_admin_required", 403);
  if (decision !== "run" && decision !== "leave") return fail("invalid_payload", 400);
  const flow = await prisma.batchFlow.findFirst({ where: { id: flowId, organizationId: actor.organizationId } });
  if (!flow) return fail("flow_not_found", 404);
  const held = missedOf(flow);
  if (!held) return fail("no_missed_runs", 409);
  const def = definitionOf(flow.definition);
  if (decision === "leave") {
    const cleared = await prisma.batchFlow.updateMany({ where: { id: flow.id, missedCount: flow.missedCount, missedTo: flow.missedTo }, data: missedColumns(null) });
    if (cleared.count !== 1) return fail("batch_unavailable", 503);
    await audit(actor.organizationId, "batch.missed_runs_left", flow.id, `Left ${held.atLeast ? "at least " : ""}${held.count} missed schedule time${held.count === 1 ? "" : "s"} of batch flow ${flow.name} unrun (${held.from.toISOString()} to ${held.to.toISOString()})`, actor.userId, { count: held.count, from: held.from.toISOString(), to: held.to.toISOString(), surface: actor.surface });
    return { ok: true, data: { runIds: [], left: 0 } };
  }
  if (flow.status !== "active" || !def) return fail("flow_not_active", 409);
  if (!def.schedule) return fail("flow_has_no_schedule", 409);
  const freeze = await frozen(actor.organizationId, def.environmentId, now);
  if (freeze) return fail("environment_frozen", 409, freeze);
  const due = dueScheduleTimes(def.schedule, held.from, held.to, BATCH_MAX_BACKFILL_RUNS, def.timezone);
  // What stays missed: the older times beyond the limit (still a lower bound when the held window was).
  const rest: MissedWindow | null = due.missed ? { ...due.missed, atLeast: due.missed.atLeast || held.atLeast } : null;
  const claimed = await prisma.batchFlow.updateMany({ where: { id: flow.id, missedCount: flow.missedCount, missedTo: flow.missedTo }, data: missedColumns(rest) });
  if (claimed.count !== 1) return fail("batch_unavailable", 503);
  const runIds: string[] = [];
  for (const t of due.run) { const id = await createRun(flow, def, "backfill", t, actor.userId); if (id) runIds.push(id); }
  await audit(actor.organizationId, "batch.missed_runs_started", flow.id, `Started ${runIds.length} missed schedule time${runIds.length === 1 ? "" : "s"} of batch flow ${flow.name}${rest ? ` (${rest.count} older still missed)` : ""}`, actor.userId, { runCount: runIds.length, left: rest?.count ?? 0, from: due.run[0]?.toISOString(), to: due.run[due.run.length - 1]?.toISOString(), surface: actor.surface });
  return { ok: true, data: { runIds, left: rest?.count ?? 0 } };
}

// ---------- runs ----------

const targetOf = (def: BatchDefinition, taskName: string): string => { const t = def.tasks.find((x) => x.name === taskName); return t ? taskServerId(def, t) : def.serverId; };

async function createRun(flow: { id: string; organizationId: string; version: number; definitionDigest: string | null }, def: BatchDefinition, trigger: "schedule" | "manual" | "backfill" | "upstream", logicalDate: Date, requestedByUserId: string | null, rethrowUnexpected = false, triggeredByRunId: string | null = null, withSla = trigger !== "backfill", overrides: Record<string, string> | null = null): Promise<string | null> {
  try {
    return await prisma.$transaction(async (tx) => {
      const run = await tx.batchRun.create({ data: { organizationId: flow.organizationId, flowId: flow.id, version: flow.version, definitionDigest: flow.definitionDigest ?? "", trigger, logicalDate, requestedByUserId, triggeredByRunId, slaDueAt: withSla ? slaDueAt(def, logicalDate) : null, ...(overrides && Object.keys(overrides).length ? { params: overrides } : {}) } });
      await tx.batchTaskRun.createMany({ data: initialTaskStates(def).map((s) => ({ organizationId: flow.organizationId, runId: run.id, flowId: flow.id, taskName: s.name, status: s.status, targetServerId: targetOf(def, s.name) })) });
      return run.id;
    });
  } catch (err) {
    // The same schedule time already has its run (unique logical date).
    if (!rethrowUnexpected || (err as { code?: unknown } | null)?.code === "P2002") return null;
    throw err;
  }
}

export async function runBatchFlowNow(actor: BatchActor, flowId: string, now = new Date(), given?: unknown): Promise<Result<{ runId: string }>> {
  if (!canOperate(actor)) return fail("operator_required", 403);
  const flow = await prisma.batchFlow.findFirst({ where: { id: flowId, organizationId: actor.organizationId } });
  if (!flow) return fail("flow_not_found", 404);
  const def = definitionOf(flow.definition);
  if (flow.status !== "active" || !def) return fail("flow_not_active", 409);
  // Only the settings the approved definition declares can be given, so a run is still the approved version.
  const settings = runParams(def, given);
  if (!settings.ok) return fail(settings.error, 400, settings.detail);
  const changed = Object.keys(settings.overrides).sort();
  const runId = await createRun(flow, def, "manual", new Date(Math.floor(now.getTime() / 1000) * 1000), actor.userId, false, null, true, settings.overrides);
  if (!runId) return fail("batch_unavailable", 503);
  await audit(actor.organizationId, "batch.run_started", flow.id, `Started batch flow ${flow.name} version ${flow.version} by hand${changed.length ? ` with ${changed.map((k) => `${k}=${settings.overrides[k]}`).join(", ").slice(0, 300)}` : ""}`, actor.userId, { runId, surface: actor.surface, ...(changed.length ? { params: settings.overrides } : {}) });
  return { ok: true, data: { runId } };
}

export async function backfillBatchFlow(actor: BatchActor, flowId: string, input: { from: unknown; to: unknown; reason: unknown }, now = new Date()): Promise<Result<{ runIds: string[]; skipped: number }>> {
  if (!isAdmin(actor)) return fail("workspace_admin_required", 403);
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  if (reason.length < 3) return fail("reason_required", 400);
  const from = typeof input.from === "string" ? new Date(input.from) : null;
  const to = typeof input.to === "string" ? new Date(input.to) : null;
  if (!from || !to || !Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to || to > now) return fail("backfill_range_invalid", 400);
  const flow = await prisma.batchFlow.findFirst({ where: { id: flowId, organizationId: actor.organizationId } });
  if (!flow) return fail("flow_not_found", 404);
  const def = definitionOf(flow.definition);
  if (flow.status !== "active" || !def) return fail("flow_not_active", 409);
  if (!def.schedule) return fail("flow_has_no_schedule", 409);
  const freeze = await frozen(actor.organizationId, def.environmentId, now);
  if (freeze) return fail("environment_frozen", 409, freeze);
  const times = backfillTimes(def.schedule, from, to, BATCH_MAX_BACKFILL_RUNS, def.timezone);
  if (times === null) return fail("backfill_too_many", 400);
  if (!times.length) return fail("backfill_empty", 400);
  const runIds: string[] = [];
  for (const t of times) { const id = await createRun(flow, def, "backfill", t, actor.userId); if (id) runIds.push(id); }
  await audit(actor.organizationId, "batch.backfill_started", flow.id, `Backfilled batch flow ${flow.name} for ${runIds.length} schedule time${runIds.length === 1 ? "" : "s"} from ${times[0].toISOString()} to ${times[times.length - 1].toISOString()}: ${reason}`, actor.userId, { runCount: runIds.length, skipped: times.length - runIds.length, from: times[0].toISOString(), to: times[times.length - 1].toISOString(), surface: actor.surface });
  return { ok: true, data: { runIds, skipped: times.length - runIds.length } };
}

/**
 * Retry from failure: a new run of the SAME approved version as a finished run, re-running only the tasks that did
 * not succeed there (succeeded tasks are carried over and not run again). One retry per run; the retry can itself be
 * retried. Tasks get the retried run's data date as V19_LOGICAL_DATE.
 */
export async function retryBatchRun(actor: BatchActor, runId: string, now = new Date()): Promise<Result<{ runId: string; rerun: string[]; carried: string[] }>> {
  if (!canOperate(actor)) return fail("operator_required", 403);
  const run = await prisma.batchRun.findFirst({ where: { id: runId, organizationId: actor.organizationId } });
  if (!run) return fail("run_not_found", 404);
  if (run.status !== "failed" && run.status !== "cancelled") return fail("run_not_retryable", 409);
  const flow = await prisma.batchFlow.findFirst({ where: { id: run.flowId, organizationId: actor.organizationId } });
  if (!flow) return fail("flow_not_found", 404);
  if (flow.status !== "active") return fail("flow_not_active", 409);
  const already = await prisma.batchRun.findFirst({ where: { retryOfRunId: run.id }, select: { id: true } });
  if (already) return fail("run_already_retried", 409);
  // The run's own version, from the change that approved that exact digest; a retry never picks up a newer definition.
  const change = await approvedChangeFor(run.flowId, run.definitionDigest);
  const def = definitionOf(change?.definition);
  if (!def) return fail("run_version_unavailable", 409);
  const tasks = await prisma.batchTaskRun.findMany({ where: { runId: run.id } });
  const plan = retryTaskStates(def, tasks.map((t) => ({ name: t.taskName, status: t.status as TaskStatus })));
  if (!plan) return fail("run_not_retryable", 409);
  const forDate = run.retryForDate ?? run.logicalDate;
  let newId: string;
  try {
    newId = await prisma.$transaction(async (tx) => {
      const created = await tx.batchRun.create({ data: {
        organizationId: run.organizationId, flowId: run.flowId, version: run.version, definitionDigest: run.definitionDigest, trigger: "retry",
        logicalDate: new Date(Math.floor(now.getTime() / 1000) * 1000), retryOfRunId: run.id, retryForDate: forDate, requestedByUserId: actor.userId,
        slaDueAt: run.trigger === "backfill" ? null : slaDueAt(def, now),
        ...(run.params ? { params: run.params as object } : {}),
      } });
      await tx.batchTaskRun.createMany({ data: plan.states.map((st) => ({
        organizationId: run.organizationId, runId: created.id, flowId: run.flowId, taskName: st.name, status: st.status, targetServerId: targetOf(def, st.name),
        // A carried-over task keeps the values it handed on, so the tasks after it still read them.
        ...(st.status === "succeeded" ? { finishedAt: now, logTail: `##v19 succeeded in run ${run.id}; carried over, not run again\n`, ...(Object.keys(outputsOf(tasks.find((t) => t.taskName === st.name)?.outputs)).length ? { outputs: outputsOf(tasks.find((t) => t.taskName === st.name)?.outputs) } : {}) } : {}),
      })) });
      return created.id;
    });
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === "P2002") return fail("run_already_retried", 409);
    throw err;
  }
  await audit(actor.organizationId, "batch.run_retried", run.flowId, `Retried the failed tasks of batch flow ${flow.name} version ${run.version}: ${plan.rerun.join(", ")}`, actor.userId, { runId: newId, retryOfRunId: run.id, rerun: plan.rerun, carried: plan.carried, version: run.version, surface: actor.surface });
  return { ok: true, data: { runId: newId, rerun: plan.rerun, carried: plan.carried } };
}

export async function cancelBatchRun(actor: BatchActor, runId: string, now = new Date()): Promise<Result<{ status: string }>> {
  if (!canOperate(actor)) return fail("operator_required", 403);
  const run = await prisma.batchRun.findFirst({ where: { id: runId, organizationId: actor.organizationId } });
  if (!run) return fail("run_not_found", 404);
  if (run.status !== "queued" && run.status !== "running") return fail("run_not_active", 409);
  await prisma.batchTaskRun.updateMany({ where: { runId, status: { in: ["waiting", "queued"] } }, data: { status: "cancelled", finishedAt: now } });
  await prisma.batchTaskRun.updateMany({ where: { runId, status: "running" }, data: { cancelRequested: true } });
  await audit(actor.organizationId, "batch.run_cancel_requested", run.flowId, "Cancelled a batch run", actor.userId, { runId, surface: actor.surface });
  await settleRun(runId, now, true);
  const after = await prisma.batchRun.findFirst({ where: { id: runId }, select: { status: true } });
  return { ok: true, data: { status: after?.status ?? run.status } };
}

/** Recompute a run from its tasks: queue tasks whose upstream finished, finish and seal it when nothing is left. */
async function settleRun(runId: string, now: Date, cancelled = false): Promise<void> {
  const run = await prisma.batchRun.findFirst({ where: { id: runId } });
  if (!run || run.status === "succeeded" || run.status === "failed" || run.status === "cancelled") return;
  const flow = await prisma.batchFlow.findFirst({ where: { id: run.flowId } });
  const tasks = await prisma.batchTaskRun.findMany({ where: { runId } });
  // The run's own version: the definition comes from the change that approved that exact digest.
  const runChange = await approvedChangeFor(run.flowId, run.definitionDigest);
  const def = definitionOf(runChange?.definition);
  const states: TaskState[] = tasks.map((t) => ({ name: t.taskName, status: t.status as TaskStatus }));
  const next = def ? propagate(def, states) : states;
  for (const s of next) {
    const before = states.find((x) => x.name === s.name);
    if (before && before.status !== s.status) await prisma.batchTaskRun.updateMany({ where: { runId, taskName: s.name, status: before.status }, data: { status: s.status, ...(s.status === "upstream_failed" || s.status === "skipped" ? { finishedAt: now } : {}) } });
  }
  const anyCancelled = cancelled || next.some((s) => s.status === "cancelled");
  const status: RunStatus = runStatusOf(next, anyCancelled);
  if (status === "queued" || status === "running") {
    if (status === "running" && run.status === "queued") await prisma.batchRun.updateMany({ where: { id: runId, status: "queued" }, data: { status: "running", startedAt: run.startedAt ?? now } });
    return;
  }
  const slaMissed = run.slaMissed || Boolean(run.slaDueAt && now > run.slaDueAt);
  const finalTasks = await prisma.batchTaskRun.findMany({ where: { runId } });
  const servers = [...new Set(finalTasks.map((t) => t.serverId).filter(Boolean))] as string[];
  const { record, digest } = runEvidence({
    runId, flowId: run.flowId, flowName: flow?.name ?? "", version: run.version, definitionDigest: run.definitionDigest,
    approvedChangeId: runChange?.id ?? null, approvedByUserId: runChange?.decidedByUserId ?? null, selfApproved: runChange?.selfApproved ?? false,
    trigger: run.trigger, logicalDate: run.logicalDate.toISOString(), status, slaMissed, serverId: servers[0] ?? null,
    tasks: finalTasks.map((t) => {
      const outputs = outputsOf(t.outputs);
      return { name: t.taskName, status: t.status, attempts: attemptsOf(t.attempts), ...(Object.keys(outputs).length ? { outputs } : {}), ...(t.serverId && def && t.serverId !== def.serverId ? { serverId: t.serverId } : {}) };
    }),
    ...(def && Object.keys(storedOverrides(def, run.params)).length ? { params: storedOverrides(def, run.params) } : {}),
    ...(run.retryOfRunId ? { retryOfRunId: run.retryOfRunId } : {}),
    ...(run.triggeredByRunId ? { triggeredByRunId: run.triggeredByRunId } : {}),
  });
  const done = await prisma.batchRun.updateMany({ where: { id: runId, status: { in: ["queued", "running"] } }, data: { status, finishedAt: now, slaMissed, evidenceDigest: digest, evidence: record as object } });
  if (done.count !== 1) return;
  if (slaMissed && !run.slaAlertedAt) await markSlaMissed({ ...run, status }, now);
  // Never let a downstream problem undo or hide this run's result.
  if (status === "succeeded" && flow) await startDownstream(run, flow.name, now).catch(() => undefined);
  await audit(run.organizationId, "batch.run_finished", run.flowId, `Batch flow ${flow?.name ?? ""} run ${status}${slaMissed ? " (SLA missed)" : ""}`, null, { runId, status, evidenceDigest: digest, version: run.version, trigger: run.trigger, logicalDate: run.logicalDate.toISOString() }, status === "succeeded" ? "ok" : status === "cancelled" ? "skipped" : "error");
  if (status === "failed") await alert(run.organizationId, `Batch flow ${flow?.name ?? ""} failed`, `The ${run.trigger} run for ${run.logicalDate.toISOString()} failed. Failed tasks: ${finalTasks.filter((t) => t.status === "failed").map((t) => t.taskName).join(", ") || "none"}. Open Batches → Run on V19 in the V19 desktop app to read the logs.`);
}

// ---------- the agent (pull model) ----------

interface AgentServer { id: string; organizationId: string; status: string }

export interface ClaimedBatchTask {
  taskRunId: string; runId: string; flow: string; task: string; attempt: number; image: string; command: string; env: Record<string, string>; timeoutMinutes: number;
  /** V19 Secrets for this task as [ENV_KEY, value]; the agent adds them to the container and masks them in logs. */
  secrets: Array<[string, string]>;
}

/**
 * A server asks for the next batch task of its workspace that is assigned to it. Due schedules are turned into runs
 * first (so schedules keep minute precision while a server polls). Oldest run first, respecting maxActiveRuns.
 */
export async function claimBatchTask(server: AgentServer, now = new Date()): Promise<ClaimedBatchTask | null> {
  if (server.status !== "active") return null;
  // A server that only runs batch tasks still counts as online while it keeps asking for work.
  await prisma.hostingServer.update({ where: { id: server.id }, data: { lastSeenAt: now } }).catch(() => undefined);
  await tickSchedules(now, server.organizationId).catch(() => undefined);
  const flows = await prisma.batchFlow.findMany({ where: { organizationId: server.organizationId, status: "active" }, select: { id: true, serverId: true }, take: 500 });
  if (!flows.length) return null;
  // This server's tasks: the ones that name it, and tasks from before tasks could name a server whose flow runs here.
  const candidates = await prisma.batchTaskRun.findMany({
    where: {
      organizationId: server.organizationId, flowId: { in: flows.map((f) => f.id) }, status: "queued",
      AND: [
        { OR: [{ notBefore: null }, { notBefore: { lte: now } }] },
        { OR: [{ targetServerId: server.id }, { targetServerId: null, flowId: { in: flows.filter((f) => f.serverId === server.id).map((f) => f.id) } }] },
      ],
    },
    orderBy: { createdAt: "asc" }, take: 50,
  });
  if (!candidates.length) return null;
  const runs = await prisma.batchRun.findMany({ where: { id: { in: [...new Set(candidates.map((c) => c.runId))] } } });
  const activeByFlow = new Map<string, Set<string>>();
  for (const r of await prisma.batchRun.findMany({ where: { flowId: { in: flows.map((f) => f.id) }, status: "running" }, select: { id: true, flowId: true } })) {
    if (!activeByFlow.has(r.flowId)) activeByFlow.set(r.flowId, new Set());
    activeByFlow.get(r.flowId)!.add(r.id);
  }
  const ordered = candidates.map((c) => ({ c, run: runs.find((r) => r.id === c.runId)! })).filter((x) => x.run && (x.run.status === "queued" || x.run.status === "running"))
    .sort((a, b) => a.run.logicalDate.getTime() - b.run.logicalDate.getTime() || a.c.createdAt.getTime() - b.c.createdAt.getTime());
  const defs = new Map<string, BatchDefinition | null>();
  for (const { c, run } of ordered) {
    const key = `${run.flowId}:${run.definitionDigest}`;
    if (!defs.has(key)) {
      const change = await approvedChangeFor(run.flowId, run.definitionDigest);
      defs.set(key, definitionOf(change?.definition));
    }
    const def = defs.get(key);
    if (!def) continue;
    const task = def.tasks.find((t) => t.name === c.taskName);
    if (!task || taskServerId(def, task) !== server.id) continue;
    const active = activeByFlow.get(run.flowId) ?? new Set<string>();
    if (run.status === "queued" && active.size >= def.maxActiveRuns) continue;
    const attempt = c.attempt + 1;
    const won = await prisma.batchTaskRun.updateMany({ where: { id: c.id, status: "queued" }, data: { status: "running", attempt, serverId: server.id, startedAt: now, leaseExpiresAt: new Date(now.getTime() + BATCH_LEASE_MS), exitCode: null, cancelRequested: false, logTail: appendTail(c.logTail, `${c.logTail ? "\n" : ""}##v19 attempt ${attempt} on this server at ${now.toISOString()}\n`) } });
    if (won.count !== 1) continue;
    if (run.status === "queued") { await prisma.batchRun.updateMany({ where: { id: run.id, status: "queued" }, data: { status: "running", startedAt: now } }); active.add(run.id); activeByFlow.set(run.flowId, active); }
    // Secrets are resolved for the flow's environment as each task starts, and recorded once per run.
    const secrets = def.secrets?.length
      ? (await secretsForWorkload(server.organizationId, def.secrets, def.environmentId, { kind: "batch", key: `batch:${run.flowId}`, id: run.id, label: `Batch flow ${def.name}` }, now).catch(() => ({ values: [] as Array<[string, string]> }))).values.map(([n, v]) => [secretEnvKey(n), v] as [string, string])
      : [];
    // Run settings (defaults with this run's values) and the values upstream tasks handed on.
    const params = Object.fromEntries(Object.entries({ ...(def.params ?? {}), ...storedOverrides(def, run.params) }).map(([k, v]) => [`V19_PARAM_${k}`, v]));
    const upstream = upstreamOf(def, task.name);
    const handed: Record<string, string> = {};
    if (upstream.length) {
      for (const up of await prisma.batchTaskRun.findMany({ where: { runId: run.id, taskName: { in: upstream }, status: "succeeded" }, select: { taskName: true, outputs: true } }).catch(() => []))
        for (const [name, value] of Object.entries(outputsOf(up.outputs))) handed[outputEnvKey(up.taskName, name)] = value;
    }
    return {
      taskRunId: c.id, runId: run.id, flow: def.name, task: task.name, attempt, image: taskImage(def, task), command: task.command, timeoutMinutes: task.timeoutMinutes,
      env: { ...def.env, ...params, ...handed, V19_RUN_ID: run.id, V19_TASK: task.name, V19_ATTEMPT: String(attempt), V19_LOGICAL_DATE: (run.retryForDate ?? run.logicalDate).toISOString(), V19_FLOW: def.name },
      secrets,
    };
  }
  return null;
}

export interface BatchTaskReport { log?: unknown; done?: { exitCode?: unknown; status?: unknown; reason?: unknown } }

export async function reportBatchTask(server: AgentServer, taskRunId: string, report: BatchTaskReport, now = new Date()): Promise<Result<{ cancel: boolean }>> {
  const task = await prisma.batchTaskRun.findFirst({ where: { id: taskRunId, organizationId: server.organizationId, serverId: server.id, status: "running" } });
  if (!task) return fail("task_not_found", 404);
  const log = typeof report.log === "string" ? report.log.slice(0, 500_000) : "";
  if (!report.done) {
    await prisma.batchTaskRun.update({ where: { id: task.id }, data: { leaseExpiresAt: new Date(now.getTime() + BATCH_LEASE_MS), ...(log ? { logTail: appendTail(task.logTail, log) } : {}) } });
    return { ok: true, data: { cancel: task.cancelRequested } };
  }
  const exitCode = typeof report.done.exitCode === "number" && Number.isInteger(report.done.exitCode) ? report.done.exitCode : null;
  const raw = report.done.status;
  const outcome = task.cancelRequested ? "cancelled" : raw === "succeeded" && exitCode === 0 ? "succeeded" : raw === "timed_out" ? "timed_out" : "failed";
  const reason = typeof report.done.reason === "string" ? report.done.reason.slice(0, 200) : outcome === "timed_out" ? "timed_out" : null;
  await finishAttempt(task, outcome, exitCode, reason, now, log);
  return { ok: true, data: { cancel: false } };
}

async function finishAttempt(task: { id: string; runId: string; flowId: string; taskName: string; attempt: number; startedAt: Date | null; attempts: unknown; logTail: string | null; status: string }, outcome: "succeeded" | "failed" | "timed_out" | "cancelled", exitCode: number | null, reason: string | null, now: Date, log = ""): Promise<void> {
  let status: TaskStatus = outcome === "succeeded" ? "succeeded" : outcome === "cancelled" ? "cancelled" : "failed";
  let notBefore: Date | null = null;
  let recorded: string = outcome, why = reason, waiting = false;
  const earlier = attemptsOf(task.attempts);
  if (status === "failed") {
    const run = await prisma.batchRun.findFirst({ where: { id: task.runId }, select: { definitionDigest: true, flowId: true } });
    const change = run ? await approvedChangeFor(run.flowId, run.definitionDigest) : null;
    const spec = definitionOf(change?.definition)?.tasks.find((t) => t.name === task.taskName);
    if (spec?.waitFor) {
      // A waiting task: "not yet" is not a failure. Check again until its window (from the first try) closes.
      const first = earlier[0]?.startedAt ? new Date(earlier[0].startedAt) : task.startedAt ?? now;
      const next = afterWaitAttempt(spec.waitFor, first, now);
      waiting = true;
      if (next.status === "queued") { status = "queued"; notBefore = next.notBefore; recorded = "not_yet"; }
      else why = "wait_timed_out";
    } else {
      const next = spec ? afterFailedAttempt(spec, task.attempt, now) : { status: "failed" as const };
      if (next.status === "queued") { status = "queued"; notBefore = next.notBefore; }
    }
  }
  const record: AttemptRecord = { attempt: task.attempt, status: recorded, exitCode, reason: why, startedAt: task.startedAt?.toISOString() ?? null, finishedAt: now.toISOString() };
  const attempts = recordAttempt(earlier, record);
  const full = `${task.logTail ?? ""}${log}`;
  // Values handed on come from the final, successful attempt only.
  const outputs = status === "succeeded" ? parseTaskOutputs(full.slice(Math.max(0, full.lastIndexOf(`##v19 attempt ${task.attempt} on this server`)))) : {};
  const tail = appendTail(task.logTail, `${log}${log && !log.endsWith("\n") ? "\n" : ""}##v19 attempt ${task.attempt} ${recorded === "not_yet" ? "not ready yet" : outcome}${exitCode !== null ? ` (exit ${exitCode})` : ""}${why ? `: ${why}` : ""}${status === "queued" ? `; ${waiting ? "checking again" : "retrying"} after ${notBefore!.toISOString()}` : ""}\n`);
  const done = await prisma.batchTaskRun.updateMany({ where: { id: task.id, status: "running" }, data: {
    status, exitCode, attempts: attempts as object[], logTail: tail, leaseExpiresAt: null, notBefore, ...(Object.keys(outputs).length ? { outputs } : {}),
    ...(status === "queued" ? { serverId: null } : { finishedAt: now }),
  } });
  if (done.count === 1) await settleRun(task.runId, now);
}

// ---------- scheduling, SLA and lost servers ----------

/** Turn due schedule times into runs (once each), and move each flow's next time on. */
export async function tickSchedules(now = new Date(), organizationId?: string, budget?: SweepBudget): Promise<number> {
  // Oldest due first, so flows that waited longest are never the ones a short budget leaves for the next tick.
  const due = await prisma.batchFlow.findMany({ where: { status: "active", nextRunAt: { lte: now }, ...(organizationId ? { organizationId } : {}) }, orderBy: { nextRunAt: "asc" }, take: 100 });
  let created = 0;
  for (const flow of due) {
    // Out of time: the rest stay due (nextRunAt untouched) and the next tick takes them.
    if (budget?.spent()) { budget.deferred++; continue; }
    // One flow's bad definition or failed write never stops the other flows' runs.
    try {
      const def = definitionOf(flow.definition);
      if (!def?.schedule || !flow.nextRunAt) continue;
      // Every schedule time since nextRunAt is due. Normally that is one; after an outage there can be many: the
      // flow's catch-up rule runs the newest one (default) or up to 24 newest, and the rest are kept as "missed".
      const due = dueScheduleTimes(def.schedule, flow.nextRunAt, now, def.catchUp === "all" ? BATCH_MAX_CATCH_UP_RUNS : 1, def.timezone);
      const held = missedOf(flow);
      const missed = mergeMissed(held, due.missed);
      // Claim these schedule times by moving nextRunAt on first; a parallel tick (or a person deciding about the
      // missed times) that wins makes this one do nothing.
      const next = nextScheduledRun(def, now);
      const moved = await prisma.batchFlow.updateMany({ where: { id: flow.id, nextRunAt: flow.nextRunAt, missedCount: flow.missedCount }, data: { nextRunAt: next, ...missedColumns(missed) } });
      if (moved.count !== 1) continue;
      try {
        // Oldest first; only the newest due time keeps the SLA (an older catch-up time is late by definition).
        for (const [i, t] of due.run.entries()) if (await createRun(flow, def, "schedule", t, null, true, null, i === due.run.length - 1)) created++;
        if (due.missed) await audit(flow.organizationId, "batch.schedule_missed", flow.id,
          `Batch flow ${flow.name} missed ${due.missed.atLeast ? "at least " : ""}${due.missed.count} schedule time${due.missed.count === 1 ? "" : "s"} (${due.missed.from.toISOString()} to ${due.missed.to.toISOString()}) while V19 could not start runs; ${due.run.length} ran${def.catchUp === "all" ? " (catching up)" : " (only the latest)"}`,
          null, { count: due.missed.count, from: due.missed.from.toISOString(), to: due.missed.to.toISOString(), ran: due.run.length }, "error");
      } catch {
        // A run couldn't be written (not "already exists"): give the schedule times back so the next tick creates
        // them (runs already written are deduplicated by their logical date), instead of silently skipping them.
        await prisma.batchFlow.updateMany({ where: { id: flow.id, nextRunAt: next }, data: { nextRunAt: flow.nextRunAt, ...missedColumns(held) } }).catch(() => undefined);
      }
    } catch { /* next tick tries this flow again */ }
  }
  return created;
}

/** A sweep's time allowance: past the deadline, items left are counted as deferred and stay due for the next tick. */
export type SweepBudget = { spent: () => boolean; deferred: number };

/** The cron allows 120 s; stop starting new work at 90 s so the response (and the Engine record) is always written. */
export const BATCH_SWEEP_BUDGET_MS = 90_000;
/** Missed-SLA alerts are emails: a few at a time, so a slow mail service can't serialize 100 sends past the deadline. */
const SLA_ALERTS_AT_ONCE = 5;

export async function sweepBatch(now = new Date(), clock: () => number = Date.now): Promise<{ scheduled: number; lost: number; late: number; errors?: number; deferred?: number }> {
  // Each phase and each item runs on its own: one broken task or run can't stop the minute's sweep,
  // which would leave every later lost runner unrecovered and every later missed SLA unannounced.
  const deadline = clock() + BATCH_SWEEP_BUDGET_MS;
  const budget: SweepBudget = { spent: () => clock() >= deadline, deferred: 0 };
  let errors = 0;
  const scheduled = await tickSchedules(now, undefined, budget).catch(() => { errors++; return 0; });
  const stale = await prisma.batchTaskRun.findMany({ where: { status: "running", leaseExpiresAt: { lt: now } }, orderBy: { leaseExpiresAt: "asc" }, take: 100 }).catch(() => { errors++; return []; });
  let lost = 0;
  for (const t of stale) {
    if (budget.spent()) { budget.deferred++; continue; }
    lost++;
    await finishAttempt(t, "failed", null, "runner_lost", now).catch(() => { errors++; });
  }
  const late = await prisma.batchRun.findMany({ where: { status: { in: ["queued", "running"] }, slaDueAt: { lt: now }, slaAlertedAt: null }, orderBy: { slaDueAt: "asc" }, take: 100 }).catch(() => { errors++; return []; });
  let alerted = 0;
  for (let i = 0; i < late.length; i += SLA_ALERTS_AT_ONCE) {
    // Unmarked runs keep slaAlertedAt null, so the next tick announces them; nothing is lost by stopping here.
    if (budget.spent()) { budget.deferred += late.length - i; break; }
    const batch = late.slice(i, i + SLA_ALERTS_AT_ONCE);
    alerted += batch.length;
    const settled = await Promise.allSettled(batch.map((run) => markSlaMissed(run, now)));
    errors += settled.filter((r) => r.status === "rejected").length;
  }
  const result = { scheduled, lost, late: alerted };
  return { ...result, ...(errors ? { errors } : {}), ...(budget.deferred ? { deferred: budget.deferred } : {}) };
}

/** Record a missed SLA once per run (audit + email), whether the sweep sees it late or the run finishes late. */
async function markSlaMissed(run: { id: string; organizationId: string; flowId: string; logicalDate: Date; slaDueAt: Date | null; status: string }, now: Date): Promise<void> {
  const marked = await prisma.batchRun.updateMany({ where: { id: run.id, slaAlertedAt: null }, data: { slaMissed: true, slaAlertedAt: now } });
  if (marked.count !== 1) return;
  const flow = await prisma.batchFlow.findFirst({ where: { id: run.flowId }, select: { name: true } });
  await audit(run.organizationId, "batch.sla_missed", run.flowId, `Batch flow ${flow?.name ?? ""} missed its SLA for ${run.logicalDate.toISOString()}`, null, { runId: run.id, slaDueAt: run.slaDueAt?.toISOString() }, "error");
  const where = run.status === "queued" || run.status === "running" ? `It hasn't finished and is ${run.status}.` : `It finished late (${run.status}).`;
  await alert(run.organizationId, `Batch flow ${flow?.name ?? ""} missed its SLA`, `The run for ${run.logicalDate.toISOString()} was due by ${run.slaDueAt?.toISOString()}. ${where} Open Batches → Run on V19 in the V19 desktop app to see it.`);
}

/** Email the workspace's owners and admins. Best-effort: an email outage never blocks the batch run. */
async function alert(organizationId: string, subject: string, text: string): Promise<void> {
  try {
    const key = process.env.RESEND_API_KEY;
    if (!key) return;
    const members = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } }, select: { userId: true }, take: 20 });
    const users = await prisma.user.findMany({ where: { id: { in: members.map((m) => m.userId) } }, select: { email: true }, take: 20 });
    const to = users.map((u) => u.email).filter(Boolean);
    if (!to.length) return;
    await new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to, subject: `V19 Batch: ${subject}`, text: `${text}\n\nSent by V19 Batch.` }, resendSendOptions());
  } catch { /* best-effort */ }
}

export const __test = { settleRun, finishAttempt, TASK_FINAL };
