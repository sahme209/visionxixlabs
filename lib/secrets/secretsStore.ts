import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { Resend } from "resend";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { recordOutcome, submitChange } from "@/lib/changes/changeIntake";
import { MAX_RELEASE_SECRETS, normalizeSecretName, pickSecrets, secretContext, validateSecretInput } from "@/lib/releaseops/releaseSecrets";
import { fingerprintSecretValue } from "@/lib/security/credentialVault";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import {
  SECRET_ROLLBACK_DAYS, SECRET_SUBMITTER, SECRET_USE_LOOKBACK_DAYS, checkLeakNote, checkReason, checkRotateEveryDays, consumersOf, describeSecretChange,
  governingEnvironment, leakStatus, reminderDue, rotationComplete, rotationState, secretChangeContent, secretFingerprintContext, secretPendingContext,
  secretTarget, secretsEnabled, unusedDays, valuesReusedAcrossTiers,
  type ConsumerKind, type ConsumerState, type SecretAction,
} from "./secretsKernel";
import type { SecretConsumerView, SecretRequestView, SecretView, SecretsOverview } from "./secretsViews";
import { resendSendOptions } from "@/lib/email/resendSend";

export type { SecretConsumerView, SecretRequestView, SecretVersionView, SecretView, SecretsOverview } from "./secretsViews";

/**
 * V19 Secrets (IO boundary). Reading secrets and their history, asking for a change, applying it once change
 * intake allows it, and handing values to the workloads that need them while recording which version each got.
 * Values leave this file only toward a workload (deployment, hosting app, batch task, test job), never toward a person.
 */

export interface SecretsCaller { organizationId: string; userId: string; canManage: boolean }
export type SecretsResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string; detail?: string };
const fail = (status: number, error: string, detail?: string): { ok: false; status: number; error: string; detail?: string } => ({ ok: false, status, error, ...(detail ? { detail } : {}) });
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const MIN_VALUE_CHARS = 4;

async function audit(organizationId: string, kind: string, name: string, summary: string, actorUserId: string | null, detailJson: Record<string, unknown>, outcome: "ok" | "rejected" | "error" = "ok") {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "secret", subjectId: name, outcome, summary, ...(actorUserId ? { actorUserId } : {}), detailJson }); } catch { /* best-effort */ }
}

interface EnvRow { id: string; slug: string; name: string; tier: string }
async function environmentsOf(organizationId: string): Promise<EnvRow[]> {
  return prisma.environment.findMany({ where: { organizationId }, select: { id: true, slug: true, name: true, tier: true }, orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }], take: 200 });
}
const scopeLabel = (environmentId: string, envs: readonly EnvRow[]) => environmentId ? `${envs.find((e) => e.id === environmentId)?.name ?? "removed environment"} only` : "every environment";

// ---------- reading ----------

function requestView(r: { id: string; name: string; environmentId: string; action: string; fingerprint: string; rollbackToVersion: number | null; reason: string; status: string; changeId: string | null; approvalRequestId: string | null; governedEnvironmentId: string | null; blockedReason: string | null; blockedDetail: string | null; appliedVersion: number | null; requestedBy: string; createdAt: Date; completedAt: Date | null }, envs: readonly EnvRow[]): SecretRequestView {
  return {
    id: r.id, name: r.name, environmentId: r.environmentId, scope: scopeLabel(r.environmentId, envs), action: r.action as SecretAction, fingerprint: r.fingerprint, rollbackToVersion: r.rollbackToVersion,
    reason: r.reason, status: r.status, changeId: r.changeId, approvalRequestId: r.approvalRequestId, governedBy: r.governedEnvironmentId ? envs.find((e) => e.id === r.governedEnvironmentId)?.name ?? null : null,
    blockedReason: r.blockedReason, blockedDetail: r.blockedDetail, appliedVersion: r.appliedVersion, requestedBy: r.requestedBy, createdAt: r.createdAt.toISOString(), completedAt: r.completedAt?.toISOString() ?? null,
  };
}

const consumerView = (c: ConsumerState): SecretConsumerView => ({ kind: c.consumerKind, key: c.consumerKey, label: c.label, lastRunId: c.lastRunId, version: c.version, lastUsedAt: c.lastUsedAt.toISOString(), current: c.current });

