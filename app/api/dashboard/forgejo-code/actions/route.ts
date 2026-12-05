/**
 * POST /api/dashboard/forgejo-code/actions { repository, workflow, ref, inputs? }
 *   Runs a workflow (one with `on: workflow_dispatch`) on a branch. Needs a
 *   role that can apply changes; audited as forgejo.workflow_dispatched.
 *
 * GET /api/dashboard/forgejo-code/actions?repository=owner/name&job=N
 *   Downloads a job's raw log. Any workspace member.
 */

import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { dispatchWorkflowFromV19, readJobLogText } from "@/lib/integrations/forgejo/forgejoActions";
import { ERROR_STATUS, readAction, reply, REPOSITORY } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

const STATUS: Record<string, number> = { ...ERROR_STATUS, workflow_not_found: 404, log_not_found: 404, log_too_large: 413 };

export async function POST(req: NextRequest) {
  const read = await readAction(req, "apply", false);
  if (!read.ok) return read.response;
  const { ctx, userName, repository, body } = read.value;
  const workflow = typeof body.workflow === "string" ? body.workflow.trim() : "";
  const ref = typeof body.ref === "string" ? body.ref.trim() : "";
  const rawInputs = body.inputs === undefined ? {} : body.inputs;
  if (!workflow || workflow.length > 200 || !ref || ref.length > 255 || !rawInputs || typeof rawInputs !== "object" || Array.isArray(rawInputs)) return reply(400, { ok: false, error: "invalid_payload" });
  const entries = Object.entries(rawInputs as Record<string, unknown>);
  if (entries.length > 20 || entries.some(([key, value]) => !/^[A-Za-z0-9_-]{1,100}$/.test(key) || (typeof value !== "string" && typeof value !== "boolean" && typeof value !== "number"))) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await dispatchWorkflowFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), userName, repository, workflow, ref, inputs: Object.fromEntries(entries.map(([key, value]) => [key, String(value)])) });
    if (!result.ok) return reply(STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}

export async function GET(req: NextRequest) {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId || ctx.roles.length === 0) return reply(401, { ok: false, error: "auth_required" });
  const repository = (req.nextUrl.searchParams.get("repository") ?? "").trim();
  const job = Number(req.nextUrl.searchParams.get("job"));
  if (!REPOSITORY.test(repository) || !Number.isInteger(job) || job < 1) return reply(400, { ok: false, error: "invalid_payload" });
  const [owner, name] = repository.split("/");
  try {
    const result = await readJobLogText(ctx.organizationId, owner, name, job);
    if (!result.ok) return reply(STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return new NextResponse(result.text, { status: 200, headers: { "Cache-Control": "private, no-store", "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="${owner}-${name}-job-${job}.log"`, "X-Content-Type-Options": "nosniff" } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
