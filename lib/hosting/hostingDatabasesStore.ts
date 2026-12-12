import "server-only";
import { databaseNetworks } from "@/lib/hosting/hostingNetwork";
/**
 * V19 Hosting one-click databases (IO): create, link, back up, restore and delete Postgres/Redis databases that the
 * server's agent runs; hand the agent what to run and the linked releases their connection URL; record its reports.
 * The password is encrypted at rest and only leaves V19 to the server that runs the database and its linked apps.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { openHostingDatabasePassword, sealHostingDatabasePassword } from "@/lib/hosting/hostingDatabasePassword";
import { backupsOf, backupToken, BACKUP_FILE_RE, connectionUrl, databaseServes, databaseSlug, KIND_LABEL, maskedUrl, MAX_DATABASES_PER_WORKSPACE, restoreOf, validateDatabaseInput, type DatabaseKind, type DatabaseReport } from "@/lib/hosting/hostingDatabases";

type Ctx = { organizationId: string; userId: string };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
type Row = NonNullable<Awaited<ReturnType<typeof prisma.hostingDatabase.findFirst>>>;

async function audit(ctx: { organizationId: string; userId: string | null }, kind: string, db: { id: string }, summary: string, detailJson?: Record<string, unknown>) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind, subjectKind: "hosting_database", subjectId: db.id, summary, actorUserId: ctx.userId, ...(detailJson ? { detailJson } : {}) }).catch(() => undefined);
}

function passwordOf(row: Pick<Row, "organizationId" | "slug" | "passwordCiphertext">): Promise<string | null> {
  return openHostingDatabasePassword(row.organizationId, row.slug, row.passwordCiphertext);
}

/** Every database of the workspace, for the cockpit (never the password). */
export async function listDatabases(organizationId: string) {
  const rows = await prisma.hostingDatabase.findMany({ where: { organizationId, status: { not: "removed" } }, orderBy: { createdAt: "asc" } });
  const serverIds = [...new Set(rows.map((r) => r.serverId))];
  const [servers, apps, environments] = await Promise.all([
    serverIds.length ? prisma.hostingServer.findMany({ where: { id: { in: serverIds }, organizationId }, select: { id: true, name: true } }) : Promise.resolve([]),
    prisma.hostingApp.findMany({ where: { organizationId }, select: { id: true, name: true, slug: true } }),
    prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true } }),
  ]);
  const serverName = new Map(servers.map((s) => [s.id, s.name]));
  const appById = new Map(apps.map((a) => [a.id, a]));
  const envName = new Map(environments.map((e) => [e.id, e.name]));
  return rows.map((r) => ({
    id: r.id, name: r.name, slug: r.slug, kind: r.kind, kindLabel: KIND_LABEL[r.kind as DatabaseKind] ?? r.kind, status: r.status, reason: r.reason,
    serverId: r.serverId, serverName: serverName.get(r.serverId) ?? "Removed server",
    environmentId: r.environmentId, environmentName: r.environmentId ? (envName.get(r.environmentId) ?? "Removed environment") : null,
    apps: r.appIds.map((id) => appById.get(id)).filter((a): a is NonNullable<typeof a> => Boolean(a)).map((a) => ({ id: a.id, name: a.name, slug: a.slug })),
    envVar: r.envVar, url: maskedUrl(r.kind as DatabaseKind, r.slug),
    backupsEnabled: r.backupsEnabled, backupHourUtc: r.backupHourUtc, backupKeep: r.backupKeep, backups: backupsOf(r.backups),
    lastBackupAt: r.lastBackupAt, lastBackupError: r.lastBackupError, backupRequested: Boolean(r.backupRequestedAt && (!r.lastBackupAt || r.backupRequestedAt > r.lastBackupAt)),
    restoring: restoreOf(r.restoreRequest)?.file ?? null, lastRestoreAt: r.lastRestoreAt, lastRestoreError: r.lastRestoreError, createdAt: r.createdAt,
  }));
}

