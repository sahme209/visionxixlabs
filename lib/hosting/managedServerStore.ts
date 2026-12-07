import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { record as auditRecord, type AuditAction } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { findAddOn } from "@/lib/billing/addOnCatalog";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { installCommand } from "./agentRelease";
import { ENROLLMENT_TTL_MS, hashToken, MAX_SERVERS_PER_WORKSPACE, newEnrollmentToken } from "./hostingKernel";
import type { ManagedMachines } from "./managedServerAws";
import {
  bootScript, isManagedServerSize, launchClientToken, machineAction, MANAGED_PHASE_LABEL, MANAGED_SERVER, managedServerDates, managedServerPhase,
  managedServerSize, paidUntil, renewalReminderDue, type MachineState, type ManagedServerPhase, type ManagedServerSize, type PeriodPurchase,
} from "./managedServers";

type ServerRow = Awaited<ReturnType<typeof prisma.managedServer.findMany>>[number];

export interface ManagedServerView {
  id: string; name: string; size: ManagedServerSize; sizeLabel: string; priceCents: number; region: string;
  phase: ManagedServerPhase; phaseLabel: string; paidUntil: string | null; stopsAt: string | null; deletedAfter: string | null;
  hostingServerId: string | null; publicIp: string | null; lastError: string | null; createdAt: string; canRenew: boolean;
}

async function purchasesByServer(serverIds: string[]): Promise<Map<string, PeriodPurchase[]>> {
  const map = new Map<string, PeriodPurchase[]>();
  if (!serverIds.length) return map;
  const periods = await prisma.managedServerPeriod.findMany({ where: { managedServerId: { in: serverIds } }, select: { managedServerId: true, purchaseId: true } });
  const purchases = periods.length ? await prisma.addOnPurchase.findMany({ where: { id: { in: periods.map((p) => p.purchaseId) } }, select: { id: true, status: true, appliedAt: true, refundedAmountCents: true, createdAt: true } }) : [];
  const byId = new Map(purchases.map((p) => [p.id, p] as const));
  for (const p of periods) {
    const row = byId.get(p.purchaseId);
    if (!row) continue;
    map.set(p.managedServerId, [...(map.get(p.managedServerId) ?? []), row]);
  }
  return map;
}

const factsOf = (s: ServerRow, purchases: PeriodPurchase[]) => ({ paidUntil: paidUntil(purchases), cancelledAt: s.cancelledAt, deletedAt: s.deletedAt, createdAt: s.createdAt });

function view(s: ServerRow, purchases: PeriodPurchase[], ip: string | null, now: Date): ManagedServerView {
  const facts = factsOf(s, purchases);
  const phase = managedServerPhase(facts, now);
  const dates = managedServerDates(facts);
  const size = managedServerSize(s.size as ManagedServerSize);
  return {
    id: s.id, name: s.name, size: size.size, sizeLabel: size.label, priceCents: size.priceCents, region: s.region,
    phase, phaseLabel: MANAGED_PHASE_LABEL[phase], paidUntil: dates.paidUntil?.toISOString() ?? null, stopsAt: dates.stopsAt?.toISOString() ?? null,
    deletedAfter: dates.deletedAfter?.toISOString() ?? null, hostingServerId: s.hostingServerId, publicIp: ip, lastError: s.lastError,
    createdAt: s.createdAt.toISOString(),
    // Renewing is possible until the machine is deleted; a pending checkout is not stacked on top of another.
    canRenew: phase !== "deleted" && phase !== "awaiting_payment",
  };
}