export async function readSecrets(ctx: SecretsCaller, now = new Date()): Promise<SecretsResult<SecretsOverview>> {
  const organizationId = ctx.organizationId;
  try {
    const [rows, envs, versions, requests, uses] = await Promise.all([
      prisma.releaseSecret.findMany({ where: { organizationId }, orderBy: [{ name: "asc" }, { environmentId: "asc" }], take: MAX_RELEASE_SECRETS, select: { id: true, name: true, environmentId: true, version: true, fingerprint: true, description: true, createdAt: true, updatedAt: true, lastReadAt: true, rotatedAt: true, rotateEveryDays: true , leakedVersion: true, leakedAt: true, leakedNote: true } }),
      environmentsOf(organizationId),
      prisma.secretVersion.findMany({ where: { organizationId }, orderBy: { version: "desc" }, take: 2000, select: { name: true, environmentId: true, version: true, fingerprint: true, source: true, changeId: true, createdAt: true, retiredAt: true, ciphertext: true } }),
      prisma.secretChangeRequest.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 100 }),
      prisma.secretUse.findMany({ where: { organizationId, createdAt: { gte: new Date(now.getTime() - SECRET_USE_LOOKBACK_DAYS * 86_400_000) } }, orderBy: { createdAt: "desc" }, take: 5000, select: { name: true, environmentId: true, version: true, consumerKind: true, consumerKey: true, consumerLabel: true, consumerId: true, createdAt: true } }),
    ]);
    const tierOf = (id: string) => envs.find((e) => e.id === id)?.tier ?? null;
    const reused = new Set(valuesReusedAcrossTiers(rows, tierOf));
    const secrets: SecretView[] = rows.map((r) => {
      const mine = versions.filter((v) => v.name === r.name && v.environmentId === r.environmentId);
      // A workload reads either the environment's own secret or the shared one; its use is recorded on the row it got.
      const consumers = consumersOf(uses.filter((u) => u.name === r.name && u.environmentId === r.environmentId), r.version, now);
      const pending = requests.find((q) => q.name === r.name && q.environmentId === r.environmentId && q.status === "awaiting_approval");
      const rotation = rotationState(r, now);
      const leak = leakStatus(r, consumers);
      return {
        id: r.id, name: r.name, reference: `secret://v19/${r.name}`, environmentId: r.environmentId, scope: scopeLabel(r.environmentId, envs), tier: r.environmentId ? tierOf(r.environmentId) : null,
        description: r.description, version: r.version, fingerprint: r.fingerprint, updatedAt: (r.rotatedAt ?? r.updatedAt).toISOString(), lastReadAt: r.lastReadAt?.toISOString() ?? null,
        rotateEveryDays: r.rotateEveryDays, rotation: { status: rotation.status, dueAt: rotation.dueAt?.toISOString() ?? null, daysLeft: rotation.daysLeft },
        versions: mine.slice(0, 20).map((v) => ({ version: v.version, fingerprint: v.fingerprint, source: v.source, changeId: v.changeId, createdAt: v.createdAt.toISOString(), retiredAt: v.retiredAt?.toISOString() ?? null, restorable: v.version !== r.version && !!v.ciphertext && !(r.leakedVersion != null && v.version <= r.leakedVersion), current: v.version === r.version, ...(r.leakedVersion != null && v.version <= r.leakedVersion ? { leaked: true } : {}) })),
        consumers: consumers.slice(0, 20).map(consumerView), rotationComplete: rotationComplete(consumers),
        pending: pending ? requestView(pending, envs) : null, reusedInNonProduction: reused.has(r.name) && tierOf(r.environmentId) === "prod",
        leak: leak && r.leakedVersion != null ? { version: r.leakedVersion, at: (r.leakedAt ?? r.updatedAt).toISOString(), note: r.leakedNote, status: leak.status, exposedWorkloads: leak.exposedWorkloads } : null,
        unusedDays: unusedDays({ createdAt: r.createdAt, lastReadAt: r.lastReadAt, recentConsumers: consumers.length }, now),
      };
    });
    // A request to create a secret that doesn't exist yet still shows as pending.
    const awaiting = requests.filter((q) => q.status === "awaiting_approval");
    return { ok: true, value: {
      enabled: secretsEnabled(), canManage: ctx.canManage, environments: envs, secrets, requests: requests.slice(0, 30).map((q) => requestView(q, envs)),
      counts: {
        secrets: rows.length, overdue: secrets.filter((s) => s.rotation.status === "overdue").length, dueSoon: secrets.filter((s) => s.rotation.status === "due_soon").length,
        staleConsumers: secrets.reduce((n, s) => n + s.consumers.filter((c) => !c.current).length, 0), awaitingApproval: awaiting.length, reused: secrets.filter((s) => s.reusedInNonProduction).length,
      },
      limits: { maxSecrets: MAX_RELEASE_SECRETS, rollbackDays: SECRET_ROLLBACK_DAYS, lookbackDays: SECRET_USE_LOOKBACK_DAYS },
    } };
  } catch {
    return fail(503, "secrets_unavailable");
  }
}

// ---------- asking for a change ----------

export interface SecretChangeInput { action: unknown; name: unknown; environmentId?: unknown; value?: unknown; rollbackToVersion?: unknown; reason: unknown }

