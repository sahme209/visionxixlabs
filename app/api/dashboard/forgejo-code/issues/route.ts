/**
 * POST /api/dashboard/forgejo-code/issues
 *   { action: "open", repository, title, body, labels }
 *   { action: "comment", repository, number, body, state? }   state "open" | "closed" also reopens or closes
 *   { action: "labels", repository, number, labels }          replaces the issue's labels
 *   { action: "assignees", repository, number, assignees }    replaces the issue's assignees (logins)
 *   { action: "milestone", repository, number, milestoneId }  sets the milestone; 0 removes it
 *   { action: "move", repository, number, column }            moves it on the board (todo | in_progress | in_review | done)
 *   "open" also takes optional assignees and milestoneId.
 *
 * Issues on a V19 Code repository, changed from V19 with its token and the
 * user's name, and recorded in the audit trail. Any workspace member.
 */

import type { NextRequest } from "next/server";
import { commentOnIssueFromV19, moveIssueOnBoardFromV19, openIssueFromV19, setIssueAssigneesFromV19, setIssueLabelsFromV19, setIssueMilestoneFromV19 } from "@/lib/integrations/forgejo/forgejoIssues";
import { BOARD_COLUMNS } from "@/lib/integrations/forgejo/issueBoard";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

function labelNames(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) return null;
  const names = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0 && item.length <= 255).map((item) => item.trim());
  return names.length === value.length ? [...new Set(names)] : null;
}

function logins(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10) return null;
  const names = value.filter((item): item is string => typeof item === "string" && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/.test(item));
  return names.length === value.length ? [...new Set(names)] : null;
}

const milestoneOf = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 2 ** 53 ? value : null);

export async function POST(req: NextRequest) {
  const peek = await req.clone().json().catch(() => null) as { action?: unknown } | null;
  const action = peek?.action;
  if (action !== "open" && action !== "comment" && action !== "labels" && action !== "assignees" && action !== "milestone" && action !== "move") return reply(400, { ok: false, error: "invalid_payload" });
  const read = await readAction(req, "member", action !== "open");
  if (!read.ok) return read.response;
  const { ctx, userName, repository, number, body } = read.value;
  const who = { organizationId: ctx.organizationId, userId: String(ctx.userId), repository };
  try {
    if (action === "open") {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const text = typeof body.body === "string" ? body.body : "";
      const labels = labelNames(body.labels);
      const assignees = logins(body.assignees);
      const milestoneId = body.milestoneId === undefined || body.milestoneId === null ? 0 : milestoneOf(body.milestoneId);
      if (title.length < 1 || title.length > 255 || text.length > 60_000 || !labels || !assignees || milestoneId === null) return reply(400, { ok: false, error: "invalid_payload" });
      const result = await openIssueFromV19({ ...who, userName, title, body: text, labels, assignees, milestoneId: milestoneId || null });
      if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
      return reply(200, { ok: true, data: { number: result.number } });
    }
    if (action === "comment") {
      const text = typeof body.body === "string" ? body.body : "";
      const state = body.state === "open" || body.state === "closed" ? body.state : undefined;
      if (body.state !== undefined && !state) return reply(400, { ok: false, error: "invalid_payload" });
      if (text.length > 20_000 || (!text.trim() && !state)) return reply(400, { ok: false, error: "invalid_payload" });
      const result = await commentOnIssueFromV19({ ...who, userName, number, body: text, state });
      if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
      return reply(200, { ok: true });
    }
    if (action === "assignees") {
      const assignees = logins(body.assignees);
      if (!assignees) return reply(400, { ok: false, error: "invalid_payload" });
      const result = await setIssueAssigneesFromV19({ ...who, number, assignees });
      if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
      return reply(200, { ok: true, data: { assignees: result.assignees } });
    }
    if (action === "move") {
      const column = BOARD_COLUMNS.find((row) => row.id === body.column)?.id;
      if (!column) return reply(400, { ok: false, error: "invalid_payload" });
      const result = await moveIssueOnBoardFromV19({ ...who, userName, number, column });
      if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
      return reply(200, { ok: true });
    }
    if (action === "milestone") {
      const milestoneId = milestoneOf(body.milestoneId);
      if (milestoneId === null) return reply(400, { ok: false, error: "invalid_payload" });
      const result = await setIssueMilestoneFromV19({ ...who, number, milestoneId });
      if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
      return reply(200, { ok: true });
    }
    const labels = labelNames(body.labels);
    if (!labels) return reply(400, { ok: false, error: "invalid_payload" });
    const result = await setIssueLabelsFromV19({ ...who, number, labels });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