/** The workspace's V19-run servers, newest first, without long-deleted ones. */
export async function listManagedServers(organizationId: string, now = new Date()): Promise<ManagedServerView[]> {
  const rows = await prisma.managedServer.findMany({ where: { organizationId, OR: [{ deletedAt: null }, { deletedAt: { gt: new Date(now.getTime() - 30 * 86_400_000) } }] }, orderBy: { createdAt: "desc" }, take: 50 });
  const purchases = await purchasesByServer(rows.map((r) => r.id));
  const hostIds = rows.map((r) => r.hostingServerId).filter((x): x is string => Boolean(x));
  const hosts = hostIds.length ? await prisma.hostingServer.findMany({ where: { id: { in: hostIds } }, select: { id: true, facts: true } }) : [];
  const ipOf = new Map(hosts.map((h) => [h.id, (h.facts as { publicIp?: unknown } | null)?.publicIp] as const));
  return rows.map((r) => {
    const ip = r.hostingServerId ? ipOf.get(r.hostingServerId) : null;
    return view(r, purchases.get(r.id) ?? [], typeof ip === "string" ? ip : null, now);
  });
}

/** Servers the workspace brought itself (not revoked, not run by V19). Decides how prominently the offer shows. */
/** Names of hosted apps that have no server to run on yet (no deploy target), oldest first. */
export async function appsWithoutServer(organizationId: string): Promise<string[]> {
  const [apps, targets] = await Promise.all([
    prisma.hostingApp.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" }, take: 100 }),
    prisma.hostingTarget.findMany({ where: { organizationId, appId: { not: null } }, select: { appId: true }, distinct: ["appId"] }),
  ]);
  const placed = new Set(targets.map((t) => t.appId));
  return apps.filter((a) => !placed.has(a.id)).map((a) => a.name);
}

export async function countOwnHostingServers(organizationId: string): Promise<number> {
  const managed = await prisma.managedServer.findMany({ where: { organizationId, hostingServerId: { not: null } }, select: { hostingServerId: true } });
  const ids = managed.map((m) => m.hostingServerId).filter((x): x is string => Boolean(x));
  return prisma.hostingServer.count({ where: { organizationId, revokedAt: null, ...(ids.length ? { id: { notIn: ids } } : {}) } });
}

async function newPurchase(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], input: { organizationId: string; userId: string; correlationId: string; idempotencyKey: string; size: ManagedServerSize }) {
  const sizeDef = managedServerSize(input.size);
  const addOn = findAddOn(sizeDef.sku);
  if (!addOn || addOn.category !== "services" || addOn.priceCents !== sizeDef.priceCents) throw new Error("managed_server_sku_missing");
  return tx.addOnPurchase.create({ data: {
    organizationId: input.organizationId, sku: addOn.sku, pricePaidCents: addOn.priceCents, deliveredAICreditsCents: 0, deliveredSeats: 0, deliveredConnectors: 0,
    validFor: addOn.validFor, periodMonth: new Date().toISOString().slice(0, 7), status: "pending", purchasedBy: input.userId,
    correlationId: input.correlationId, idempotencyKey: input.idempotencyKey,
  } });
}

export type IntentError = "idempotency_key_conflict" | "server_name_taken" | "server_limit_reached" | "server_not_found" | "server_not_renewable" | "size_invalid";
export class ManagedServerIntentError extends Error { constructor(readonly code: IntentError) { super(code); } }

