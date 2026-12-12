import "server-only";
/**
 * V19 Hosting persistent disk backups (IO): what each server owes (daily and requested backups, a waiting restore),
 * what the cockpit shows, and the agent's reports. Rules in hostingDiskBackups.ts; the work in deploy/hosting/agent.mjs.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { diskOf, type Disk } from "@/lib/hosting/hostingDisk";
import { agentDiskBackup, applyDiskReport, diskBackupsOf, diskRestoreOf, DISK_BACKUP_FILE_RE, type AgentDiskBackup, type DiskReport } from "@/lib/hosting/hostingDiskBackups";

type Ctx = { organizationId: string; userId: string };
type ServerRef = { id: string; organizationId: string };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

async function audit(organizationId: string, userId: string | null, kind: string, appId: string, summary: string, detailJson: Record<string, unknown>) {
  const failed = kind.endsWith("_failed");
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "hosting_app", subjectId: appId, summary, actorUserId: userId, detailJson, ...(failed ? { outcome: "error" as const } : {}) }).catch(() => undefined);
}

/**
 * The backups and restores a server owes, one entry per environment on it whose app has a disk. The state row is made
 * the first time, so the first daily backup is the one after the disk reached the server.
 */
export async function desiredDiskBackups(server: ServerRef, targets: Array<{ slot: string; appId: string | null }>, diskByApp: Map<string, Disk | null>, now: Date): Promise<AgentDiskBackup[]> {
  const withDisk = targets.flatMap((t) => { const d = t.appId ? diskByApp.get(t.appId) : null; return d && t.appId ? [{ slot: t.slot, appId: t.appId, disk: d }] : []; });
  if (!withDisk.length) return [];
  await prisma.hostingDiskState.createMany({ data: withDisk.map((t) => ({ organizationId: server.organizationId, appId: t.appId, serverId: server.id, slot: t.slot })), skipDuplicates: true });
  const rows = await prisma.hostingDiskState.findMany({ where: { serverId: server.id, organizationId: server.organizationId, slot: { in: withDisk.map((t) => t.slot) } } });
  const bySlot = new Map(rows.map((r) => [r.slot, r]));
  return withDisk.flatMap((t) => {
    const row = bySlot.get(t.slot);
    // A slot that moved to another app keeps nothing of the old app's state.
    if (!row || row.appId !== t.appId) return [];
    const entry = agentDiskBackup(t.slot, row, t.disk.backups, now);
    return entry ? [entry] : [];
  });
}

export async function applyDiskReports(server: ServerRef, reports: DiskReport[], now = new Date()): Promise<void> {
  for (const rep of reports) {
    const row = await prisma.hostingDiskState.findFirst({ where: { serverId: server.id, organizationId: server.organizationId, slot: rep.slot } });
    if (!row) continue;
    const { data, restoreSettled } = applyDiskReport(row, rep, now);
    if (!Object.keys(data).length) continue;
    await prisma.hostingDiskState.update({ where: { id: row.id }, data: data as never }).catch(() => undefined);
    if (rep.backup && !rep.backup.ok) await audit(server.organizationId, null, "hosting.disk_backup_failed", row.appId, `Disk backup of ${row.slot} failed: ${rep.backup.error ?? "unknown error"}`, { slot: row.slot, serverId: server.id });
    if (restoreSettled) await audit(server.organizationId, null, restoreSettled.ok ? "hosting.disk_restored" : "hosting.disk_restore_failed", row.appId,
      restoreSettled.ok ? `Restored the disk of ${row.slot} from ${restoreSettled.file}` : `Restoring the disk of ${row.slot} from ${restoreSettled.file} failed: ${restoreSettled.error ?? "unknown error"}`, { slot: row.slot, serverId: server.id, file: restoreSettled.file });
  }
}

