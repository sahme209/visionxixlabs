/**
 * /api/agents/run — runs pending contact-form jobs through V19 Support, then starts and
 * completes scheduled status maintenance windows on time (lib/status/maintenance.ts).
 * GET (Vercel cron, every 5 minutes) or POST. Requires `Authorization: Bearer CRON_SECRET`
 * or an admin session. Per-job errors are kept out of the response.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/auth";
import { processContactJobs } from "@/lib/supportAgent/jobs.server";
import { runMaintenance } from "@/lib/status/maintenance.server";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

function cronAuthorized(req: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  return Boolean(cronSecret) && cronBearerMatches(req.headers.get("authorization"), cronSecret);
}

async function run(req: NextRequest): Promise<NextResponse> {
  if (!cronAuthorized(req)) {
    const auth = await requireAdmin(req);
    if ("error" in auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const results = await processContactJobs();
    let maintenance: Awaited<ReturnType<typeof runMaintenance>> | null = null;
    try { maintenance = await runMaintenance(); } catch { /* best-effort; the next run tries again */ }
    return NextResponse.json({ processed: results.length, results, maintenance });
  } catch (e) {
    console.error("[agents run]", e instanceof Error ? e.name : "error");
    return NextResponse.json({ error: "Worker failed" }, { status: 500 });
  }
}

export const GET = withEngineRun("/api/agents/run", run);
export const POST = run;