/**
 * Ask to set, restore or delete a secret. Nothing changes until change intake allows it: at once where the
 * environment's rules need no approval, otherwise when the approval comes in (the 5-minute run applies it).
 */
export async function requestSecretChange(ctx: SecretsCaller, input: SecretChangeInput, now = new Date()): Promise<SecretsResult<SecretRequestView>> {
  if (!ctx.canManage) return fail(403, "workspace_admin_required");
  if (!secretsEnabled()) return fail(409, "secrets_switched_off");
  const action = input.action;
  if (action !== "set" && action !== "rollback" && action !== "delete") return fail(422, "action_invalid");
  const name = typeof input.name === "string" ? normalizeSecretName(input.name) : "";
  const environmentId = typeof input.environmentId === "string" ? input.environmentId.trim() : "";
  const reason = checkReason(input.reason);
  if (!reason.ok) return fail(422, reason.error, "Say why in at least 10 characters; approvers and the audit log see it.");
  let value = "";
  if (action === "set") {
    value = typeof input.value === "string" ? input.value : "";
    const invalid = validateSecretInput(name, value);
    if (invalid) return fail(422, invalid);
    if (value.length < MIN_VALUE_CHARS) return fail(422, "value_too_short");
  } else if (!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(name)) return fail(422, "invalid_name");
  const rollbackToVersion = action === "rollback" ? Number(input.rollbackToVersion) : null;
  if (action === "rollback" && (!Number.isInteger(rollbackToVersion) || (rollbackToVersion ?? 0) < 1)) return fail(422, "version_invalid");
  try {
    const envs = await environmentsOf(ctx.organizationId);
    if (environmentId && !envs.some((e) => e.id === environmentId)) return fail(404, "environment_not_found");
    const existing = await prisma.releaseSecret.findFirst({ where: { organizationId: ctx.organizationId, name, environmentId }, select: { id: true, version: true, fingerprint: true, leakedVersion: true } });
    if (action !== "set" && !existing) return fail(404, "secret_not_found");
    if (!existing && await prisma.releaseSecret.count({ where: { organizationId: ctx.organizationId } }) >= MAX_RELEASE_SECRETS) return fail(409, "limit");
    let fingerprint = "";
    if (action === "set") {
      fingerprint = fingerprintSecretValue(value, secretFingerprintContext(ctx.organizationId));
      if (existing?.fingerprint === fingerprint) return fail(409, "value_unchanged", "That is already the current value.");
    } else if (action === "rollback") {
      const target = await prisma.secretVersion.findFirst({ where: { organizationId: ctx.organizationId, name, environmentId, version: rollbackToVersion! }, select: { fingerprint: true, ciphertext: true } });
      if (!target) return fail(404, "version_not_found");
      if (existing!.leakedVersion != null && rollbackToVersion! <= existing!.leakedVersion) return fail(409, "version_leaked", "That version was marked as leaked, so it can't be restored. Set a new value instead.");
      if (!target.ciphertext) return fail(409, "version_purged", `Earlier values are kept for ${SECRET_ROLLBACK_DAYS} days after they're replaced.`);
      if (rollbackToVersion === existing!.version) return fail(409, "value_unchanged", "That is already the current version.");
      fingerprint = target.fingerprint;
    }
    // One open request per secret: a new one replaces one still waiting (its approval no longer matches).
    const open = await prisma.secretChangeRequest.findMany({ where: { organizationId: ctx.organizationId, name, environmentId, status: "awaiting_approval" }, select: { id: true, changeId: true } });
    for (const o of open) await closeRequest(o.id, o.changeId, "canceled", now, `Replaced by a newer request`);
    const id = `scr_${randomUUID().replace(/-/g, "")}`;
    const governed = governingEnvironment(envs, environmentId);
    await prisma.secretChangeRequest.create({ data: {
      id, organizationId: ctx.organizationId, name, environmentId, action, reason: reason.value, status: "awaiting_approval", fingerprint, rollbackToVersion,
      pendingCiphertext: action === "set" ? await encryptSecretValue(ctx.organizationId, value, secretPendingContext(ctx.organizationId, id)) : null,
      governedEnvironmentId: governed?.id ?? null, requestedBy: ctx.userId,
    } });
    await audit(ctx.organizationId, "secret.change_requested", name, describeSecretChange({ action, name, scope: scopeLabel(environmentId, envs), fingerprint, rollbackToVersion, reason: reason.value }), ctx.userId, { requestId: id, environmentId, action, fingerprint, rollbackToVersion });
    await advanceSecretChange(id, now);
    const after = await prisma.secretChangeRequest.findFirst({ where: { id } });
    return { ok: true, value: requestView(after!, envs) };
  } catch {
    return fail(503, "secrets_unavailable");
  }
}