/** Records a new server and its first period's purchase together. Idempotent on the caller's key. */
export async function createManagedServerIntent(input: { organizationId: string; userId: string; correlationId: string; idempotencyKey: string; name: string; size: ManagedServerSize; region: string }) {
  if (!isManagedServerSize(input.size)) throw new ManagedServerIntentError("size_invalid");
  return prisma.$transaction(async (tx) => {
    const existing = await tx.addOnPurchase.findUnique({ where: { organizationId_idempotencyKey: { organizationId: input.organizationId, idempotencyKey: input.idempotencyKey } } });
    if (existing) {
      const period = await tx.managedServerPeriod.findUnique({ where: { purchaseId: existing.id }, include: { server: true } });
      if (!period || period.server.organizationId !== input.organizationId) throw new ManagedServerIntentError("idempotency_key_conflict");
      return { purchase: existing, server: period.server, created: false };
    }
    const live = await tx.managedServer.count({ where: { organizationId: input.organizationId, deletedAt: null } });
    const ownServers = await tx.hostingServer.count({ where: { organizationId: input.organizationId, status: { not: "revoked" } } });
    if (live >= MANAGED_SERVER.maxPerWorkspace || ownServers >= MAX_SERVERS_PER_WORKSPACE) throw new ManagedServerIntentError("server_limit_reached");
    const taken = await tx.managedServer.findFirst({ where: { organizationId: input.organizationId, name: input.name }, select: { id: true } })
      ?? await tx.hostingServer.findFirst({ where: { organizationId: input.organizationId, name: input.name }, select: { id: true } });
    if (taken) throw new ManagedServerIntentError("server_name_taken");
    const purchase = await newPurchase(tx, input);
    const server = await tx.managedServer.create({ data: { organizationId: input.organizationId, name: input.name, size: input.size, region: input.region, createdBy: input.userId } });
    await tx.managedServerPeriod.create({ data: { managedServerId: server.id, purchaseId: purchase.id } });
    return { purchase, server, created: true };
  }, { isolationLevel: "Serializable" });
}

/** Records one more paid period for an existing server. Idempotent on the caller's key. */
export async function createManagedServerRenewal(input: { organizationId: string; userId: string; correlationId: string; idempotencyKey: string; serverId: string }, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const server = await tx.managedServer.findFirst({ where: { id: input.serverId, organizationId: input.organizationId } });
    if (!server) throw new ManagedServerIntentError("server_not_found");
    const existing = await tx.addOnPurchase.findUnique({ where: { organizationId_idempotencyKey: { organizationId: input.organizationId, idempotencyKey: input.idempotencyKey } } });
    if (existing) {
      const period = await tx.managedServerPeriod.findUnique({ where: { purchaseId: existing.id } });
      if (!period || period.managedServerId !== server.id) throw new ManagedServerIntentError("idempotency_key_conflict");
      return { purchase: existing, server, created: false };
    }
    const periods = await tx.managedServerPeriod.findMany({ where: { managedServerId: server.id }, select: { purchaseId: true } });
    const purchases = await tx.addOnPurchase.findMany({ where: { id: { in: periods.map((p) => p.purchaseId) } }, select: { id: true, status: true, appliedAt: true, refundedAmountCents: true, createdAt: true } });
    const phase = managedServerPhase(factsOf(server, purchases), now);
    if (phase === "deleted" || phase === "awaiting_payment") throw new ManagedServerIntentError("server_not_renewable");
    const purchase = await newPurchase(tx, { ...input, size: server.size as ManagedServerSize });
    await tx.managedServerPeriod.create({ data: { managedServerId: server.id, purchaseId: purchase.id } });
    // Paying again undoes an earlier cancel: the customer clearly wants the server.
    if (server.cancelledAt) await tx.managedServer.update({ where: { id: server.id }, data: { cancelledAt: null } });
    return { purchase, server, created: true };
  }, { isolationLevel: "Serializable" });
}

export async function bindManagedServerCheckout(purchaseId: string, organizationId: string, sessionId: string): Promise<boolean> {
  const bound = await prisma.addOnPurchase.updateMany({
    where: { id: purchaseId, organizationId, status: "pending", stripePaymentIntentId: null, OR: [{ stripeCheckoutSessionId: null }, { stripeCheckoutSessionId: sessionId }] },
    data: { stripeCheckoutSessionId: sessionId },
  });
  return bound.count === 1;
}

export async function markManagedServerCheckoutNotStarted(purchaseId: string): Promise<void> {
  await prisma.addOnPurchase.updateMany({ where: { id: purchaseId, status: "pending", stripeCheckoutSessionId: null }, data: { status: "failed" } }).catch(() => undefined);
}

