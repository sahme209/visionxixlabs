import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { snapshotVariables, workflowVariablesEnabled } from "@/lib/releaseops/deploymentConfigSnapshot";
import { v19SecretRefs } from "@/lib/releaseops/releaseSecrets";
import { requestSecretChange } from "@/lib/secrets/secretsStore";
import { requestFlip } from "@/lib/flags/v19/flagStore";
import { servedStateOf, type ServedState } from "@/lib/flags/v19/flagKernel";
import { compareCommits } from "@/lib/promotionDiff/promotionDiffRead";
import { servingNow } from "@/lib/watch/liveTruthStore";
import { pickRestorable, restoreReason, rollbackConfig, rollbackLeavesLine, rollbackMigrations, servingNoteFor, type FlagNow, type MigrationCompare, type RollbackConfigReport, type RollbackMigrations } from "./rollbackConfigKernel";

/**
 * What a rollback won't undo (IO boundary). Reads the rollback target, the V19 secret versions it received and
 * the V19 flag changes in its environment since it went live, and runs the pure kernel. Restoring files the
 * ordinary governed requests (V19 Secrets restore, V19 Flags change) with their usual approvals: nothing here
 * changes a secret or a flag by itself.
 */

export interface RollbackConfigCaller { organizationId: string; userId: string; canManageSecrets: boolean; canChangeFlags: boolean }
export type RollbackConfigError = "execution_not_found" | "rollback_config_unavailable";
export type ReadResult = { ok: true; report: RollbackConfigReport; environmentId: string; environmentSlug: string; commitSha: string | null } | { ok: false; error: RollbackConfigError };

const OFF: ServedState = { enabled: false, onVariant: "", offVariant: "", rolloutPercent: 0 };

const SHA = /^[0-9a-f]{40}$/i;

