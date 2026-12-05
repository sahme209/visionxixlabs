/**
 * Access review campaigns (pure kernel, no I/O).
 *
 * An owner or admin opens a campaign: V19 snapshots every member's role, custom role, when they got it and
 * when they last did something, with a keep / revoke / investigate recommendation. Reviewers (owners and
 * admins) then keep, revoke or change each person's access. Nobody reviews their own access, and only an
 * owner can decide about an owner or give someone owner. Completing applies the revocations and role
 * changes, refuses to leave the workspace without an owner, and produces a certification report whose
 * SHA-256 digest is signed with V19's published key so an auditor can check it was not edited.
 */
import { createHash } from "node:crypto";
import { canonicalize } from "@/lib/releaseops/releaseEvidencePack";
import { isBuiltInRole, type BuiltInRole } from "./accessReviewShared";

export const ACCESS_REVIEW_REPORT_FORMAT = "v19.access-review-certification.v1";
export const CAMPAIGN_STATUSES = ["open", "completed", "cancelled"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
export const ITEM_DECISIONS = ["pending", "keep", "revoke", "change"] as const;
export type ItemDecision = (typeof ITEM_DECISIONS)[number];
export { BUILT_IN_ROLES, isBuiltInRole, accessReviewErrorText, type BuiltInRole } from "./accessReviewShared";

export type CampaignInputCheck =
  | { ok: true; name: string; dueAt: Date | null; unusedDays: number }
  | { ok: false; error: "name_required" | "invalid_due_date" | "invalid_unused_days" };

/** Validates a new campaign: a 3–120 character name, a due date in the next year, 7–365 unused days. */
export function checkCampaignInput(input: { name: unknown; dueAt?: unknown; unusedDays?: unknown }, now: Date): CampaignInputCheck {
  const name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ") : "";
  if (name.length < 3 || name.length > 120) return { ok: false, error: "name_required" };
  let dueAt: Date | null = null;
  if (input.dueAt !== undefined && input.dueAt !== null && input.dueAt !== "") {
    const d = typeof input.dueAt === "string" ? new Date(input.dueAt) : null;
    if (!d || Number.isNaN(d.getTime()) || d.getTime() <= now.getTime() || d.getTime() - now.getTime() > 366 * 86_400_000) return { ok: false, error: "invalid_due_date" };
    dueAt = d;
  }
  const unusedDays = input.unusedDays === undefined ? 90 : input.unusedDays;
  if (typeof unusedDays !== "number" || !Number.isInteger(unusedDays) || unusedDays < 7 || unusedDays > 365) return { ok: false, error: "invalid_unused_days" };
  return { ok: true, name, dueAt, unusedDays };
}

export interface ReviewItemLike { userId: string; role: string; decision: string; newRole?: string | null }
export interface Reviewer { userId: string; role: string | null }

export type ItemDecisionCheck =
  | { ok: true; decision: Exclude<ItemDecision, "pending">; newRole: BuiltInRole | null; note: string | null }
  | { ok: false; error: "campaign_not_open" | "self_review_refused" | "reviewer_not_admin" | "owner_decision_requires_owner" | "invalid_decision" | "invalid_new_role" | "note_required" };

/** Checks one reviewer decision. A revoke or change needs a short note so the report says why. */
export function checkItemDecision(campaignStatus: string, item: ReviewItemLike, reviewer: Reviewer, input: { decision: unknown; newRole?: unknown; note?: unknown }): ItemDecisionCheck {
  if (campaignStatus !== "open") return { ok: false, error: "campaign_not_open" };
  if (reviewer.role !== "owner" && reviewer.role !== "admin") return { ok: false, error: "reviewer_not_admin" };
  if (reviewer.userId === item.userId) return { ok: false, error: "self_review_refused" };
  const decision = input.decision;
  if (decision !== "keep" && decision !== "revoke" && decision !== "change") return { ok: false, error: "invalid_decision" };
  const note = typeof input.note === "string" && input.note.trim() ? input.note.trim().replace(/\s+/g, " ").slice(0, 500) : null;
  let newRole: BuiltInRole | null = null;
  if (decision === "change") {
    if (!isBuiltInRole(input.newRole) || input.newRole === item.role) return { ok: false, error: "invalid_new_role" };
    newRole = input.newRole;
  }
  if ((item.role === "owner" || newRole === "owner") && reviewer.role !== "owner") return { ok: false, error: "owner_decision_requires_owner" };
  if (decision !== "keep" && !note) return { ok: false, error: "note_required" };
  return { ok: true, decision, newRole, note };
}

export interface CampaignProgress { total: number; decided: number; pending: number; keep: number; revoke: number; change: number; percent: number }

export function campaignProgress(items: readonly Pick<ReviewItemLike, "decision">[]): CampaignProgress {
  const c = { keep: 0, revoke: 0, change: 0, pending: 0 };
  for (const i of items) {
    if (i.decision === "keep" || i.decision === "revoke" || i.decision === "change") c[i.decision]++;
    else c.pending++;
  }
  const total = items.length;
  const decided = total - c.pending;
  return { total, decided, ...c, percent: total === 0 ? 100 : Math.floor((decided * 100) / total) };
}

export type CompletionCheck = { ok: true } | { ok: false; error: "campaign_not_open" | "decisions_pending" | "would_remove_last_owner" | "reviewer_not_admin" };

/**
 * Whether a campaign can be completed: every item decided, and after applying revocations and role changes
 * the workspace still has at least one owner. `currentOwnerIds` is who owns the workspace now (people who
 * joined after the snapshot are not in the campaign and keep their access).
 */
export function checkCompletion(campaignStatus: string, items: readonly ReviewItemLike[], currentOwnerIds: readonly string[], completer: Reviewer): CompletionCheck {
  if (campaignStatus !== "open") return { ok: false, error: "campaign_not_open" };
  if (completer.role !== "owner" && completer.role !== "admin") return { ok: false, error: "reviewer_not_admin" };
  if (items.some((i) => i.decision === "pending")) return { ok: false, error: "decisions_pending" };
  const owners = new Set(currentOwnerIds);
  for (const i of items) {
    if (i.decision === "revoke") owners.delete(i.userId);
    else if (i.decision === "change") { if (i.newRole === "owner") owners.add(i.userId); else owners.delete(i.userId); }
  }
  if (owners.size === 0) return { ok: false, error: "would_remove_last_owner" };
  return { ok: true };
}

export interface ReportItem {
  userId: string; userLabel: string; role: string; customRoleId: string | null; grantedAt: string | null; lastActivityAt: string | null;
  recommendation: string; reason: string; decision: string; newRole: string | null; decidedByUserId: string | null; decidedAt: string | null; note: string | null; applyResult: string | null;
}

export interface CertificationReport {
  format: typeof ACCESS_REVIEW_REPORT_FORMAT;
  organizationId: string;
  campaign: { id: string; name: string; createdAt: string; createdByUserId: string; dueAt: string | null; unusedDays: number; completedAt: string; completedByUserId: string };
  totals: CampaignProgress & { followedRecommendation: number };
  items: ReportItem[];
}

/** Builds the report in a stable order (by user id) so the same decisions always give the same digest. */
export function buildCertificationReport(input: { organizationId: string; campaign: CertificationReport["campaign"]; items: readonly ReportItem[] }): CertificationReport {
  const items = [...input.items].sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
  const followedRecommendation = items.filter((i) => (i.recommendation === "keep" && i.decision === "keep") || (i.recommendation === "revoke" && i.decision === "revoke")).length;
  return { format: ACCESS_REVIEW_REPORT_FORMAT, organizationId: input.organizationId, campaign: input.campaign, totals: { ...campaignProgress(items), followedRecommendation }, items };
}

export function certificationDigest(report: CertificationReport): string {
  return createHash("sha256").update(canonicalize(report)).digest("hex");
}

/** CSV of the decisions; cells a spreadsheet would run as a formula are prefixed with an apostrophe. */
export function certificationCsv(report: CertificationReport): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["user_id", "user", "role", "custom_role_id", "granted_at", "last_activity_at", "recommendation", "reason", "decision", "new_role", "decided_by", "decided_at", "note", "result"];
  const rows = report.items.map((i) => [i.userId, i.userLabel, i.role, i.customRoleId, i.grantedAt, i.lastActivityAt, i.recommendation, i.reason, i.decision, i.newRole, i.decidedByUserId, i.decidedAt, i.note, i.applyResult].map(cell).join(","));
  return [head.join(","), ...rows].join("\n") + "\n";
}
