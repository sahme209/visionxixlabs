/**
 * GET/POST /api/cron/v19-code-queue (every minute). Runs the V19 Code merge queue of every workspace
 * with pull requests waiting (merge queue entries and pull requests set to merge when ready): removes ones that were closed or pushed to, reads the checks on each
 * combined test, starts the next tests and merges the first one once its test passed
 * (lib/integrations/forgejo/mergeQueueServer.ts). Bearer CRON_SECRET; 503 when the secret is unset.
 * V19_CODE_QUEUE=off pauses it (nothing is taken out of the queue). One workspace failing never stops
 * the others.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { prisma } from "@/lib/db";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";
import { ACTIVE_STATES } from "@/lib/integrations/forgejo/mergeQueue";
import { runMergeQueues } from "@/lib/integrations/forgejo/mergeQueueServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export const GET = withEngineRun("/api/cron/v19-code-queue", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  if (process.env.V19_CODE_QUEUE === "off") return NextResponse.json({ ok: true, paused: true });
  let workspaces: Array<{ organizationId: string }>;
  try {
    workspaces = await (prisma as unknown as { codeMergeQueueEntry: { findMany(args: unknown): Promise<Array<{ organizationId: string }>> } }).codeMergeQueueEntry.findMany({
      where: { state: { in: [...ACTIVE_STATES, "waiting"] } }, distinct: ["organizationId"], select: { organizationId: true }, take: 200,
    });
  } catch {
    return NextResponse.json({ ok: false, reason: "queue_unavailable" }, { status: 503 });
  }
  const deadline = Date.now() + 50_000;
  let repositories = 0;
  let actions = 0;
  let failed = 0;
  for (const { organizationId } of workspaces) {
    if (Date.now() > deadline) break;
    try {
      const done = await runMergeQueues(organizationId);
      repositories += done.repositories;
      actions += done.actions;
    } catch {
      failed += 1;
    }
  }
  return NextResponse.json({ ok: true, workspaces: workspaces.length, repositories, actions, failed });
}
