import { NextResponse, type NextRequest } from "next/server";
import { archiveAwsConfig, awsArchiveStore } from "@/lib/audit/sealedArchiveAws";
import { runSealedArchive } from "@/lib/audit/sealedArchiveStore";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Hourly, after the audit seal run: copies each newly sealed window of every workspace with a paid
 * archive year into V19's write-once bucket, and sends renewal reminders 14 days before a year ends.
 * Refuses without CRON_SECRET. Without V19's archive bucket settings nothing is archived.
 */
async function scheduledGET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || !cronBearerMatches(req.headers.get("authorization"), expected)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const cfg = archiveAwsConfig();
  try {
    return NextResponse.json({ ok: true, ...(await runSealedArchive(cfg ? awsArchiveStore(cfg) : null)) });
  } catch {
    return NextResponse.json({ ok: false, error: "sealed_archive_unavailable" }, { status: 503 });
  }
}

export const GET = withEngineRun("/api/cron/sealed-archive", scheduledGET);
