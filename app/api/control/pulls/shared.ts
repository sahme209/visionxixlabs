import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";

/** Shared for the GitHub pull request routes V19's own screens use. Session auth; never returns a token. */

export const reply = (status: number, data: object) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const segment = /^[A-Za-z0-9_.-]{1,100}$/;

export const ERROR_STATUS: Record<string, number> = {
  github_not_connected: 409,
  repository_not_registered: 404,
  pull_request_not_found: 404,
  pull_request_closed: 409,
  pull_request_is_draft: 409,
  head_changed: 409,
  merge_check_not_passing: 409,
  merge_refused: 409,
  no_rule_applies: 409,
  governance_enrolled: 409,
  action_outcome_unknown: 502,
  github_auth_failed: 502,
  github_status_write_denied: 502,
  github_api_failed: 502,
};

export async function member() {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId || ctx.roles.length === 0) return null;
  return { organizationId: String(ctx.organizationId), userId: String(ctx.userId), canApply: ctx.roles.some((role) => hasPermission(role as OrgRole, "actions:apply")) };
}

export function target(params: { owner: string; repo: string; number: string }): { owner: string; name: string; number: number } | null {
  const number = Number(params.number);
  if (!segment.test(params.owner) || !segment.test(params.repo) || !Number.isSafeInteger(number) || number < 1) return null;
  return { owner: params.owner, name: params.repo, number };
}