/** Cancel: nothing more is charged; the server runs until its paid time ends, then stops and is deleted after the hold. */
export async function cancelManagedServer(organizationId: string, serverId: string, userId: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: "server_not_found" | "already_cancelled" }> {
  const updated = await prisma.managedServer.updateMany({ where: { id: serverId, organizationId, cancelledAt: null, deletedAt: null }, data: { cancelledAt: now } });
  if (updated.count !== 1) {
    const exists = await prisma.managedServer.findFirst({ where: { id: serverId, organizationId }, select: { id: true } });
    return { ok: false, error: exists ? "already_cancelled" : "server_not_found" };
  }
  await audit(organizationId, "managed_server.cancelled", serverId, { by: "owner" }, userId);
  return { ok: true };
}

async function audit(organizationId: string, action: AuditAction, serverId: string, detail: Record<string, unknown>, actorUserId?: string) {
  try {
    await auditRecord({ organizationId: organizationId as OrganizationId, ...(actorUserId ? { actorUserId: actorUserId as UserId } : {}), action, outcome: "success", entityRef: `managed_server:${serverId}`, correlationId: randomUUID() as CorrelationId, detail });
  } catch { /* best-effort */ }
}

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://visionxixlabs.com";
const shortDate = (d: Date) => d.toISOString().slice(0, 10);