/** The migrations a rollback leaves applied: GitHub's compare from the target to the last V19 deploy here. Fails to "not known". */
async function readMigrations(organizationId: string, environmentId: string, repository: string | null, target: string | null): Promise<RollbackMigrations> {
  const base = target && SHA.test(target) ? target.toLowerCase() : null;
  if (!repository || !/^(github:)?[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    return { state: "not_known", base, head: null, sentence: "Not a GitHub repository V19 can compare, so it's not known whether database migrations ran since." };
  }
  let now: string | null = null;
  try {
    const row = await prisma.deploymentExecution.findFirst({
      where: { organizationId, environmentId, repositoryFullName: { in: [repository.replace(/^github:/, ""), `github:${repository.replace(/^github:/, "")}`] }, status: "completed", conclusion: "success", sourceCommitSha: { not: null } },
      orderBy: { createdAt: "desc" }, select: { sourceCommitSha: true },
    });
    now = row?.sourceCommitSha && SHA.test(row.sourceCommitSha) ? row.sourceCommitSha.toLowerCase() : null;
  } catch { now = null; }
  let compare: MigrationCompare | null = null;
  if (base && now && base !== now) {
    const c = await compareCommits(organizationId, repository, base, now).catch(() => ({ ok: false as const, note: "GitHub did not answer the compare request." }));
    compare = c.ok ? { ok: true, behindBy: c.behindBy, files: c.files, truncated: c.truncated } : c;
  }
  return rollbackMigrations({ target: base, now, compare });
}

/** `migrations: true` also reads GitHub for the database migrations since the target (the note does; restoring doesn't need it). */
export async function readRollbackConfig(organizationId: string, executionId: string, opts: { migrations?: boolean } = {}): Promise<ReadResult> {
  const execution = await prisma.deploymentExecution.findFirst({
    where: { id: executionId, organizationId },
    select: { id: true, environmentId: true, repositoryFullName: true, sourceCommitSha: true, deployMode: true, configSnapshot: true, completedAt: true, createdAt: true },
  });
  if (!execution) return { ok: false, error: "execution_not_found" };
  const environment = await prisma.environment.findFirst({ where: { id: execution.environmentId, organizationId }, select: { id: true, slug: true, tags: true } });
  if (!environment) return { ok: false, error: "execution_not_found" };

  const recorded = snapshotVariables(execution.configSnapshot);
  const referencedSecrets = recorded ? [...new Set(Object.values(v19SecretRefs(recorded)))] : [];
  const variablesRestored = recorded !== null && (execution.deployMode === "hosted" || (execution.deployMode === "workflow" && workflowVariablesEnabled(environment.tags)));

  const reads = await prisma.secretUse.findMany({ where: { organizationId, consumerId: execution.id }, select: { name: true, environmentId: true, version: true, fingerprint: true }, take: 500 });
  const names = [...new Set([...reads.map((r) => r.name), ...referencedSecrets])];
  const [secretsNow, kept, flags, states, flips] = await Promise.all([
    names.length ? prisma.releaseSecret.findMany({ where: { organizationId, name: { in: names }, environmentId: { in: ["", environment.id] } }, select: { name: true, environmentId: true, version: true, fingerprint: true } }) : Promise.resolve([]),
    names.length ? prisma.secretVersion.findMany({ where: { organizationId, name: { in: names }, environmentId: { in: ["", environment.id] } }, select: { name: true, environmentId: true, version: true, ciphertext: true }, take: 2000 }) : Promise.resolve([]),
    prisma.v19Flag.findMany({ where: { organizationId, archivedAt: null }, select: { id: true, key: true, name: true, defaultOnVariant: true, defaultOffVariant: true }, take: 500 }),
    prisma.v19FlagState.findMany({ where: { organizationId, environmentId: environment.id }, select: { flagId: true, enabled: true, onVariant: true, offVariant: true, rolloutPercent: true, targeting: true } }),
    prisma.v19FlagFlip.findMany({ where: { organizationId, environmentId: environment.id, startedAt: { not: null } }, select: { flagId: true, startedAt: true, completedAt: true, previousState: true }, orderBy: { startedAt: "asc" }, take: 2000 }),
  ]);

  const flagInputs: FlagNow[] = flags.map((f) => {
    const off: ServedState = { ...OFF, onVariant: f.defaultOnVariant, offVariant: f.defaultOffVariant };
    const st = states.find((s) => s.flagId === f.id);
    const current: ServedState = st ? servedStateOf(st, off) : off;
    const changes = flips.filter((x) => x.flagId === f.id && x.startedAt).map((x) => ({ startedAt: x.startedAt!, completedAt: x.completedAt, previousState: servedStateOf(x.previousState, off) }));
    return { key: f.key, name: f.name, current, changes };
  });

  const report = rollbackConfig({
    target: { executionId: execution.id, commitSha: execution.sourceCommitSha, liveAt: execution.completedAt ?? execution.createdAt, configRecorded: recorded !== null, variablesRestored, referencedSecrets },
    secretReads: reads,
    secretsNow,
    secretsKept: kept.map((k) => ({ name: k.name, environmentId: k.environmentId, version: k.version, restorable: k.ciphertext !== null })),
    flags: flagInputs,
  });
  if (opts.migrations) {
    report.migrations = await readMigrations(organizationId, environment.id, execution.repositoryFullName, execution.sourceCommitSha);
    // Live truth, best-effort: said only when the service answers another commit than V19 deployed.
    const serving = execution.repositoryFullName ? await servingNow(organizationId, environment.id, execution.repositoryFullName).catch(() => null) : null;
    const note = servingNoteFor(serving ? { service: serving.service, verdict: serving.truth.verdict, sentence: serving.truth.sentence } : null);
    if (note) report.servingNote = note;
  }
  return { ok: true, report, environmentId: environment.id, environmentSlug: environment.slug, commitSha: execution.sourceCommitSha };
}

export interface RestoreOutcome { id: string; ok: boolean; status: string; error?: string; detail?: string }

/**
 * Ask to put back the picked secrets and flags as they were when the target ran. Each becomes an ordinary
 * governed request: production still needs another person, freezes and change windows still apply.
 */
export async function requestRestores(ctx: RollbackConfigCaller, executionId: string, ids: readonly unknown[]): Promise<{ ok: true; outcomes: RestoreOutcome[] } | { ok: false; error: RollbackConfigError | "nothing_to_restore" }> {
  const read = await readRollbackConfig(ctx.organizationId, executionId);
  if (!read.ok) return read;
  const picked = pickRestorable(read.report, ids);
  if (picked.length === 0) return { ok: false, error: "nothing_to_restore" };
  const reason = restoreReason(read.commitSha);
  const outcomes: RestoreOutcome[] = [];
  for (const item of picked) {
    if (item.kind === "secret") {
      const r = await requestSecretChange({ organizationId: ctx.organizationId, userId: ctx.userId, canManage: ctx.canManageSecrets }, { action: "rollback", name: item.name, environmentId: item.environmentId, rollbackToVersion: item.thenVersion, reason });
      outcomes.push(r.ok ? { id: item.id, ok: true, status: r.value.status } : { id: item.id, ok: false, status: "refused", error: r.error, ...(r.detail ? { detail: r.detail } : {}) });
    } else if (item.then) {
      const r = await requestFlip({ organizationId: ctx.organizationId, userId: ctx.userId, canChange: ctx.canChangeFlags }, { flagKey: item.key, environment: read.environmentSlug, enabled: item.then.enabled, onVariant: item.then.onVariant, offVariant: item.then.offVariant, steps: [100], reason, ...(item.then.enabled && item.then.targeting ? { targeting: item.then.targeting } : {}) });
      outcomes.push(r.ok ? { id: item.id, ok: true, status: r.value.status } : { id: item.id, ok: false, status: "refused", error: r.error, ...(r.detail ? { detail: r.detail } : {}) });
    }
  }
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId, kind: "rollback_config.restore_requested", subjectKind: "deployment", subjectId: executionId, outcome: outcomes.every((o) => o.ok) ? "ok" : "rejected",
      summary: `Asked to restore ${outcomes.filter((o) => o.ok).length} of ${outcomes.length} settings to what ${read.commitSha?.slice(0, 7) ?? "that deployment"} ran with`, actorUserId: ctx.userId,
      detailJson: { executionId, outcomes: outcomes.map((o) => ({ id: o.id, ok: o.ok, status: o.status, error: o.error ?? null })) },
    });
  } catch { /* best-effort */ }
  return { ok: true, outcomes };
}

