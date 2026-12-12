import "server-only";

/**
 * Workspace deletion wired to the database, Resend email and the hourly seal-audit job.
 * Rules live in workspaceDeletion.ts; the table list in workspaceDataTables.ts.
 */
import { prisma } from "@/lib/db";
import { Resend } from "resend";
import { deriveWorkspaceIdFromEmail } from "@/lib/auth/workspaceId";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { readWorkspaceNames, workspaceDisplayLabel } from "@/lib/workspace/workspaceNames";
import { WORKSPACE_DATA_TABLES } from "./workspaceDataTables";
import {
  ACCOUNT_USER_TABLES, accountDeletionRefusal, accountKey, accountScheduledEmail, soleOwnedSharedWorkspaces, type AccountRefusal,
} from "./accountDeletion";
import {
  addCounts, afterPass, buildReceipt, deletionRefusal, deletionView, planStillBills, receiptDigest, receiptEmail, scheduledEmail, scheduledFor, signReceiptDigest,
  type DeletionRefusal, type DeletionView, type PassResult,
} from "./workspaceDeletion";
import { resendSendOptions } from "@/lib/email/resendSend";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const db = prisma as unknown as Db;

/** Audit tables refuse deletes unless the transaction marks itself as an erase (migration 20261208020000). */
const AUDIT_TABLES = new Set(["AuditEvent", "AuditSeal", "SecureAuditRecord", "ChangeTicketRecord", "DeployRelease"]);
const LEASE_MS = 10 * 60_000;
const OPEN = ["scheduled", "deleting"];

function origin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

async function send(to: string[], mail: { subject: string; text: string }, attachment?: { filename: string; content: string }): Promise<void> {
  if (!process.env.RESEND_API_KEY || !to.length) return;
  const resend = new Resend(process.env.RESEND_API_KEY);
  for (const address of to) {
    try {
      await resend.emails.send({
        from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to: address, subject: mail.subject, text: mail.text,
        ...(attachment ? { attachments: [{ filename: attachment.filename, content: Buffer.from(attachment.content).toString("base64") }] } : {}),
      }, resendSendOptions());
    } catch { /* best-effort */ }
  }
}

async function ownerEmails(organizationId: string): Promise<string[]> {
  const owners = await db.orgMembership.findMany({ where: { organizationId, role: "owner", acceptedAt: { not: null } }, select: { userId: true }, take: 50 });
  const users = await db.user.findMany({ where: { id: { in: owners.map((o: { userId: string }) => o.userId) }, emailVerifiedAt: { not: null } }, select: { email: true }, take: 50 });
  return [...new Set<string>(users.map((u: { email: string | null }) => u.email).filter(Boolean))];
}

async function openRow(organizationId: string) {
  return db.workspaceDeletion.findFirst({ where: { workspaceId: organizationId, status: { in: OPEN } }, orderBy: { requestedAt: "desc" } });
}

export async function readDeletion(organizationId: string): Promise<DeletionView> {
  return deletionView(await openRow(organizationId));
}

export type ScheduleResult = { ok: true; view: DeletionView } | { ok: false; error: DeletionRefusal };

export async function scheduleDeletion(input: { organizationId: string; role: string; userId: string; email: string; confirm: string; now?: Date }): Promise<ScheduleResult> {
  const now = input.now ?? new Date();
  const [open, holds, plan] = await Promise.all([
    openRow(input.organizationId),
    db.auditLegalHold.count({ where: { organizationId: input.organizationId, releasedAt: null } }),
    db.tenantBillingPlan.findUnique({ where: { organizationId: input.organizationId }, select: { status: true, stripeSubscriptionId: true, cancelAtPeriodEnd: true } }).catch(() => "unreadable" as const),
  ]);
  const refusal = deletionRefusal({
    role: input.role, organizationId: input.organizationId, personalWorkspaceId: String(deriveWorkspaceIdFromEmail(input.email)),
    confirm: input.confirm, activeLegalHolds: holds, plan, open: Boolean(open),
  });
  if (refusal) return { ok: false, error: refusal };
  const names = await readWorkspaceNames([input.organizationId]);
  const workspaceName = names.get(input.organizationId) ?? null;
  const notify = [...new Set([input.email, ...(await ownerEmails(input.organizationId).catch(() => []))])];
  const at = scheduledFor(now);
  const row = await db.workspaceDeletion.create({ data: {
    workspaceId: input.organizationId, workspaceName, requestedBy: input.userId, requestedEmail: input.email, notifyEmails: notify, requestedAt: now, scheduledFor: at, status: "scheduled",
  } });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId, kind: "workspace.deletion_scheduled", subjectKind: "workspace", subjectId: input.organizationId,
    summary: `Workspace deletion scheduled for ${at.toISOString()} (can be cancelled until then)`, actorUserId: input.userId, detailJson: { deletionId: row.id, scheduledFor: at.toISOString() },
  }).catch(() => false);
  await send(notify, scheduledEmail({ workspaceName: workspaceDisplayLabel(input.organizationId, names), workspaceId: input.organizationId, by: input.email, at, link: `${origin()}/control/settings?section=security#workspace-deletion` }));
  return { ok: true, view: deletionView(row) };
}