/** Per environment of the app, its disk backups (for the cockpit). Null when the app has no disk. */
export async function diskBackupsForApp(organizationId: string, app: { id: string; routing: unknown }, targets: Array<{ id: string; serverId: string; slot: string }>) {
  if (!diskOf(app.routing) || !targets.length) return null;
  const rows = await prisma.hostingDiskState.findMany({ where: { organizationId, appId: app.id, OR: targets.map((t) => ({ serverId: t.serverId, slot: t.slot })) } }).catch(() => null);
  if (!rows) return null;
  return targets.map((t) => {
    const r = rows.find((x) => x.serverId === t.serverId && x.slot === t.slot);
    return {
      targetId: t.id,
      known: Boolean(r),
      backups: r ? diskBackupsOf(r.backups) : [],
      lastBackupAt: r?.lastBackupAt ?? null, lastBackupError: r?.lastBackupError ?? null,
      backupRequested: Boolean(r?.backupRequestedAt && (!r.lastBackupAt || r.backupRequestedAt > r.lastBackupAt)),
      restoring: r ? diskRestoreOf(r.restoreRequest)?.file ?? null : null,
      lastRestoreAt: r?.lastRestoreAt ?? null, lastRestoreError: r?.lastRestoreError ?? null,
    };
  });
}

export type DiskBackupError = "app_not_found" | "target_not_found" | "disk_off" | "disk_not_on_server_yet" | "backup_not_found" | "restore_in_progress";

async function stateFor(ctx: Ctx, appId: string, targetId: unknown): Promise<{ ok: true; app: { id: string; name: string }; row: NonNullable<Awaited<ReturnType<typeof prisma.hostingDiskState.findFirst>>>; environmentName: string } | { ok: false; error: DiskBackupError }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  if (!diskOf(app.routing)) return { ok: false, error: "disk_off" };
  if (typeof targetId !== "string" || !ID_RE.test(targetId)) return { ok: false, error: "target_not_found" };
  const target = await prisma.hostingTarget.findFirst({ where: { id: targetId, appId: app.id, organizationId: ctx.organizationId }, select: { serverId: true, slot: true, environmentId: true } });
  if (!target) return { ok: false, error: "target_not_found" };
  const row = await prisma.hostingDiskState.findFirst({ where: { organizationId: ctx.organizationId, appId: app.id, serverId: target.serverId, slot: target.slot } });
  if (!row) return { ok: false, error: "disk_not_on_server_yet" };
  const env = await prisma.environment.findFirst({ where: { id: target.environmentId, organizationId: ctx.organizationId }, select: { name: true } });
  return { ok: true, app, row, environmentName: env?.name ?? "an environment" };
}

/** Back the disk up at the server's next check. */
export async function requestDiskBackup(ctx: Ctx, appId: string, targetId: unknown): Promise<{ ok: true } | { ok: false; error: DiskBackupError }> {
  const s = await stateFor(ctx, appId, targetId);
  if (!s.ok) return s;
  await prisma.hostingDiskState.update({ where: { id: s.row.id }, data: { backupRequestedAt: new Date() } });
  await audit(ctx.organizationId, ctx.userId, "hosting.disk_backup_requested", s.app.id, `Asked for a backup of ${s.app.name}'s disk in ${s.environmentName} now`, { slot: s.row.slot });
  return { ok: true };
}

/** Replace the disk's files with a backup's (the server copies the current files to a backup first). */
export async function requestDiskRestore(ctx: Ctx, appId: string, targetId: unknown, file: unknown): Promise<{ ok: true } | { ok: false; error: DiskBackupError }> {
  const s = await stateFor(ctx, appId, targetId);
  if (!s.ok) return s;
  if (diskRestoreOf(s.row.restoreRequest)) return { ok: false, error: "restore_in_progress" };
  if (typeof file !== "string" || !DISK_BACKUP_FILE_RE.test(file) || !diskBackupsOf(s.row.backups).some((b) => b.file === file)) return { ok: false, error: "backup_not_found" };
  await prisma.hostingDiskState.update({ where: { id: s.row.id }, data: { restoreRequest: { file, requestedAt: new Date().toISOString(), byUserId: ctx.userId } } });
  await audit(ctx.organizationId, ctx.userId, "hosting.disk_restore_requested", s.app.id, `Asked to restore ${s.app.name}'s disk in ${s.environmentName} from ${file}; the current files are backed up first, then replaced`, { slot: s.row.slot, file });
  return { ok: true };
}

/** When the disk's files are deleted, its backups go with them (the servers remove both volumes). */
export async function forgetDiskBackups(organizationId: string, appId: string): Promise<void> {
  await prisma.hostingDiskState.deleteMany({ where: { organizationId, appId } }).catch(() => undefined);
}