/**
 * For a rollback nobody confirmed on the rollback screen (V19 Watch): read what it leaves unchanged and write it
 * into the audit log, so the record says what a person would have been shown. Best-effort and read-only: it never
 * holds or changes the rollback, and an unreadable picture returns null (nothing is recorded as "nothing changed").
 */
export async function noteUnattendedRollback(input: { organizationId: string; targetExecutionId: string; rollbackExecutionId: string | null; by: string; actorUserId?: string | null }): Promise<string | null> {
  try {
    const read = await readRollbackConfig(input.organizationId, input.targetExecutionId, { migrations: true });
    if (!read.ok) return null;
    const line = rollbackLeavesLine(read.report);
    if (!line) return null;
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId: input.organizationId, kind: "rollback_config.noted", subjectKind: "deployment", subjectId: input.rollbackExecutionId ?? input.targetExecutionId, actorUserId: input.actorUserId ?? null,
        summary: line,
        detailJson: {
          by: input.by, targetExecutionId: input.targetExecutionId, rollbackExecutionId: input.rollbackExecutionId,
          secrets: read.report.items.filter((i) => i.kind === "secret").map((i) => ({ name: i.name, state: i.state })),
          flags: read.report.items.filter((i) => i.kind === "flag").map((i) => ({ key: i.kind === "flag" ? i.key : "", state: i.state })),
          migrations: read.report.migrations ? { state: read.report.migrations.state, verdict: read.report.migrations.state === "read" ? read.report.migrations.undo?.verdict ?? "none" : null } : null,
        },
      });
    } catch { /* best-effort */ }
    return line;
  } catch { return null; }
}