async function closeRequest(id: string, changeId: string | null, status: "canceled" | "blocked", now: Date, detail: string, blockedReason?: string) {
  await prisma.secretChangeRequest.updateMany({ where: { id, status: "awaiting_approval" }, data: { status, completedAt: now, pendingCiphertext: null, ...(status === "blocked" ? { blockedReason: blockedReason ?? "blocked", blockedDetail: detail } : { blockedDetail: detail }) } });
  // A submitted change that never ran can't be applied later.
  if (changeId) await prisma.governedChange.updateMany({ where: { id: changeId, status: { in: ["allowed", "awaiting_approval"] } }, data: { status: "failed", outcomeAt: now } }).catch(() => undefined);
}

interface RequestRow { id: string; organizationId: string; name: string; environmentId: string; action: string; pendingCiphertext: string | null; fingerprint: string; rollbackToVersion: number | null; reason: string; status: string; changeId: string | null; approvalRequestId: string | null; governedEnvironmentId: string | null; requestedBy: string; updatedAt: Date }

/**
 * Move one request forward as far as it can go now: submit it to change intake, apply it once intake allows it,
 * and record where it waits. Safe to call repeatedly; a lease on updatedAt keeps two callers apart.
 */
export async function advanceSecretChange(requestId: string, now = new Date()): Promise<void> {
  const req = await prisma.secretChangeRequest.findFirst({ where: { id: requestId } }) as RequestRow | null;
  if (!req || req.status !== "awaiting_approval") return;
  const lease = await prisma.secretChangeRequest.updateMany({ where: { id: req.id, updatedAt: req.updatedAt }, data: { blockedDetail: null } });
  if (lease.count !== 1) return;
  const envs = await environmentsOf(req.organizationId);
  const governed = req.governedEnvironmentId ? envs.find((e) => e.id === req.governedEnvironmentId) ?? null : null;
  const scope = scopeLabel(req.environmentId, envs);

  // A workspace without environments has no rules to apply: the change is applied and audited as such.
  if (!req.governedEnvironmentId) { await applyRequest(req, null, now); return; }
  if (!governed) { await closeRequest(req.id, req.changeId, "blocked", now, "The environment that governs this secret was removed.", "environment_not_found"); return; }

  let changeId = req.changeId;
  if (!changeId) {
    const content = secretChangeContent({ name: req.name, environmentSlug: req.environmentId ? governed.slug : "*", action: req.action as SecretAction, fingerprint: req.fingerprint });
    const submitted = await submitChange({
      organizationId: req.organizationId, apiKeyId: SECRET_SUBMITTER, actorUserId: req.requestedBy, environmentSlug: governed.slug, kind: "secret", target: secretTarget(req.name),
      summary: describeSecretChange({ action: req.action as SecretAction, name: req.name, scope, fingerprint: req.fingerprint, rollbackToVersion: req.rollbackToVersion, reason: req.reason }),
      contentHash: sha256(content), content, blastRadiusPercent: 100, destructive: req.action === "delete",
      rollbackPlan: req.action === "delete" ? null : `V19 Secrets keeps the previous value for ${SECRET_ROLLBACK_DAYS} days; restoring it is one governed change, and workloads pick it up on their next deploy or run.`,
      // A production secret always needs at least one other person, whatever the score says.
      ...(governed.tier === "prod" ? { declaredRisk: "high" as const } : {}),
      executorIdentity: null, changeTicket: null, agentId: null, emergency: false, emergencyReason: null, now,
    });
    if (!submitted.ok) {
      if (submitted.status === 503) return;
      await closeRequest(req.id, null, "blocked", now, submitted.detail ?? submitted.error, submitted.error);
      await audit(req.organizationId, "secret.change_blocked", req.name, `Secret ${req.name} (${scope}): refused (${submitted.error})`, req.requestedBy, { requestId: req.id }, "rejected");
      return;
    }
    const d = submitted.change;
    if (d.decision === "blocked") {
      await prisma.secretChangeRequest.update({ where: { id: req.id }, data: { changeId: d.id } });
      await closeRequest(req.id, null, "blocked", now, d.detail ?? d.reason ?? "blocked", d.reason ?? "blocked");
      await audit(req.organizationId, "secret.change_blocked", req.name, `Secret ${req.name} (${scope}): refused at a gate (${d.reason ?? "blocked"}${d.detail ? `: ${d.detail}` : ""})`, req.requestedBy, { requestId: req.id, changeId: d.id }, "rejected");
      return;
    }
    changeId = d.id;
    await prisma.secretChangeRequest.update({ where: { id: req.id }, data: { changeId: d.id, ...(d.approvalRequestId ? { approvalRequestId: d.approvalRequestId } : {}) } });
    if (d.decision === "awaiting_approval") return;
  }

  // recordOutcome re-checks every gate (a freeze that started since wins) and claims the approval.
  const applied = await recordOutcome({ organizationId: req.organizationId, changeId, outcome: "applied", now });
  if (!applied.ok) {
    if (applied.status === 503) return;
    if (applied.error === "deploy_approval_required") {
      const reqId = (applied.extra?.approvalRequestId as string | null | undefined) ?? req.approvalRequestId;
      const approval = reqId ? await prisma.deployApprovalRequest.findFirst({ where: { id: reqId }, select: { status: true, expiresAt: true } }) : null;
      if (approval && (approval.status === "rejected" || approval.status === "expired" || approval.expiresAt <= now)) {
        const why = approval.status === "rejected" ? "approval_rejected" : "approval_expired";
        await closeRequest(req.id, changeId, "blocked", now, approval.status === "rejected" ? "An approver rejected it." : "Nobody approved it in time.", why);
        await audit(req.organizationId, "secret.change_blocked", req.name, `Secret ${req.name} (${scope}): the approval was ${approval.status === "rejected" ? "rejected" : "not given in time"}; the new value was discarded`, req.requestedBy, { requestId: req.id, changeId }, "rejected");
      }
      return;
    }
    await prisma.secretChangeRequest.update({ where: { id: req.id }, data: { blockedDetail: `Waiting: ${applied.error.replace(/_/g, " ")}` } });
    return;
  }
  await applyRequest(req, changeId, now);
}