export type DatabaseError = "name_invalid" | "kind_invalid" | "server_invalid" | "environment_invalid" | "apps_invalid" | "env_var_invalid" | "backup_hour_invalid" | "backup_keep_invalid"
  | "server_not_found" | "too_many_databases" | "database_not_found" | "backup_not_found" | "confirm_name_mismatch" | "database_not_running" | "restore_in_progress" | "encryption_unavailable";

async function checkRefs(organizationId: string, serverId: string, environmentId: string | null, appIds: string[]): Promise<DatabaseError | null> {
  const server = await prisma.hostingServer.findFirst({ where: { id: serverId, organizationId, status: { in: ["pending", "active"] } }, select: { id: true } });
  if (!server) return "server_not_found";
  if (environmentId && !(await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true } }))) return "environment_invalid";
  if (appIds.length && (await prisma.hostingApp.count({ where: { organizationId, id: { in: appIds } } })) !== appIds.length) return "apps_invalid";
  return null;
}

export async function createDatabase(ctx: Ctx, raw: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; error: DatabaseError }> {
  const v = validateDatabaseInput(raw);
  if (!v.ok) return v;
  const input = v.value;
  const refError = await checkRefs(ctx.organizationId, input.serverId, input.environmentId, input.appIds);
  if (refError) return { ok: false, error: refError };
  if ((await prisma.hostingDatabase.count({ where: { organizationId: ctx.organizationId, status: { not: "removed" } } })) >= MAX_DATABASES_PER_WORKSPACE) return { ok: false, error: "too_many_databases" };
  const slug = databaseSlug(input.name, randomBytes(4).toString("hex"));
  let ciphertext: string;
  try { ciphertext = await sealHostingDatabasePassword(ctx.organizationId, slug, randomBytes(24).toString("base64url")); } catch { return { ok: false, error: "encryption_unavailable" }; }
  const row = await prisma.hostingDatabase.create({ data: {
    organizationId: ctx.organizationId, serverId: input.serverId, environmentId: input.environmentId, kind: input.kind, slug, name: input.name, passwordCiphertext: ciphertext,
    appIds: input.appIds, envVar: input.envVar, backupsEnabled: input.backupsEnabled, backupHourUtc: input.backupHourUtc, backupKeep: input.backupKeep, createdByUserId: ctx.userId,
  } });
  await audit(ctx, "hosting.database_created", row, `Created ${KIND_LABEL[input.kind]} database ${input.name}${input.appIds.length ? ` for ${input.appIds.length} app${input.appIds.length === 1 ? "" : "s"} (${input.envVar})` : ""}`, { kind: input.kind, serverId: input.serverId, environmentId: input.environmentId, appIds: input.appIds });
  return { ok: true, id: row.id };
}

async function findDb(ctx: Ctx, id: unknown) {
  if (typeof id !== "string" || !ID_RE.test(id)) return null;
  return prisma.hostingDatabase.findFirst({ where: { id, organizationId: ctx.organizationId, status: { notIn: ["removed", "removing"] } } });
}

/** Change linked apps, environment, variable name and backup schedule. The server and kind stay. */
export async function updateDatabase(ctx: Ctx, raw: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: DatabaseError }> {
  const db = await findDb(ctx, raw.id);
  if (!db) return { ok: false, error: "database_not_found" };
  const v = validateDatabaseInput({ name: db.name, kind: db.kind, serverId: db.serverId, environmentId: db.environmentId, appIds: db.appIds, envVar: db.envVar, backupsEnabled: db.backupsEnabled, backupHourUtc: db.backupHourUtc, backupKeep: db.backupKeep, ...raw, id: undefined });
  if (!v.ok) return v;
  const refError = await checkRefs(ctx.organizationId, db.serverId, v.value.environmentId, v.value.appIds);
  if (refError && refError !== "server_not_found") return { ok: false, error: refError };
  await prisma.hostingDatabase.update({ where: { id: db.id }, data: { name: v.value.name, environmentId: v.value.environmentId, appIds: v.value.appIds, envVar: v.value.envVar, backupsEnabled: v.value.backupsEnabled, backupHourUtc: v.value.backupHourUtc, backupKeep: v.value.backupKeep } });
  await audit(ctx, "hosting.database_updated", db, `Updated database ${db.name}: ${v.value.appIds.length} linked app${v.value.appIds.length === 1 ? "" : "s"} as ${v.value.envVar}, backups ${v.value.backupsEnabled ? `daily at ${String(v.value.backupHourUtc).padStart(2, "0")}:00 UTC, keep ${v.value.backupKeep}` : "off"}`, { appIds: v.value.appIds, environmentId: v.value.environmentId });
  return { ok: true };
}

