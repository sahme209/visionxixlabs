/**
 * Self-serve workspace deletion with a receipt (data security round 4). Pure rules; the database,
 * email and signing live in workspaceDeletionServer.ts.
 *
 * An owner schedules it by typing the workspace ID. Nothing is removed for 7 days and any owner can
 * cancel in that time. Then the hourly job removes every row in every workspace table
 * (WORKSPACE_DATA_TABLES), in passes until a pass finds nothing left, and emails a receipt: how many
 * rows left each table, never their content, with a SHA-256 digest and, when AUDIT_SIGNING_KEY is
 * set, an HMAC signature. Anything that could not be removed is named in the receipt ("incomplete"),
 * never hidden.
 */
import { createHash, createHmac } from "node:crypto";
import { ACCOUNT_KEPT } from "./accountDeletion";

export const DELETION_GRACE_DAYS = 7;
/** A run gives up after this many passes that still left rows behind. */
export const DELETION_MAX_PASSES = 12;
export const RECEIPT_SCHEMA = "v19-workspace-deletion-receipt/1";

export type DeletionStatus = "scheduled" | "cancelled" | "deleting" | "completed" | "incomplete";

export type DeletionRefusal =
  | "owner_required"
  | "personal_workspace"
  | "confirm_mismatch"
  | "legal_hold_active"
  | "cancel_plan_first"
  | "already_scheduled"
  | "plan_unreadable";

export interface RequestFacts {
  /** Membership role (never a time-limited elevation). */
  role: string;
  organizationId: string;
  personalWorkspaceId: string;
  /** What the person typed. */
  confirm: string;
  activeLegalHolds: number;
  /** TenantBillingPlan row, null when there is none; "unreadable" when the lookup failed. */
  plan: { status: string; stripeSubscriptionId: string | null; cancelAtPeriodEnd: boolean } | null | "unreadable";
  /** An open (scheduled or deleting) request already exists. */
  open: boolean;
}

/** A paid plan that will bill again: it must be cancelled first, so deleting never leaves a charge running. */
export function planStillBills(plan: Exclude<RequestFacts["plan"], "unreadable">): boolean {
  if (!plan || !plan.stripeSubscriptionId || plan.cancelAtPeriodEnd) return false;
  return plan.status === "active" || plan.status === "trialing" || plan.status === "past_due";
}

/** Why this request can't be scheduled, or null when it can. Checked in this order. */
export function deletionRefusal(f: RequestFacts): DeletionRefusal | null {
  if (f.role !== "owner") return "owner_required";
  if (f.organizationId === f.personalWorkspaceId) return "personal_workspace";
  if (f.confirm.trim() !== f.organizationId) return "confirm_mismatch";
  if (f.open) return "already_scheduled";
  if (f.activeLegalHolds > 0) return "legal_hold_active";
  if (f.plan === "unreadable") return "plan_unreadable";
  if (planStillBills(f.plan)) return "cancel_plan_first";
  return null;
}

export const REFUSAL_TEXT: Record<DeletionRefusal, string> = {
  owner_required: "Only a workspace owner can delete the workspace.",
  personal_workspace: "Your personal workspace is deleted together with your account. Use Delete my account below.",
  confirm_mismatch: "Type the workspace ID exactly as shown to confirm.",
  legal_hold_active: "A legal hold is active on this workspace's audit log. Release it in Audit & security first.",
  cancel_plan_first: "This workspace has a paid plan that will bill again. Cancel it in Usage & billing first.",
  already_scheduled: "Deletion is already scheduled.",
  plan_unreadable: "V19 couldn't check the plan for this workspace just now. Try again in a minute.",
};

export function scheduledFor(now: Date): Date {
  return new Date(now.getTime() + DELETION_GRACE_DAYS * 86_400_000);
}

/** Cancelling is possible while the request is still waiting. */
export function canCancel(row: { status: string }): boolean {
  return row.status === "scheduled";
}

export interface PassResult {
  /** Rows removed per table in this pass (tables with 0 left out). */
  removed: Record<string, number>;
  /** Tables whose delete failed in this pass, with a short reason (no data). */
  failed: Record<string, string>;
  /** The pass stopped early for time; the rest of the tables wait for the next run. */
  partial: boolean;
}

/** What happens after a pass: keep going, finished cleanly, or finished with rows left behind. */
export function afterPass(pass: PassResult, passesSoFar: number): "continue" | "completed" | "incomplete" {
  if (pass.partial) return "continue";
  const removedAny = Object.values(pass.removed).some((n) => n > 0);
  const failedAny = Object.keys(pass.failed).length > 0;
  if (!removedAny && !failedAny) return "completed";
  if (passesSoFar >= DELETION_MAX_PASSES) return "incomplete";
  // A failure with no progress means another pass won't help (an order problem resolves itself as rows go).
  if (failedAny && !removedAny) return "incomplete";
  return "continue";
}

export function addCounts(total: Record<string, number>, more: Record<string, number>): Record<string, number> {
  const out = { ...total };
  for (const [t, n] of Object.entries(more)) if (n > 0) out[t] = (out[t] ?? 0) + n;
  return out;
}

export interface DeletionReceipt {
  schema: typeof RECEIPT_SCHEMA;
  workspaceId: string;
  workspaceName: string | null;
  requestedBy: string;
  requestedAt: string;
  scheduledFor: string;
  startedAt: string;
  finishedAt: string;
  status: "completed" | "incomplete";
  /** True when this deletion also removed the person's own sign-in account (round 6). */
  account: boolean;
  totalRows: number;
  tables: Array<{ table: string; rows: number }>;
  notRemoved: Array<{ table: string; reason: string }>;
  kept: string[];
}

