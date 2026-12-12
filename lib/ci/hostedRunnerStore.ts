import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { record as auditRecord, type AuditAction } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { installCommand } from "@/lib/hosting/agentRelease";
import { ENROLLMENT_TTL_MS, hashToken, newEnrollmentToken } from "@/lib/hosting/hostingKernel";
import { CI_FINAL, parsePipeline, type CiJobStatus } from "./ciKernel";
import type { HostedMachines } from "./hostedRunnerAws";
import type { HostedBilling } from "./hostedRunnerBilling";
import {
  admitRun, type AdmitRefusal, chargeForRun, estimateRun, holdRefusal, HOSTED_CI_MEMORY_MB, HOSTED_RUNNERS, HOSTED_SERVER_NAME, hostedBootScript, hostedLaunchToken, hostedSpeed,
  isHostedSpeed, machineStep, settledCents, type HostedSpeed,
} from "./hostedRunners";

/**
 * V19-hosted runners: the part that touches the database and AWS. Run by the cron
 * /api/cron/hosted-runners every minute, only while V19_HOSTED_RUNNERS is on.
 *
 * For each workspace that switched hosted runners on, in this order:
 *   1. waiting test runs get a hold (the most they can cost) or a refusal with the reason: every one in
 *      "auto" mode, only those a person started (startHostedRun) in "ask" mode, the default;
 *   2. every finished run on the workspace's hosted machine gets its charge;
 *   3. the machine is started when held runs wait, and removed after two idle minutes.
 *
 * Money comes from the workspace's prepaid balance (lib/ci/hostedRunnerBilling.ts): a run waits until
 * its hold is taken from the balance, so nothing runs unpaid, and its charge lands on the statement.
 */
/** "ask": a person starts each waiting run on V19's machine. "auto": every waiting run is started. */
export type HostedMode = "ask" | "auto";
export const isHostedMode = (v: unknown): v is HostedMode => v === "ask" || v === "auto";

export interface HostedDeps { machines: HostedMachines | null; billing: HostedBilling }
export interface HostedReconcileResult { workspaces: number; held: number; refused: number; charged: number; started: number; removed: number; errors: number; notConfigured: boolean }

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const appUrl = () => process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://visionxixlabs.com";

async function audit(organizationId: string, action: AuditAction, entityRef: string, detail: Record<string, unknown>, actorUserId?: string) {
  try {
    await auditRecord({ organizationId: organizationId as OrganizationId, ...(actorUserId ? { actorUserId: actorUserId as UserId } : {}), action, outcome: "success", entityRef, correlationId: randomUUID() as CorrelationId, detail });
  } catch { /* best-effort */ }
}

/** Spent (charged) this month and still held, in cents. */
export async function hostedMoney(organizationId: string, now = new Date()): Promise<{ spentCents: number; heldCents: number }> {
  const [spent, held] = await Promise.all([
    prisma.hostedRunCharge.aggregate({ where: { organizationId, status: "charged", settledAt: { gte: monthStart(now) } }, _sum: { cents: true } }),
    prisma.hostedRunCharge.aggregate({ where: { organizationId, status: "held" }, _sum: { holdCents: true } }),
  ]);
  return { spentCents: spent._sum.cents ?? 0, heldCents: held._sum.holdCents ?? 0 };
}

/** Seconds of this repository's last charged runs at this speed, newest first. */
export async function pastRunSeconds(organizationId: string, speed: HostedSpeed, owner: string, name: string): Promise<number[]> {
  const charges = await prisma.hostedRunCharge.findMany({ where: { organizationId, speed, status: "charged", reason: "tests_finished" }, orderBy: { settledAt: "desc" }, take: 50, select: { ciJobId: true, seconds: true } });
  if (!charges.length) return [];
  const jobs = await prisma.ciJob.findMany({ where: { id: { in: charges.map((c) => c.ciJobId) }, owner, name }, select: { id: true } });
  const ofRepo = new Set(jobs.map((j) => j.id));
  return charges.filter((c) => ofRepo.has(c.ciJobId)).map((c) => c.seconds).slice(0, HOSTED_RUNNERS.estimateRuns);
}