export async function requestBackup(ctx: Ctx, id: unknown): Promise<{ ok: true } | { ok: false; error: DatabaseError }> {
  const db = await findDb(ctx, id);
  if (!db) return { ok: false, error: "database_not_found" };
  if (db.status !== "running") return { ok: false, error: "database_not_running" };
  await prisma.hostingDatabase.update({ where: { id: db.id }, data: { backupRequestedAt: new Date() } });
  await audit(ctx, "hosting.database_backup_requested", db, `Asked for a backup of ${db.name} now`);
  return { ok: true };
}

export async function requestRestore(ctx: Ctx, id: unknown, file: unknown): Promise<{ ok: true } | { ok: false; error: DatabaseError }> {
  const db = await findDb(ctx, id);
  if (!db) return { ok: false, error: "database_not_found" };
  if (db.status !== "running") return { ok: false, error: "database_not_running" };
  if (restoreOf(db.restoreRequest)) return { ok: false, error: "restore_in_progress" };
  if (typeof file !== "string" || !BACKUP_FILE_RE.test(file) || !backupsOf(db.backups).some((b) => b.file === file)) return { ok: false, error: "backup_not_found" };
  await prisma.hostingDatabase.update({ where: { id: db.id }, data: { restoreRequest: { file, requestedAt: new Date().toISOString(), byUserId: ctx.userId } } });
  await audit(ctx, "hosting.database_restore_requested", db, `Asked to restore ${db.name} from backup ${file}; current data is replaced`, { file });
  return { ok: true };
}

/** The full connection URL (with password), for an owner or admin who needs it; recorded in the audit log. */
export async function revealDatabaseUrl(ctx: Ctx, id: unknown): Promise<{ ok: true; url: string } | { ok: false; error: DatabaseError }> {
  const db = await findDb(ctx, id);
  if (!db) return { ok: false, error: "database_not_found" };
  const pw = await passwordOf(db);
  if (!pw) return { ok: false, error: "encryption_unavailable" };
  await audit(ctx, "hosting.database_url_revealed", db, `Showed the connection URL of ${db.name}`);
  return { ok: true, url: connectionUrl(db.kind as DatabaseKind, db.slug, pw) };
}

/** Delete a database: the server removes the container, its data and its backups. The name must be typed. */
export async function removeDatabase(ctx: Ctx, id: unknown, confirmName: unknown): Promise<{ ok: true } | { ok: false; error: DatabaseError }> {
  const db = await findDb(ctx, id);
  if (!db) return { ok: false, error: "database_not_found" };
  if (confirmName !== db.name) return { ok: false, error: "confirm_name_mismatch" };
  await prisma.hostingDatabase.update({ where: { id: db.id }, data: { status: "removing", removedAt: new Date(), appIds: [] } });
  await audit(ctx, "hosting.database_deleted", db, `Deleted database ${db.name}; the server removes its data and backups`, { slug: db.slug });
  return { ok: true };
}

// ---------- agent side ----------

type ServerRef = { id: string; organizationId: string };

