/**
 * POST /api/dashboard/forgejo-code/issues
 *   { action: "open", repository, title, body, labels }
 *   { action: "comment", repository, number, body, state? }   state "open" | "closed" also reopens or closes
 *   { action: "labels", repository, number, labels }          replaces the issue's labels
 *
 * Issues on a V19 Code repository, changed from V19 with its token and the
 * user's name, and recorded in the audit trail. Any workspace member.
 */

import type { NextRequest } from "next/server";
import { commentOnIssueFromV19, openIssueFromV19, setIssueLabelsFromV19 } from "@/lib/integrations/forgejo/forgejoIssues";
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

export async function POST(req: NextRequest) {
  const peek = await req.clone().json().catch(() => null) as { action?: unknown } | null;
  const action = peek?.action;
  if (action !== "open" && action !== "comment" && action !== "labels") return reply(400, { ok: false, error: "invalid_payload" });
  const read = await readAction(req, "member", action !== "open");
  if (!read.ok) return read.response;
  const { ctx, userName, repository, number, body } = read.value;
  const who = { organizationId: ctx.organizationId, userId: String(ctx.userId), repository };
  try {
    if (action === "open") {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const text = typeof body.body === "string" ? body.body : "";
      const labels = labelNames(body.labels);
      if (title.length < 1 || title.length > 255 || text.length > 60_000 || !labels) return reply(400, { ok: false, error: "invalid_payload" });
      const result = await openIssueFromV19({ ...who, userName, title, body: text, labels });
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
    const labels = labelNames(body.labels);
    if (!labels) return reply(400, { ok: false, error: "invalid_payload" });
    const result = await setIssueLabelsFromV19({ ...who, number, labels });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