type WaitingJob = { id: string; owner: string; name: string; pipeline: unknown; status: string };
type ChargeRow = { status: string; holdCents: number | null } | undefined;
type Admitted = { ok: true; holdCents: number; sentence: string } | { ok: false; refusal: AdmitRefusal | "pipeline_invalid"; sentence: string; fix: string };

/** Holds one waiting run (the most it can cost) or records why not. Shared by the cron and by a person's "Start it". */
async function admitOne(orgId: string, speed: HostedSpeed, limitCents: number, job: WaitingJob, row: ChargeRow, billing: HostedBilling, now: Date): Promise<Admitted> {
  const parsed = parsePipeline(JSON.stringify(job.pipeline));
  if (!parsed.ok) return { ok: false, refusal: "pipeline_invalid", sentence: "This run's .v19/ci.json can't be read, so there is nothing to start.", fix: "Fix the file and push again." };
  const estimate = estimateRun(hostedSpeed(speed), parsed.pipeline, await pastRunSeconds(orgId, speed, job.owner, job.name));
  const mostCents = row?.status === "held" && row.holdCents ? row.holdCents : estimate.mostCents;
  const money = await hostedMoney(orgId, now);
  const heldOthers = money.heldCents - (row?.status === "held" ? row.holdCents ?? 0 : 0);
  let decision = admitRun({ enabled: true, monthlyLimitCents: limitCents, spentThisMonthCents: money.spentCents, heldCents: heldOthers, balanceCents: "checked_by_hold", mostCents });
  if (decision.ok) {
    const hold = await billing.hold(orgId, job.id, decision.holdCents).catch(() => ({ ok: false as const, error: "ai_credit_reservation_unavailable" as const }));
    if (!hold.ok) decision = holdRefusal(hold.error, decision.holdCents);
  }
  const data = decision.ok
    ? { status: "held", holdCents: decision.holdCents, reason: null, sentence: estimate.sentence }
    : { status: "refused", holdCents: null, reason: decision.refusal, sentence: `${decision.sentence} ${decision.fix}` };
  await prisma.hostedRunCharge.upsert({ where: { ciJobId: job.id }, create: { ciJobId: job.id, organizationId: orgId, speed, ...data }, update: { speed, ...data } });
  return decision.ok ? { ok: true, holdCents: decision.holdCents, sentence: estimate.sentence } : decision;
}

/**
 * The cron's pass over waiting runs. In "auto" every waiting run is held or refused. In "ask" (the default)
 * a run waits for a person to start it (startHostedRun); the cron only keeps those holds alive.
 */
async function admitWaiting(orgId: string, speed: HostedSpeed, mode: HostedMode, limitCents: number, deps: HostedDeps, now: Date, result: HostedReconcileResult) {
  const waiting = await prisma.ciJob.findMany({ where: { organizationId: orgId, status: { in: ["queued", "running"] }, cancelRequested: false }, orderBy: { createdAt: "asc" }, take: 50, select: { id: true, owner: true, name: true, pipeline: true, status: true } });
  if (!waiting.length) return;
  const existing = new Map((await prisma.hostedRunCharge.findMany({ where: { ciJobId: { in: waiting.map((j) => j.id) } } })).map((c) => [c.ciJobId, c] as const));
  // Holds live five minutes; renew those of runs still waiting or running. A lapsed hold is taken again.
  const heldIds = waiting.filter((j) => existing.get(j.id)?.status === "held").map((j) => j.id);
  const alive = await deps.billing.keepAlive(orgId, heldIds, now);
  for (const job of waiting) {
    const row = existing.get(job.id);
    if (row?.status === "held" && alive.has(job.id)) continue;
    if (job.status === "running" && row?.status !== "held") continue; // ran on the workspace's own runner, or already settled
    if (mode === "ask" && row?.status !== "held") continue; // nobody started it on V19's machine
    const admitted = await admitOne(orgId, speed, limitCents, job, row, deps.billing, now);
    if (admitted.ok) result.held += 1;
    else if (admitted.refusal !== "pipeline_invalid") result.refused += 1;
  }
}