export function buildReceipt(input: {
  workspaceId: string; workspaceName: string | null; requestedEmail: string; requestedAt: Date; scheduledFor: Date; startedAt: Date; finishedAt: Date;
  status: "completed" | "incomplete"; removed: Record<string, number>; failed: Record<string, string>; account?: boolean;
}): DeletionReceipt {
  const account = input.account === true;
  const tables = Object.entries(input.removed).filter(([, n]) => n > 0).map(([table, rows]) => ({ table, rows })).sort((a, b) => a.table.localeCompare(b.table));
  return {
    schema: RECEIPT_SCHEMA,
    workspaceId: input.workspaceId,
    workspaceName: input.workspaceName,
    requestedBy: input.requestedEmail,
    requestedAt: input.requestedAt.toISOString(),
    scheduledFor: input.scheduledFor.toISOString(),
    startedAt: input.startedAt.toISOString(),
    finishedAt: input.finishedAt.toISOString(),
    status: input.status,
    account,
    totalRows: tables.reduce((s, t) => s + t.rows, 0),
    tables,
    notRemoved: input.status === "incomplete" ? Object.entries(input.failed).map(([table, reason]) => ({ table, reason })).sort((a, b) => a.table.localeCompare(b.table)) : [],
    kept: [
      "This receipt (workspace ID, name, who asked, when, row counts per table; no workspace content).",
      ...(account ? ACCOUNT_KEPT : ["People's own sign-in accounts, which may belong to other workspaces."]),
      "Invoices and payment records held by Stripe.",
      "Database backups, which expire on the provider's schedule.",
    ],
  };
}

/** Canonical JSON: keys sorted at every level, so the digest is the same wherever it's computed. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

export function receiptDigest(r: DeletionReceipt): string {
  return createHash("sha256").update(canonicalJson(r)).digest("hex");
}

/** HMAC-SHA256 of the digest with AUDIT_SIGNING_KEY; null when no key of at least 32 characters is set. */
export function signReceiptDigest(digest: string, key: string | null | undefined): string | null {
  const k = key?.trim();
  if (!k || k.length < 32) return null;
  return createHmac("sha256", k).update(`v19-workspace-deletion:${digest}`).digest("hex");
}

export function receiptEmail(r: DeletionReceipt, digest: string, signature: string | null): { subject: string; text: string } {
  const name = r.workspaceName ?? r.workspaceId;
  const lines = [
    r.account
      ? (r.status === "completed" ? `V19 deleted your account, your personal workspace "${name}" and its data. You can no longer sign in with ${r.requestedBy}.` : `V19 deleted most of your account and personal workspace "${name}", but some rows could not be removed. V19 has been told and will finish it by hand.`)
      : (r.status === "completed" ? `V19 deleted the workspace "${name}" and its data.` : `V19 deleted most of the workspace "${name}", but some rows could not be removed. V19 has been told and will finish it by hand.`),
    "",
    `Workspace ID: ${r.workspaceId}`,
    `Asked for by: ${r.requestedBy} on ${r.requestedAt}`,
    `Deleted: ${r.startedAt} to ${r.finishedAt}`,
    `Rows removed: ${r.totalRows} from ${r.tables.length} tables`,
    ...(r.notRemoved.length ? ["", "Not removed yet:", ...r.notRemoved.map((n) => `  ${n.table}`)] : []),
    "",
    "Still kept:",
    ...r.kept.map((k) => `  - ${k}`),
    "",
    `Receipt digest (SHA-256): ${digest}`,
    signature ? `Signature (HMAC-SHA256, V19 audit key): ${signature}` : "Signature: not signed (V19's audit signing key was not set).",
    "",
    "The full receipt is attached as JSON. To have V19 confirm it, reply to this email or use visionxixlabs.com/contact?topic=security.",
    "",
    "Sent by V19.",
  ];
  const what = r.account ? "your V19 account" : name;
  return { subject: r.status === "completed" ? `Deleted: ${what} (V19 receipt)` : `Mostly deleted: ${what} (V19 receipt)`, text: lines.join("\n") };
}

export function scheduledEmail(input: { workspaceName: string; workspaceId: string; by: string; at: Date; link: string }): { subject: string; text: string } {
  return {
    subject: `${input.workspaceName} will be deleted on ${input.at.toISOString().slice(0, 10)}`,
    text: [
      `${input.by} asked V19 to delete the workspace "${input.workspaceName}" (${input.workspaceId}) and all of its data.`,
      "",
      `Nothing is removed until ${input.at.toUTCString()}. Any owner can cancel before then:`,
      input.link,
      "",
      "After that, the data is removed and every owner gets a receipt.",
      "",
      "Sent by V19.",
    ].join("\n"),
  };
}

/** What Settings shows. */
export interface DeletionView {
  status: DeletionStatus | "none";
  /** The open request also deletes the requester's account. */
  account: boolean;
  scheduledFor: string | null;
  requestedBy: string | null;
  canCancel: boolean;
}

export function deletionView(row: { status: string; scheduledFor: Date; requestedEmail: string; accountUserId?: string | null } | null): DeletionView {
  if (!row || row.status === "cancelled") return { status: "none", account: false, scheduledFor: null, requestedBy: null, canCancel: false };
  return { status: row.status as DeletionStatus, account: Boolean(row.accountUserId), scheduledFor: row.scheduledFor.toISOString(), requestedBy: row.requestedEmail, canCancel: canCancel(row) };
}