/** What this server should run: each database with its password and the backup or restore it owes. */
export async function desiredDatabases(server: ServerRef, now = new Date(), targets: Array<{ appId: string | null; environmentId: string }> = []) {
  const rows = await prisma.hostingDatabase.findMany({ where: { serverId: server.id, organizationId: server.organizationId, status: { not: "removed" } } });
  const databases = [];
  const remove: Array<{ id: string; slug: string }> = [];
  for (const r of rows) {
    if (r.status === "removing") { remove.push({ id: r.id, slug: r.slug }); continue; }
    const password = await passwordOf(r);
    if (!password) continue;
    databases.push({ id: r.id, slug: r.slug, kind: r.kind, password, backup: { token: backupToken(r, now), keep: r.backupKeep }, restore: restoreOf(r.restoreRequest), networks: databaseNetworks(r, targets) });
  }
  return { databases, removeDatabases: remove };
}

/** Connection URLs a release on this server receives, by rollout. */
export async function databaseEnvLoader(server: ServerRef) {
  const rows = await prisma.hostingDatabase.findMany({ where: { serverId: server.id, organizationId: server.organizationId, status: { notIn: ["removing", "removed"] } } }).catch(() => []);
  // Opened once per load, so the per-rollout loader stays synchronous.
  const passwords = new Map(await Promise.all(rows.map(async (db) => [db.id, await passwordOf(db)] as const)));
  return (rollout: { appId: string | null; environmentId: string | null; kind: string }): Array<[string, string]> => rows
    .filter((db) => databaseServes(db, { ...rollout, serverId: server.id }))
    .flatMap((db) => { const pw = passwords.get(db.id); return pw ? [[db.envVar, connectionUrl(db.kind as DatabaseKind, db.slug, pw)] as [string, string]] : []; });
}

export async function applyDatabaseReports(server: ServerRef, reports: DatabaseReport[], now = new Date()): Promise<void> {
  for (const rep of reports) {
    const db = await prisma.hostingDatabase.findFirst({ where: { id: rep.id, serverId: server.id, organizationId: server.organizationId } });
    if (!db || db.status === "removed") continue;
    const data: Record<string, unknown> = {};
    if (rep.status === "removed") { if (db.status === "removing") data.status = "removed"; }
    else if (rep.status && db.status !== "removing") { data.status = rep.status === "starting" ? "pending" : rep.status; data.reason = rep.status === "failed" ? rep.reason : null; }
    if (rep.backups) data.backups = rep.backups;
    if (rep.backup) {
      if (rep.backup.ok) { data.lastBackupAt = now; data.lastBackupError = null; }
      else data.lastBackupError = rep.backup.error ?? "the backup failed";
      // A failed requested backup is not retried on its own; the request is settled either way.
      if (!rep.backup.ok && rep.backup.token.startsWith("m")) data.backupRequestedAt = null;
    }
    const pending = restoreOf(db.restoreRequest);
    if (rep.restore && pending && rep.restore.token === pending.token) {
      data.restoreRequest = {}; // an empty object means no restore is waiting
      if (rep.restore.ok) { data.lastRestoreAt = now; data.lastRestoreError = null; } else data.lastRestoreError = rep.restore.error ?? "the restore failed";
    }
    if (!Object.keys(data).length) continue;
    await prisma.hostingDatabase.update({ where: { id: db.id }, data: data as never }).catch(() => undefined);
    const ctx = { organizationId: server.organizationId, userId: null };
    if (rep.backup && !rep.backup.ok) await audit(ctx, "hosting.database_backup_failed", db, `Backup of ${db.name} failed: ${rep.backup.error ?? "unknown error"}`);
    if (rep.restore && pending && rep.restore.token === pending.token) await audit(ctx, rep.restore.ok ? "hosting.database_restored" : "hosting.database_restore_failed", db, rep.restore.ok ? `Restored ${db.name} from ${pending.file}` : `Restore of ${db.name} from ${pending.file} failed: ${rep.restore.error ?? "unknown error"}`, { file: pending.file });
    if (rep.status === "failed" && db.status !== "failed") await audit(ctx, "hosting.database_failed", db, `Database ${db.name} did not start: ${rep.reason ?? "unknown error"}`);
  }
}