export type StartHostedRunResult = Admitted | { ok: false; refusal: "hosted_runners_off" | "job_not_waiting"; sentence: string; fix: string };

/**
 * A person starts one waiting run on V19's machine: the run is held from the balance (the most it can
 * cost) or refused with the same sentence and fix as the cron. Audited with who started it.
 */
export async function startHostedRun(organizationId: string, ciJobId: string, userId: string, billing: HostedBilling, now = new Date()): Promise<StartHostedRunResult> {
  const setting = await prisma.hostedRunnerSetting.findUnique({ where: { organizationId } });
  if (!setting?.enabled) return { ok: false, refusal: "hosted_runners_off", sentence: "V19-hosted runners are off for this workspace.", fix: "Switch them on in Runners." };
  const job = await prisma.ciJob.findFirst({ where: { id: ciJobId, organizationId }, select: { id: true, owner: true, name: true, pipeline: true, status: true, cancelRequested: true } });
  if (!job || job.status !== "queued" || job.cancelRequested) return { ok: false, refusal: "job_not_waiting", sentence: "This run isn't waiting any more.", fix: "Refresh to see where it is." };
  const row = await prisma.hostedRunCharge.findUnique({ where: { ciJobId } });
  if (row?.status === "held") return { ok: true, holdCents: row.holdCents ?? 0, sentence: row.sentence ?? "Already started on V19's machine." };
  if (row && (row.status === "charged" || row.status === "free")) return { ok: false, refusal: "job_not_waiting", sentence: "This run is already settled.", fix: "Refresh to see where it is." };
  const speed: HostedSpeed = isHostedSpeed(setting.speed) ? setting.speed : "standard";
  const admitted = await admitOne(organizationId, speed, setting.monthlyLimitCents, job, row ?? undefined, billing, now);
  await audit(organizationId, "hosted_runner.run_started", `ci_job:${ciJobId}`, admitted.ok ? { speed, holdCents: admitted.holdCents } : { speed, refusal: admitted.refusal }, userId);
  return admitted;
}

async function settleFinished(orgId: string, hostServerIds: string[], limitCents: number, deps: HostedDeps, now: Date, result: HostedReconcileResult) {
  // Held runs whose job ended, wherever it ran, and runs our machine took before V19 admitted them.
  const held = await prisma.hostedRunCharge.findMany({ where: { organizationId: orgId, status: { in: ["held", "refused"] } }, take: 200 });
  const heldIds = held.map((c) => c.ciJobId);
  const finished = await prisma.ciJob.findMany({
    where: { organizationId: orgId, status: { in: [...CI_FINAL] }, OR: [{ id: { in: heldIds } }, ...(hostServerIds.length ? [{ serverId: { in: hostServerIds }, finishedAt: { gte: monthStart(now) } }] : [])] },
    select: { id: true, status: true, reason: true, durationMs: true, claimedAt: true, serverId: true },
    take: 200,
  });
  const byJob = new Map(held.map((c) => [c.ciJobId, c] as const));
  const known = new Set((await prisma.hostedRunCharge.findMany({ where: { ciJobId: { in: finished.map((j) => j.id) }, status: { in: ["charged", "free"] } }, select: { ciJobId: true } })).map((c) => c.ciJobId));
  for (const job of finished) {
    if (known.has(job.id)) continue;
    const row = byJob.get(job.id);
    const ranOnOurs = job.serverId !== null && hostServerIds.includes(job.serverId);
    if (!ranOnOurs) {
      // It ran on the workspace's own runner, or never ran: release the hold, nothing to charge.
      if (row) {
        await deps.billing.release(orgId, job.id, now);
        await prisma.hostedRunCharge.update({ where: { ciJobId: job.id }, data: { status: "free", holdCents: null, cents: 0, reason: "not_on_v19_machine", sentence: job.serverId ? "Not charged: it ran on your own runner." : "Not charged: it never ran.", settledAt: now } });
      }
      continue;
    }
    const speed: HostedSpeed = row && isHostedSpeed(row.speed) ? row.speed : "standard";
    const charge = chargeForRun(hostedSpeed(speed), { status: job.status as CiJobStatus, reason: job.reason, durationMs: job.durationMs, claimedAt: job.claimedAt });
    const money = await hostedMoney(orgId, now);
    const hold = row?.status === "held" ? row.holdCents : null;
    const limitLeft = limitCents - money.spentCents - money.heldCents;
    const cents = settledCents(charge, hold, limitLeft);
    // The balance first: if the charge can't be written, the run stays held and the next pass tries again.
    if (!(await deps.billing.settle({ organizationId: orgId, ciJobId: job.id, speed, cents, seconds: charge.seconds, reason: charge.reason, now }))) { result.errors += 1; continue; }
    const data = { status: cents > 0 ? "charged" : "free", holdCents: null, cents, seconds: charge.seconds, reason: charge.reason, sentence: cents === charge.cents ? charge.sentence : `${charge.sentence.replace(/^\S+/, `${cents}¢`)} (capped by the monthly limit)`, settledAt: now };
    await prisma.hostedRunCharge.upsert({ where: { ciJobId: job.id }, create: { ciJobId: job.id, organizationId: orgId, speed, ...data }, update: data });
    if (cents > 0) { result.charged += 1; await audit(orgId, "hosted_runner.run_charged", `ci_job:${job.id}`, { cents, seconds: charge.seconds, reason: charge.reason, speed }); }
  }
}