export async function cancelDeletion(input: { organizationId: string; role: string; userId: string; now?: Date }): Promise<{ ok: true } | { ok: false; error: "owner_required" | "nothing_to_cancel" | "already_started" }> {
  if (input.role !== "owner") return { ok: false, error: "owner_required" };
  const row = await openRow(input.organizationId);
  if (!row) return { ok: false, error: "nothing_to_cancel" };
  const now = input.now ?? new Date();
  const r = await db.workspaceDeletion.updateMany({ where: { id: row.id, status: "scheduled" }, data: { status: "cancelled", cancelledAt: now, cancelledBy: input.userId } });
  if (r.count !== 1) return { ok: false, error: "already_started" };
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId, kind: "workspace.deletion_cancelled", subjectKind: "workspace", subjectId: input.organizationId,
    summary: "Workspace deletion was cancelled", actorUserId: input.userId, detailJson: { deletionId: row.id },
  }).catch(() => false);
  return { ok: true };
}

/** Shared workspaces this person is the only owner of while others are still members. */
async function soleOwnerOf(userId: string, personalWorkspaceId: string): Promise<string[]> {
  const owned = await db.orgMembership.findMany({ where: { userId, role: "owner", acceptedAt: { not: null } }, select: { organizationId: true }, take: 200 });
  const orgs = owned.map((m: { organizationId: string }) => m.organizationId).filter((o: string) => o !== personalWorkspaceId);
  if (!orgs.length) return [];
  const all = await db.orgMembership.findMany({ where: { organizationId: { in: orgs }, acceptedAt: { not: null } }, select: { organizationId: true, userId: true, role: true }, take: 5000 });
  return soleOwnedSharedWorkspaces(all, userId, personalWorkspaceId);
}

export type AccountScheduleResult = { ok: true; view: DeletionView } | { ok: false; error: AccountRefusal; workspaces?: string[] };

/** "Delete my account": schedules the personal workspace's deletion with the account attached. */
export async function scheduleAccountDeletion(input: { userId: string; email: string; confirm: string; now?: Date }): Promise<AccountScheduleResult> {
  const now = input.now ?? new Date();
  const personal = String(deriveWorkspaceIdFromEmail(input.email));
  const [open, holds, plan, sole] = await Promise.all([
    db.workspaceDeletion.findFirst({ where: { OR: [{ workspaceId: personal }, { accountUserId: input.userId }], status: { in: OPEN } } }),
    db.auditLegalHold.count({ where: { organizationId: personal, releasedAt: null } }),
    db.tenantBillingPlan.findUnique({ where: { organizationId: personal }, select: { status: true, stripeSubscriptionId: true, cancelAtPeriodEnd: true } }).catch(() => "unreadable" as const),
    soleOwnerOf(input.userId, personal),
  ]);
  const refusal = accountDeletionRefusal({
    email: input.email, confirm: input.confirm, open: Boolean(open), soleOwnerOf: sole, activeLegalHolds: holds,
    planStillBills: plan === "unreadable" ? "unreadable" : planStillBills(plan),
  });
  if (refusal) return { ok: false, error: refusal, ...(refusal === "sole_owner" ? { workspaces: sole } : {}) };
  const at = scheduledFor(now);
  const row = await db.workspaceDeletion.create({ data: {
    workspaceId: personal, workspaceName: null, requestedBy: input.userId, requestedEmail: input.email, accountUserId: input.userId,
    notifyEmails: [input.email], requestedAt: now, scheduledFor: at, status: "scheduled",
  } });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: personal, kind: "account.deletion_scheduled", subjectKind: "user", subjectId: input.userId,
    summary: `Account deletion scheduled for ${at.toISOString()} (can be cancelled until then)`, actorUserId: input.userId, detailJson: { deletionId: row.id, scheduledFor: at.toISOString() },
  }).catch(() => false);
  await send([input.email], accountScheduledEmail({ email: input.email, at, link: `${origin()}/control/settings?section=security#account-deletion` }));
  return { ok: true, view: deletionView(row) };
}

export async function readAccountDeletion(userId: string): Promise<DeletionView> {
  return deletionView(await db.workspaceDeletion.findFirst({ where: { accountUserId: userId, status: { in: OPEN } }, orderBy: { requestedAt: "desc" } }));
}

