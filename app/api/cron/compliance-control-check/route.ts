/**
 * GET/POST /api/cron/compliance-control-check
 *
 * Vercel cron entry-point. Runs the scheduled compliance control checks
 * (lib/compliance/scheduledControlChecks.ts) and persists one
 * ComplianceControlCheckRun row per check. Bearer CRON_SECRET guard;
 * 503 when the secret is unset (refuses to run as a public endpoint) —
 * same pattern as every other cron route in this codebase.
 */

import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { prisma } from "@/lib/db";
import { runScheduledControlChecks } from "@/lib/compliance/scheduledControlChecks";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface ComplianceControlCheckRunRepo {
  complianceControlCheckRun: {
    createMany(args: {
      data: Array<{ controlId: string; status: "pass" | "fail" | "error"; detail: string }>;
    }): Promise<{ count: number }>;
  };
}

async function scheduledGET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) {
    return NextResponse.json({ ok: false, reason: "cron_not_configured", detail: "CRON_SECRET is not set." }, { status: 503 });
  }
  const auth = req.headers.get("authorization") ?? "";
  if (!cronBearerMatches(auth, env.cronSecret)) {
    return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  }

  const results = runScheduledControlChecks();
  try {
    const repository = prisma as unknown as ComplianceControlCheckRunRepo;
    await repository.complianceControlCheckRun.createMany({
      data: results.map((r) => ({ controlId: r.controlId, status: r.status, detail: r.detail })),
    });
  } catch (err) {
    return NextResponse.json({ ok: false, reason: "persist_failed", detail: err instanceof Error ? "The control-check results could not be confirmed. Inspect current results before requesting another check." : "unknown" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, data: { checked: results.length, results } });
}

export const GET = withEngineRun("/api/cron/compliance-control-check", scheduledGET);