/** Write the change to the store: a new version (set or restore) or removal. The pending value is discarded. */
async function applyRequest(req: RequestRow, changeId: string | null, now: Date): Promise<void> {
  const org = req.organizationId;
  const envs = await environmentsOf(org);
  const scope = scopeLabel(req.environmentId, envs);
  const existing = await prisma.releaseSecret.findFirst({ where: { organizationId: org, name: req.name, environmentId: req.environmentId } });
  const context = secretContext(org, req.name, req.environmentId);
  // A secret saved before versions existed gets its first version recorded now, so it can be restored.
  if (existing && !(await prisma.secretVersion.findFirst({ where: { organizationId: org, name: req.name, environmentId: req.environmentId, version: existing.version }, select: { id: true } }))) {
    let fp = existing.fingerprint;
    if (!fp) { try { fp = fingerprintSecretValue(await decryptSecretValue(org, existing.ciphertext, context), secretFingerprintContext(org)); } catch { fp = "fp_unreadable"; } }
    await prisma.secretVersion.create({ data: { organizationId: org, name: req.name, environmentId: req.environmentId, version: existing.version, ciphertext: existing.ciphertext, fingerprint: fp, source: "set", createdByUserId: existing.createdByUserId, createdAt: existing.updatedAt } }).catch(() => undefined);
  }

  if (req.action === "delete") {
    await prisma.$transaction([
      prisma.releaseSecret.deleteMany({ where: { organizationId: org, name: req.name, environmentId: req.environmentId } }),
      // Deleting is final: earlier values go too.
      prisma.secretVersion.updateMany({ where: { organizationId: org, name: req.name, environmentId: req.environmentId }, data: { ciphertext: null, retiredAt: now } }),
      prisma.secretChangeRequest.update({ where: { id: req.id }, data: { status: "applied", completedAt: now, changeId, pendingCiphertext: null } }),
    ]);
    await audit(org, "secret.deleted", req.name, `Secret ${req.name} (${scope}) deleted. Workloads that point at it now report it as missing.`, req.requestedBy, { requestId: req.id, changeId });
    return;
  }

  let ciphertext: string;
  if (req.action === "set") {
    if (!req.pendingCiphertext) { await closeRequest(req.id, changeId, "blocked", now, "The new value is no longer held.", "value_missing"); return; }
    ciphertext = await encryptSecretValue(org, await decryptSecretValue(org, req.pendingCiphertext, secretPendingContext(org, req.id)), context);
  } else {
    const target = await prisma.secretVersion.findFirst({ where: { organizationId: org, name: req.name, environmentId: req.environmentId, version: req.rollbackToVersion! }, select: { ciphertext: true } });
    if (!target?.ciphertext) { await closeRequest(req.id, changeId, "blocked", now, "That version is no longer kept.", "version_purged"); return; }
    ciphertext = target.ciphertext;
  }
  const version = (existing?.version ?? 0) + 1;
  await prisma.$transaction([
    prisma.secretVersion.updateMany({ where: { organizationId: org, name: req.name, environmentId: req.environmentId, retiredAt: null }, data: { retiredAt: now } }),
    prisma.secretVersion.create({ data: { organizationId: org, name: req.name, environmentId: req.environmentId, version, ciphertext, fingerprint: req.fingerprint, changeId, requestId: req.id, source: req.action, createdByUserId: req.requestedBy } }),
    existing
      ? prisma.releaseSecret.update({ where: { id: existing.id }, data: { ciphertext, version, fingerprint: req.fingerprint, rotatedAt: now, lastReminderAt: null, createdByUserId: req.requestedBy } })
      : prisma.releaseSecret.create({ data: { organizationId: org, name: req.name, environmentId: req.environmentId, ciphertext, version, fingerprint: req.fingerprint, rotatedAt: now, createdByUserId: req.requestedBy } }),
    prisma.secretChangeRequest.update({ where: { id: req.id }, data: { status: "applied", completedAt: now, changeId, pendingCiphertext: null, appliedVersion: version, blockedDetail: null } }),
  ]);
  await audit(org, req.action === "rollback" ? "secret.restored" : "secret.rotated", req.name,
    `Secret ${req.name} (${scope}) is now version ${version}${req.action === "rollback" ? `, restored from version ${req.rollbackToVersion}` : ""} (fingerprint ${req.fingerprint}, value not recorded)${changeId ? "" : "; this workspace has no environments, so no approval rules applied"}`,
    req.requestedBy, { requestId: req.id, changeId, version, fingerprint: req.fingerprint });
}