export async function cancelAccountDeletion(input: { userId: string; now?: Date }): Promise<{ ok: true } | { ok: false; error: "nothing_to_cancel" | "already_started" }> {
  const row = await db.workspaceDeletion.findFirst({ where: { accountUserId: input.userId, status: { in: OPEN } }, orderBy: { requestedAt: "desc" } });
  if (!row) return { ok: false, error: "nothing_to_cancel" };
  const now = input.now ?? new Date();
  const r = await db.workspaceDeletion.updateMany({ where: { id: row.id, status: "scheduled" }, data: { status: "cancelled", cancelledAt: now, cancelledBy: input.userId } });
  if (r.count !== 1) return { ok: false, error: "already_started" };
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: row.workspaceId, kind: "account.deletion_cancelled", subjectKind: "user", subjectId: input.userId,
    summary: "Account deletion was cancelled", actorUserId: input.userId, detailJson: { deletionId: row.id },
  }).catch(() => false);
  return { ok: true };
}

/** After the personal workspace: the person's own rows elsewhere, then the sign-in account. */
export async function deleteAccountRows(
  userId: string,
  remove: (table: string, userId: string) => Promise<number> = async (table, id) => (await db[delegate(table)].deleteMany({ where: { userId: id } })).count,
  removeUser: (userId: string) => Promise<number> = async (id) => (await db.user.deleteMany({ where: { id } })).count,
): Promise<{ removed: Record<string, number>; failed: Record<string, string> }> {
  const removed: Record<string, number> = {};
  const failed: Record<string, string> = {};
  for (const table of ACCOUNT_USER_TABLES) {
    try {
      const n = await remove(table, userId);
      if (n > 0) removed[accountKey(table)] = n;
    } catch (e) {
      const code = (e as { code?: unknown })?.code;
      failed[accountKey(table)] = typeof code === "string" ? code : "delete_failed";
    }
  }
  // The account goes only when everything before it went: a half-removed person can still sign in and ask again.
  if (Object.keys(failed).length === 0) {
    try {
      const n = await removeUser(userId);
      if (n > 0) removed[accountKey("User")] = n;
    } catch (e) {
      const code = (e as { code?: unknown })?.code;
      failed[accountKey("User")] = typeof code === "string" ? code : "delete_failed";
    }
  } else {
    failed[accountKey("User")] = "waiting_for_other_rows";
  }
  return { removed, failed };
}

function delegate(table: string): string {
  return table.charAt(0).toLowerCase() + table.slice(1);
}

async function deleteTable(table: string, organizationId: string): Promise<number> {
  const name = delegate(table);
  if (!AUDIT_TABLES.has(table)) return (await db[name].deleteMany({ where: { organizationId } })).count;
  return db.$transaction(async (tx: Db) => {
    await tx.$executeRaw`SELECT set_config('v19.audit_erase', 'on', true)`;
    return (await tx[name].deleteMany({ where: { organizationId } })).count;
  }, { timeout: 120_000 });
}

/** One pass over every workspace table; stops early (partial) when the deadline passes. */
export async function deletionPass(organizationId: string, deadline: number, tables: readonly string[] = WORKSPACE_DATA_TABLES, remove = deleteTable): Promise<PassResult> {
  const removed: Record<string, number> = {};
  const failed: Record<string, string> = {};
  for (const table of tables) {
    if (Date.now() > deadline) return { removed, failed, partial: true };
    try {
      const n = await remove(table, organizationId);
      if (n > 0) removed[table] = n;
    } catch (e) {
      const code = (e as { code?: unknown })?.code;
      failed[table] = typeof code === "string" ? code : "delete_failed";
    }
  }
  return { removed, failed, partial: false };
}

