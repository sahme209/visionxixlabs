import { NextResponse, type NextRequest } from "next/server";
import { currentContext, type CurrentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";

/** Shared checks for the V19 Code action routes. Session-auth, same-origin, never returns the token. */

export const headers = { "Cache-Control": "private, no-store" };
export const reply = (status: number, data: object) => NextResponse.json(data, { status, headers });

export const REPOSITORY = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/;

export const ERROR_STATUS: Record<string, number> = {
  forgejo_not_connected: 409,
  repository_not_registered: 404,
  pull_request_not_found: 404,
  forgejo_not_found: 404,
  pull_request_closed: 409,
  head_changed: 409,
  merge_check_not_passing: 409,
  merge_style_not_allowed: 409,
  unsigned_commits: 409,
  server_cannot_sign: 409,
  has_conflicts: 409,
  already_open: 409,
  nothing_to_compare: 409,
  issue_not_found: 404,
  comment_not_found: 404,
  no_suggestion: 409,
  suggestion_outdated: 409,
  fork_branch: 409,
  file_not_editable: 409,
  nothing_to_change: 409,
  audit_unavailable: 503,
  branch_not_found: 404,
  branch_protected: 409,
  branch_exists: 409,
  default_branch: 409,
  branch_has_open_pull: 409,
  invalid_name: 422,
  invalid_ref: 422,
  ref_not_found: 404,
  tag_exists: 409,
  release_tag_unmerged: 409,
  release_tags_unverifiable: 503,
  release_exists: 409,
  release_not_found: 404,
  file_exists: 409,
  file_changed: 409,
  secret_in_change: 422,
  range_invalid: 422,
  suggestions_overlap: 409,
  milestone_not_found: 404,
  forgejo_conflict: 409,
  forgejo_write_denied: 403,
  forgejo_auth_failed: 502,
  forgejo_api_failed: 502,
  already_queued: 409,
  already_up_to_date: 409,
  needs_signed_update: 409,
  not_queued: 404,
  migration_pending: 503,
  nobody_to_ask: 409,
  reviewer_unknown: 422,
  too_many_reviewers: 422,
  reaction_unknown: 422,
  subject_invalid: 422,
  reactions_not_installed: 503,
  reactions_unavailable: 503,
  title_required: 422,
  title_too_long: 422,
  body_required: 422,
  body_too_long: 422,
  too_many_replies: 409,
  reply_not_found: 404,
  replies_not_installed: 503,
  replies_unavailable: 503,
};

export type ActionContext = { ctx: CurrentContext & { organizationId: string; userId: string }; userName: string; userEmail: string | null; canApply: boolean; repository: string; number: number; body: Record<string, unknown> };

export async function readAction(req: NextRequest, needs: "member" | "apply", withNumber = true): Promise<{ ok: true; value: ActionContext } | { ok: false; response: NextResponse }> {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId || ctx.roles.length === 0) return { ok: false, response: reply(401, { ok: false, error: "auth_required" }) };
  if (!isSameOriginRequest(req)) return { ok: false, response: reply(403, { ok: false, error: "invalid_request_origin" }) };
  if (needs === "apply" && !ctx.roles.some((role) => hasPermission(role as OrgRole, "actions:apply"))) return { ok: false, response: reply(403, { ok: false, error: "forbidden_role" }) };
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const repository = typeof body?.repository === "string" ? body.repository.trim() : "";
  const number = !withNumber ? 0 : typeof body?.number === "number" ? body.number : NaN;
  if (!body || !REPOSITORY.test(repository) || (withNumber && (!Number.isInteger(number) || number < 1))) return { ok: false, response: reply(400, { ok: false, error: "invalid_payload" }) };
  const userName = (ctx.displayName || ctx.email || "A V19 user").slice(0, 120);
  const userEmail = typeof ctx.email === "string" && /^[^\s@<>]{1,200}@[^\s@<>]{1,200}$/.test(ctx.email) ? ctx.email : null;
  const canApply = ctx.roles.some((role) => hasPermission(role as OrgRole, "actions:apply"));
  return { ok: true, value: { ctx: ctx as ActionContext["ctx"], userName, userEmail, canApply, repository, number, body } };
}