async function remind(s: ServerRow, until: Date): Promise<boolean> {
  const members = await prisma.orgMembership.findMany({ where: { organizationId: s.organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin", "finance_viewer"] } }, select: { userId: true } });
  const users = members.length ? await prisma.user.findMany({ where: { id: { in: members.map((m) => m.userId) } }, select: { email: true } }) : [];
  const dates = managedServerDates({ paidUntil: until, cancelledAt: null, deletedAt: null, createdAt: s.createdAt });
  const size = managedServerSize(s.size as ManagedServerSize);
  const text = [
    `Your V19 server "${s.name}" is paid until ${shortDate(until)}.`,
    `Nothing renews on its own. To keep it, renew in V19 → Hosting → Servers ($${size.priceCents / 100} for 30 more days): ${appUrl()}/control/hosting#v19-servers`,
    `If you don't, it keeps running until ${shortDate(dates.stopsAt!)}, then stops. Its disk is kept until ${shortDate(dates.deletedAfter!)} and then deleted.`,
  ].join("\n\n");
  let delivered = 0;
  for (const u of users) {
    try { if (await sendSupportEmail({ to: u.email, subject: `Your V19 server ${s.name} is paid until ${shortDate(until)}`, text })) delivered += 1; } catch { /* next address */ }
  }
  return delivered > 0;
}

export interface ReconcileResult { checked: number; launched: number; started: number; stopped: number; deleted: number; reminded: number; errors: number; notConfigured: boolean }

/**
 * Brings every V19-run server's AWS machine in line with what the customer paid for. Idempotent:
 * safe to run as often as the cron likes. With no AWS configuration nothing is launched, but
 * expired, unpaid checkouts are still cleared and reminders still go out.
 */
export async function reconcileManagedServers(machines: ManagedMachines | null, now = new Date()): Promise<ReconcileResult> {
  const result: ReconcileResult = { checked: 0, launched: 0, started: 0, stopped: 0, deleted: 0, reminded: 0, errors: 0, notConfigured: machines === null };
  const rows = await prisma.managedServer.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "asc" }, take: 500 });
  const purchases = await purchasesByServer(rows.map((r) => r.id));
  for (const s of rows) {
    result.checked += 1;
    const facts = factsOf(s, purchases.get(s.id) ?? []);
    const phase = managedServerPhase(facts, now);
    try {
      let state = s.machineState as MachineState;
      if (machines && s.instanceId) state = await machines.state(s.instanceId);
      const action = machineAction(phase, state);
      if (action !== "none" && !machines) {
        if (phase === "deleted" && !s.instanceId) { /* nothing ever ran; just close it below */ }
        else { await prisma.managedServer.update({ where: { id: s.id }, data: { lastReconciledAt: now, lastError: "not_configured" } }); continue; }
      }
      if (action === "launch" && machines) {
        const generation = s.generation + 1;
        const token = newEnrollmentToken();
        const host = s.hostingServerId
          ? await prisma.hostingServer.update({ where: { id: s.hostingServerId }, data: { status: "pending", credentialHash: null, enrollmentTokenHash: hashToken(token), enrollmentExpiresAt: new Date(now.getTime() + ENROLLMENT_TTL_MS), revokedAt: null } })
          : await prisma.hostingServer.create({ data: { organizationId: s.organizationId, name: s.name, createdByUserId: s.createdBy, enrollmentTokenHash: hashToken(token), enrollmentExpiresAt: new Date(now.getTime() + ENROLLMENT_TTL_MS) } });
        const { instanceId } = await machines.launch({
          size: managedServerSize(s.size as ManagedServerSize), userData: bootScript(installCommand(token, appUrl())), clientToken: launchClientToken(s.id, generation),
          tags: { Name: `v19-${s.name}`, "v19:managed-server": s.id, "v19:workspace": s.organizationId },
        });
        await prisma.managedServer.update({ where: { id: s.id }, data: { hostingServerId: host.id, instanceId, machineState: "pending", generation, lastReconciledAt: now, lastError: null } });
        await audit(s.organizationId, "managed_server.launched", s.id, { size: s.size, region: s.region, instanceId, generation });
        result.launched += 1;
      } else if (action === "start" && machines && s.instanceId) {
        await machines.start(s.instanceId);
        await prisma.managedServer.update({ where: { id: s.id }, data: { machineState: "pending", lastReconciledAt: now, lastError: null } });
        result.started += 1;
      } else if (action === "stop" && machines && s.instanceId) {
        await machines.stop(s.instanceId);
        await prisma.managedServer.update({ where: { id: s.id }, data: { machineState: "stopping", lastReconciledAt: now, lastError: null } });
        await audit(s.organizationId, "managed_server.stopped", s.id, { reason: facts.cancelledAt ? "cancelled" : "paid_time_ended", paidUntil: facts.paidUntil?.toISOString() ?? null });
        result.stopped += 1;
      } else if (action === "terminate" && machines && s.instanceId) {
        await machines.terminate(s.instanceId);
        await prisma.managedServer.update({ where: { id: s.id }, data: { machineState: "terminated", deletedAt: now, lastReconciledAt: now, lastError: null } });
        if (s.hostingServerId) await prisma.hostingServer.updateMany({ where: { id: s.hostingServerId, status: { not: "revoked" } }, data: { status: "revoked", revokedAt: now } });
        await audit(s.organizationId, "managed_server.deleted", s.id, { reason: "hold_ended", paidUntil: facts.paidUntil?.toISOString() ?? null });
        result.deleted += 1;
      } else {
        // Nothing to change on AWS. Close a server that never ran (abandoned checkout) or whose machine is gone.
        const done = phase === "deleted" && (state === "none" || state === "terminated");
        await prisma.managedServer.update({ where: { id: s.id }, data: { machineState: state, lastReconciledAt: now, ...(done ? { deletedAt: now } : {}), ...(machines ? { lastError: null } : {}) } });
        if (done && facts.paidUntil) {
          if (s.hostingServerId) await prisma.hostingServer.updateMany({ where: { id: s.hostingServerId, status: { not: "revoked" } }, data: { status: "revoked", revokedAt: now } });
          await audit(s.organizationId, "managed_server.deleted", s.id, { reason: "hold_ended" });
          result.deleted += 1;
        }
      }
      if (facts.paidUntil && renewalReminderDue(facts, s.lastReminderFor, now) && await remind(s, facts.paidUntil)) {
        await prisma.managedServer.update({ where: { id: s.id }, data: { lastReminderFor: facts.paidUntil } });
        result.reminded += 1;
      }
    } catch (e) {
      result.errors += 1;
      const message = e instanceof Error ? e.name.slice(0, 60) : "error";
      await prisma.managedServer.update({ where: { id: s.id }, data: { lastReconciledAt: now, lastError: message } }).catch(() => undefined);
    }
  }
  return result;
}