async function removeMachine(machine: { id: string; organizationId: string; instanceId: string | null; hostingServerId: string | null }, reason: string, deps: HostedDeps, now: Date) {
  if (machine.instanceId && deps.machines) await deps.machines.terminate(machine.instanceId);
  if (machine.hostingServerId) await prisma.hostingServer.updateMany({ where: { id: machine.hostingServerId, status: { not: "revoked" } }, data: { status: "revoked", revokedAt: now, ciEnabled: false } });
  await prisma.hostedRunnerMachine.update({ where: { id: machine.id }, data: { removedAt: now, removedReason: reason } });
  await audit(machine.organizationId, "hosted_runner.machine_removed", `hosted_machine:${machine.id}`, { reason, instanceId: machine.instanceId });
}

async function tendMachine(orgId: string, speed: HostedSpeed, enabled: boolean, createdBy: string, deps: HostedDeps, now: Date, result: HostedReconcileResult) {
  const machine = await prisma.hostedRunnerMachine.findFirst({ where: { organizationId: orgId, removedAt: null }, orderBy: { generation: "desc" } });
  const waitingHeld = enabled ? await prisma.hostedRunCharge.count({ where: { organizationId: orgId, status: "held" } }) : 0;
  const running = machine?.hostingServerId ? await prisma.ciJob.count({ where: { organizationId: orgId, status: "running", serverId: machine.hostingServerId } }) : 0;
  let exists = Boolean(machine);
  if (machine?.instanceId && deps.machines && !(await deps.machines.alive(machine.instanceId))) {
    await removeMachine(machine, "machine_gone", deps, now); // switched itself off (time limit) or AWS removed it
    exists = false;
  }
  if (machine && exists && (waitingHeld > 0 || running > 0)) await prisma.hostedRunnerMachine.update({ where: { id: machine.id }, data: { lastBusyAt: now } });
  const idleSeconds = machine ? Math.floor((now.getTime() - (waitingHeld > 0 || running > 0 ? now : machine.lastBusyAt).getTime()) / 1000) : 0;
  const step = machineStep({ machineExists: exists, machineAgeSeconds: machine ? Math.floor((now.getTime() - machine.startedAt.getTime()) / 1000) : 0, waitingRuns: waitingHeld, runningRuns: running, idleSeconds });
  if (step === "remove" && machine) {
    await removeMachine(machine, !enabled ? "switched_off" : idleSeconds >= HOSTED_RUNNERS.idleSeconds ? "idle" : "max_age", deps, now);
    result.removed += 1;
  } else if (step === "start" && enabled && deps.machines) {
    const last = await prisma.hostedRunnerMachine.findFirst({ where: { organizationId: orgId }, orderBy: { generation: "desc" }, select: { generation: true, hostingServerId: true } });
    const generation = (last?.generation ?? 0) + 1;
    const token = newEnrollmentToken();
    const host = {
      status: "pending", credentialHash: null, enrollmentTokenHash: hashToken(token), enrollmentExpiresAt: new Date(now.getTime() + ENROLLMENT_TTL_MS), revokedAt: null,
      ciEnabled: true, ciCpus: hostedSpeed(speed).cpus, ciMemoryMb: HOSTED_CI_MEMORY_MB[speed], ciScope: "all",
    };
    const server = last?.hostingServerId
      ? await prisma.hostingServer.update({ where: { id: last.hostingServerId }, data: host })
      : await prisma.hostingServer.create({ data: { organizationId: orgId, name: HOSTED_SERVER_NAME, createdByUserId: createdBy, ...host } });
    const row = await prisma.hostedRunnerMachine.create({ data: { organizationId: orgId, speed, generation, hostingServerId: server.id, startedAt: now, lastBusyAt: now } });
    try {
      const { instanceId } = await deps.machines.launch({
        speed: hostedSpeed(speed), userData: hostedBootScript(installCommand(token, appUrl())), clientToken: hostedLaunchToken(orgId, generation),
        tags: { Name: `v19-hosted-runner-${orgId}`.slice(0, 120), "v19:hosted-runner": row.id, "v19:workspace": orgId },
      });
      await prisma.hostedRunnerMachine.update({ where: { id: row.id }, data: { instanceId } });
      await audit(orgId, "hosted_runner.machine_started", `hosted_machine:${row.id}`, { speed, instanceId, generation, waiting: waitingHeld });
      result.started += 1;
    } catch (e) {
      await prisma.hostedRunnerMachine.update({ where: { id: row.id }, data: { removedAt: now, removedReason: "launch_failed", lastError: e instanceof Error ? e.message.slice(0, 300) : "launch_failed" } });
      await prisma.hostingServer.updateMany({ where: { id: server.id }, data: { status: "revoked", revokedAt: now, ciEnabled: false, enrollmentTokenHash: null } });
      throw e;
    }
  }
}

