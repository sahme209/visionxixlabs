/**
 * POST /api/desktop/crash-reports
 *
 * Receives one opt-in crash report from the V19 desktop app. Anonymous by
 * design: the app sends no sign-in token here and the route never reads one,
 * so a report cannot be tied to a person or workspace. The body is validated
 * against a closed shape and scrubbed again before storage.
 */

import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rateLimit";
import { MAX_CRASH_REPORT_BYTES } from "@/lib/crashReports/crashReport";
import { storeCrashReport } from "@/lib/crashReports/crashReportStore.server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "anon";
  if (!checkRateLimit(`desktop-crash:${ip}`, 6)) {
    return NextResponse.json({ accepted: false, error: "Too many reports. Try again in a minute." }, { status: 429 });
  }
  const text = await request.text().catch(() => "");
  if (text.length > MAX_CRASH_REPORT_BYTES * 2) {
    return NextResponse.json({ accepted: false, error: "Report too large." }, { status: 413 });
  }
  let body: unknown;
  try { body = JSON.parse(text); } catch {
    return NextResponse.json({ accepted: false, error: "Report must be JSON." }, { status: 400 });
  }
  const result = await storeCrashReport(body);
  if (result.outcome === "rejected") return NextResponse.json({ accepted: false, error: "Report was not in the expected shape." }, { status: 400 });
  if (result.outcome === "unavailable") return NextResponse.json({ accepted: false, error: "Crash reports are unavailable right now." }, { status: 503 });
  // A suppressed duplicate is still a success for the app: the bug is already recorded.
  return NextResponse.json({ accepted: true }, { status: 202 });
}