/** Stop a request that is still waiting. Its new value is discarded. */
export async function cancelSecretChange(ctx: SecretsCaller, requestId: unknown, now = new Date()): Promise<SecretsResult<{ id: string }>> {
  if (!ctx.canManage) return fail(403, "workspace_admin_required");
  if (typeof requestId !== "string" || !/^scr_[a-f0-9]{32}$/.test(requestId)) return fail(422, "request_id_required");
  try {
    const r = await prisma.secretChangeRequest.findFirst({ where: { id: requestId, organizationId: ctx.organizationId, status: "awaiting_approval" }, select: { id: true, name: true, changeId: true } });
    if (!r) return fail(409, "request_not_open");
    await closeRequest(r.id, r.changeId, "canceled", now, "Canceled");
    await audit(ctx.organizationId, "secret.change_canceled", r.name, `Request ${r.id} to change secret ${r.name} canceled; its new value was discarded`, ctx.userId, { requestId: r.id });
    return { ok: true, value: { id: r.id } };
  } catch {
    return fail(503, "secrets_unavailable");
  }
}

/** Rotation reminder and description. Metadata only: it changes no value, so it needs no approval (it is audited). */
export async function setSecretPolicy(ctx: SecretsCaller, input: { id: unknown; rotateEveryDays: unknown; description?: unknown }): Promise<SecretsResult<{ id: string }>> {
  if (!ctx.canManage) return fail(403, "workspace_admin_required");
  if (typeof input.id !== "string" || !/^[a-z0-9]{1,40}$/.test(input.id)) return fail(422, "secret_id_required");
  const days = checkRotateEveryDays(input.rotateEveryDays);
  if (!days.ok) return fail(422, days.error);
  const description = typeof input.description === "string" ? input.description.trim().slice(0, 300) : undefined;
  try {
    const row = await prisma.releaseSecret.findFirst({ where: { id: input.id, organizationId: ctx.organizationId }, select: { id: true, name: true } });
    if (!row) return fail(404, "secret_not_found");
    await prisma.releaseSecret.update({ where: { id: row.id }, data: { rotateEveryDays: days.value, ...(description !== undefined ? { description } : {}) } });
    await audit(ctx.organizationId, "secret.policy_set", row.name, `Secret ${row.name}: ${days.value ? `rotate every ${days.value} days` : "no rotation reminder"}${description !== undefined ? "; description updated" : ""}`, ctx.userId, { secretId: row.id, rotateEveryDays: days.value });
    return { ok: true, value: { id: row.id } };
  } catch {
    return fail(503, "secrets_unavailable");
  }
}

/**
 * Mark the current value as leaked (or take the mark back). The mark changes no value, so it needs no approval and
 * takes effect at once: the secret leads Needs you until a new value is set and no workload still runs an exposed
 * version, and exposed versions can't be restored. V19 does not revoke anything at the credential's provider.
 */