async function finish(row: Db, status: "completed" | "incomplete", removed: Record<string, number>, failed: Record<string, string>, now: Date): Promise<void> {
  const receipt = buildReceipt({
    workspaceId: row.workspaceId, workspaceName: row.workspaceName, requestedEmail: row.requestedEmail, requestedAt: row.requestedAt, scheduledFor: row.scheduledFor,
    startedAt: row.startedAt ?? now, finishedAt: now, status, removed, failed, account: Boolean(row.accountUserId),
  });
  const digest = receiptDigest(receipt);
  const signature = signReceiptDigest(digest, process.env.AUDIT_SIGNING_KEY);
  await db.workspaceDeletion.update({ where: { id: row.id }, data: { status, finishedAt: now, leaseUntil: null, removed, failed, receipt, receiptDigest: digest, receiptSignature: signature } });
  await send(row.notifyEmails ?? [], receiptEmail(receipt, digest, signature), { filename: `v19-deletion-receipt-${row.workspaceId}.json`, content: JSON.stringify({ receipt, digest, signature }, null, 2) });
  if (status === "incomplete") {
    const founders = (process.env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    await send(founders, { subject: `Workspace deletion incomplete: ${row.workspaceId}`, text: `Some tables could not be cleared for workspace ${row.workspaceId}:\n${Object.entries(failed).map(([t, r]) => `  ${t}: ${r}`).join("\n")}\n\nFinish it by hand and tell the owners (${(row.notifyEmails ?? []).join(", ")}).` });
  }
}

/** Called by the hourly seal-audit job with the time it has left. Never throws. */
export async function runDueDeletions(budgetMs: number, now: Date = new Date()): Promise<{ started: number; completed: number; incomplete: number; blocked: number; continuing: number }> {
  const deadline = Date.now() + Math.max(0, budgetMs);
  const out = { started: 0, completed: 0, incomplete: 0, blocked: 0, continuing: 0 };
  try {
    const due = await db.workspaceDeletion.findMany({ where: { status: "scheduled", scheduledFor: { lte: now } }, take: 20, orderBy: { scheduledFor: "asc" } });
    for (const row of due) {
      // A legal hold placed during the grace period stops the deletion; the owners are told.
      const holds = await db.auditLegalHold.count({ where: { organizationId: row.workspaceId, releasedAt: null } }).catch(() => 1);
      if (holds > 0) {
        const r = await db.workspaceDeletion.updateMany({ where: { id: row.id, status: "scheduled" }, data: { status: "cancelled", cancelledAt: now, cancelledBy: "legal_hold" } });
        if (r.count === 1) { out.blocked++; await send(row.notifyEmails ?? [], { subject: "Workspace deletion stopped by a legal hold", text: `The deletion of workspace ${row.workspaceName ?? row.workspaceId} did not run because a legal hold is active on its audit log. Release the hold and ask again if the workspace should still be deleted.\n\nSent by V19.` }); }
        continue;
      }
      // An account deletion never leaves a shared workspace without an owner: re-checked at the deadline.
      if (row.accountUserId) {
        const sole = await soleOwnerOf(row.accountUserId, row.workspaceId).catch(() => ["unreadable"]);
        if (sole.length > 0) {
          const c = await db.workspaceDeletion.updateMany({ where: { id: row.id, status: "scheduled" }, data: { status: "cancelled", cancelledAt: now, cancelledBy: "sole_owner" } });
          if (c.count === 1) { out.blocked++; await send(row.notifyEmails ?? [], { subject: "Your V19 account was not deleted", text: "Deleting your account did not run because you are now the only owner of a shared workspace that still has other members. Make someone else an owner, or delete that workspace, then ask again.\n\nSent by V19." }); }
          continue;
        }
      }
      const r = await db.workspaceDeletion.updateMany({ where: { id: row.id, status: "scheduled" }, data: { status: "deleting", startedAt: now } });
      if (r.count === 1) out.started++;
    }
    const working = await db.workspaceDeletion.findMany({ where: { status: "deleting", OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] }, take: 20, orderBy: { startedAt: "asc" } });
    for (const row of working) {
      if (Date.now() > deadline) break;
      const claimed = await db.workspaceDeletion.updateMany({ where: { id: row.id, status: "deleting", OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] }, data: { leaseUntil: new Date(now.getTime() + LEASE_MS) } });
      if (claimed.count !== 1) continue;
      let removed: Record<string, number> = (row.removed as Record<string, number> | null) ?? {};
      let passes: number = row.passes ?? 0;
      let outcome: "continue" | "completed" | "incomplete" = "continue";
      let failed: Record<string, string> = {};
      while (outcome === "continue" && Date.now() <= deadline) {
        const pass = await deletionPass(row.workspaceId, deadline);
        removed = addCounts(removed, pass.removed);
        failed = pass.failed;
        if (!pass.partial) passes++;
        outcome = afterPass(pass, passes);
        await db.workspaceDeletion.update({ where: { id: row.id }, data: { removed, failed, passes } });
      }
      if (outcome === "continue") {
        out.continuing++;
        await db.workspaceDeletion.update({ where: { id: row.id }, data: { leaseUntil: null } }).catch(() => undefined);
        continue;
      }
      if (row.accountUserId && outcome === "completed") {
        const acct = await deleteAccountRows(row.accountUserId).catch(() => ({ removed: {}, failed: { [accountKey("User")]: "delete_failed" } }));
        removed = addCounts(removed, acct.removed);
        failed = acct.failed;
        if (Object.keys(acct.failed).length > 0) outcome = "incomplete";
      } else if (row.accountUserId) {
        failed = { ...failed, [accountKey("User")]: "waiting_for_workspace" };
      }
      await finish({ ...row, startedAt: row.startedAt ?? now }, outcome, removed, failed, new Date());
      if (outcome === "completed") out.completed++; else out.incomplete++;
    }
  } catch { /* the next hourly run picks it up */ }
  return out;
}