/** One pass over every workspace with hosted runners switched on, or with a machine still alive. */
export async function reconcileHostedRunners(deps: HostedDeps, now = new Date()): Promise<HostedReconcileResult> {
  const result: HostedReconcileResult = { workspaces: 0, held: 0, refused: 0, charged: 0, started: 0, removed: 0, errors: 0, notConfigured: deps.machines === null };
  const settings = await prisma.hostedRunnerSetting.findMany({ where: { enabled: true }, take: 500 });
  const alive = await prisma.hostedRunnerMachine.findMany({ where: { removedAt: null }, select: { organizationId: true } });
  const orgs = new Set([...settings.map((s) => s.organizationId), ...alive.map((m) => m.organizationId)]);
  const settingOf = new Map(settings.map((s) => [s.organizationId, s] as const));
  for (const orgId of orgs) {
    result.workspaces += 1;
    try {
      const setting = settingOf.get(orgId) ?? await prisma.hostedRunnerSetting.findUnique({ where: { organizationId: orgId } });
      const enabled = Boolean(setting?.enabled);
      const speed: HostedSpeed = setting && isHostedSpeed(setting.speed) ? setting.speed : "standard";
      const limit = setting?.monthlyLimitCents ?? HOSTED_RUNNERS.defaultMonthlyLimitCents;
      const hostIds = (await prisma.hostedRunnerMachine.findMany({ where: { organizationId: orgId, hostingServerId: { not: null }, OR: [{ removedAt: null }, { removedAt: { gte: monthStart(now) } }] }, select: { hostingServerId: true } }))
        .map((m) => m.hostingServerId).filter((x): x is string => Boolean(x));
      await settleFinished(orgId, [...new Set(hostIds)], limit, deps, now, result);
      const mode: HostedMode = setting && isHostedMode(setting.mode) ? setting.mode : "ask";
      if (enabled) await admitWaiting(orgId, speed, mode, limit, deps, now, result);
      await tendMachine(orgId, speed, enabled, setting?.updatedByUserId ?? "system", deps, now, result);
    } catch {
      result.errors += 1;
    }
  }
  return result;
}