export async function markSecretLeaked(ctx: SecretsCaller, input: { id: unknown; note?: unknown; clear?: unknown }, now = new Date()): Promise<SecretsResult<{ id: string; leakedVersion: number | null }>> {
  if (!ctx.canManage) return fail(403, "workspace_admin_required");
  if (typeof input.id !== "string" || !/^[a-z0-9]{1,40}$/.test(input.id)) return fail(422, "secret_id_required");
  const clear = input.clear === true;
  const note = clear ? null : checkLeakNote(input.note);
  if (note && !note.ok) return fail(422, note.error);
  try {
    const row = await prisma.releaseSecret.findFirst({ where: { id: input.id, organizationId: ctx.organizationId }, select: { id: true, name: true, version: true, leakedVersion: true } });
    if (!row) return fail(404, "secret_not_found");
    if (clear) {
      if (row.leakedVersion == null) return fail(409, "not_marked_leaked");
      await prisma.releaseSecret.update({ where: { id: row.id }, data: { leakedVersion: null, leakedAt: null, leakedByUserId: null, leakedNote: "" } });
      await audit(ctx.organizationId, "secret.leak_cleared", row.name, `Secret ${row.name}: leak mark on versions up to ${row.leakedVersion} taken back`, ctx.userId, { secretId: row.id, leakedVersion: row.leakedVersion });
      return { ok: true, value: { id: row.id, leakedVersion: null } };
    }
    await prisma.releaseSecret.update({ where: { id: row.id }, data: { leakedVersion: row.version, leakedAt: now, leakedByUserId: ctx.userId, leakedNote: note && note.ok ? note.value : "" } });
    await audit(ctx.organizationId, "secret.marked_leaked", row.name, `Secret ${row.name}: versions up to ${row.version} marked as leaked`, ctx.userId, { secretId: row.id, leakedVersion: row.version, note: note && note.ok ? note.value : "" });
    return { ok: true, value: { id: row.id, leakedVersion: row.version } };
  } catch {
    return fail(503, "secrets_unavailable");
  }
}

// ---------- handing values to workloads ----------

export interface SecretConsumer { kind: ConsumerKind; key: string; id: string; label: string }
interface ChosenRow { name: string; environmentId: string; version: number; fingerprint: string }

/**
 * Record which version each workload run received. A run that reads again (a hosting server asks for its desired
 * state every few seconds) is recorded once per secret version. Returns how many were new. Best-effort.
 */
export async function recordSecretUses(organizationId: string, chosen: Iterable<ChosenRow>, consumer: SecretConsumer, now = new Date()): Promise<number> {
  if (!secretsEnabled()) return 0;
  const rows = [...chosen];
  if (!rows.length) return 0;
  try {
    const seen = await prisma.secretUse.findMany({ where: { organizationId, consumerId: consumer.id.slice(0, 100) }, select: { name: true, environmentId: true, version: true }, take: 200 });
    const fresh = rows.filter((r) => !seen.some((s) => s.name === r.name && s.environmentId === r.environmentId && s.version === r.version));
    if (!fresh.length) return 0;
    await prisma.secretUse.createMany({ data: fresh.map((r) => ({ organizationId, name: r.name, environmentId: r.environmentId, version: r.version, fingerprint: r.fingerprint, consumerKind: consumer.kind, consumerKey: consumer.key.slice(0, 200), consumerId: consumer.id.slice(0, 100), consumerLabel: consumer.label.slice(0, 200), createdAt: now })) });
    return fresh.length;
  } catch { return 0; /* best-effort */ }
}

/**
 * The values of the named secrets for a workload in one environment (null = only secrets shared by every
 * environment), as [name, value] pairs. Each read is recorded with its version, and audited (names only).
 */
export async function secretsForWorkload(organizationId: string, names: readonly string[], environmentId: string | null, consumer: SecretConsumer, now = new Date()): Promise<{ values: Array<[string, string]>; missing: string[] }> {
  const wanted = [...new Set(names.map(normalizeSecretName))].filter((n) => /^[a-z0-9][a-z0-9._-]{0,62}$/.test(n)).slice(0, 50);
  if (!wanted.length) return { values: [], missing: [] };
  const rows = await prisma.releaseSecret.findMany({ where: { organizationId, name: { in: wanted }, environmentId: { in: environmentId ? [environmentId, ""] : [""] } }, select: { id: true, name: true, environmentId: true, ciphertext: true, version: true, fingerprint: true } });
  const chosen = pickSecrets(rows, environmentId ?? "");
  const values: Array<[string, string]> = [];
  const read: ChosenRow[] = [];
  for (const [name, row] of chosen) {
    try { values.push([name, await decryptSecretValue(organizationId, row.ciphertext, secretContext(organizationId, name, row.environmentId))]); read.push(row); } catch { /* a value that can't be decrypted is skipped */ }
  }
  const missing = wanted.filter((n) => !chosen.has(n));
  const fresh = read.length ? await recordSecretUses(organizationId, read, consumer, now) : 0;
  if (read.length) await prisma.releaseSecret.updateMany({ where: { organizationId, id: { in: rows.filter((r) => chosen.get(r.name) === r).map((r) => r.id) } }, data: { lastReadAt: now } }).catch(() => undefined);
  // Audited once per run (a repeated read of the same versions by the same run adds nothing new).
  if (fresh || missing.length || !secretsEnabled()) await audit(organizationId, "secret.read_by_workload", consumer.key, `${consumer.label} received ${read.length} V19 secret${read.length === 1 ? "" : "s"}${read.length ? `: ${read.map((r) => `${r.name} v${r.version}`).join(", ")}` : ""}${missing.length ? `. Not found: ${missing.join(", ")}` : ""}`, null, { consumerKind: consumer.kind, consumerId: consumer.id, names: read.map((r) => r.name), versions: read.map((r) => r.version), missing });
  return { values, missing };
}

// ---------- the 5-minute run ----------

/**
 * Apply approved requests, close refused ones, send rotation reminders and drop old values past the rollback window.
 * The three parts are independent: a failing read in one never stops the others (old values are still dropped when
 * the reminder read fails). Throws only when every part failed, so the run is reported as failed.
 */
export async function tickSecrets(now = new Date(), deadline?: AbortSignal): Promise<{ advanced: number; reminded: number; purged: number; failed: number }> {
  let advanced = 0, reminded = 0, failed = 0, purged = 0;
  let partsFailed = 0;
  try {
    const open = await prisma.secretChangeRequest.findMany({ where: { status: "awaiting_approval" }, orderBy: { updatedAt: "asc" }, take: 200, select: { id: true } });
    for (const r of open) {
      if (deadline?.aborted) break;
      try { await advanceSecretChange(r.id, now); advanced++; } catch { failed++; }
    }
  } catch { partsFailed++; }
  try {
    const withPolicy = await prisma.releaseSecret.findMany({ where: { rotateEveryDays: { not: null } }, take: 2000, select: { id: true, organizationId: true, name: true, environmentId: true, createdAt: true, rotatedAt: true, rotateEveryDays: true, lastReminderAt: true } });
    const dueByOrg = new Map<string, typeof withPolicy>();
    for (const s of withPolicy) if (reminderDue(s, now)) dueByOrg.set(s.organizationId, [...(dueByOrg.get(s.organizationId) ?? []), s]);
    for (const [organizationId, due] of dueByOrg) {
      if (deadline?.aborted) break;
      try {
        const claimed = await prisma.releaseSecret.updateMany({ where: { id: { in: due.map((d) => d.id) } }, data: { lastReminderAt: now } }).catch(() => ({ count: 0 }));
        if (!claimed.count) continue;
        reminded += due.length;
        const envs = await environmentsOf(organizationId).catch(() => [] as EnvRow[]);
        const lines = due.map((d) => `- ${d.name} (${scopeLabel(d.environmentId, envs)}): due ${rotationState(d, now).dueAt?.toISOString().slice(0, 10)}, rotate every ${d.rotateEveryDays} days`);
        for (const d of due) await audit(organizationId, "secret.rotation_due", d.name, `Secret ${d.name} (${scopeLabel(d.environmentId, envs)}) is due for rotation (every ${d.rotateEveryDays} days)`, null, { secretId: d.id });
        await remind(organizationId, `${due.length} secret${due.length === 1 ? " is" : "s are"} due for rotation`, `These V19 secrets are past their rotation date:\n${lines.join("\n")}\n\nSet a new value in the cockpit (Secrets). In production it goes through your approval rules, and V19 shows which deployments and apps still run the old value until they redeploy.`);
      } catch { failed++; }
    }
  } catch { partsFailed++; }
  try {
    purged = (await prisma.secretVersion.updateMany({ where: { ciphertext: { not: null }, retiredAt: { lt: new Date(now.getTime() - SECRET_ROLLBACK_DAYS * 86_400_000) } }, data: { ciphertext: null } })).count;
    // A value waiting for an approval that can no longer come is not kept either.
    await prisma.secretChangeRequest.updateMany({ where: { status: { not: "awaiting_approval" }, pendingCiphertext: { not: null } }, data: { pendingCiphertext: null } });
  } catch { partsFailed++; }
  if (partsFailed === 3) throw new Error("secrets_tick_failed");
  return { advanced, reminded, purged, failed };
}

/** How long one reminder email may take before the run moves on. */
export const SECRET_REMINDER_SEND_TIMEOUT_MS = 10_000;

/** Email the workspace's owners and admins. Best-effort. */
async function remind(organizationId: string, subject: string, text: string): Promise<void> {
  try {
    const key = process.env.RESEND_API_KEY;
    if (!key) return;
    const members = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } }, select: { userId: true }, take: 20 });
    const users = await prisma.user.findMany({ where: { id: { in: members.map((m) => m.userId) } }, select: { email: true }, take: 20 });
    const to = users.map((u) => u.email).filter(Boolean);
    if (!to.length) return;
    const send = new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to, subject: `V19 Secrets: ${subject}`, text: `${text}\n\nSent by V19 Secrets. Secret values are never included in email.` }, resendSendOptions());
    // A mail service that never answers must not hold the 5-minute run.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([send, new Promise((resolve) => { timer = setTimeout(resolve, SECRET_REMINDER_SEND_TIMEOUT_MS); })]).finally(() => clearTimeout(timer));
  } catch { /* best-effort */ }
}
