/**
 * GET/POST /api/cron/certificate-check (daily). Re-reads endpoint certificates and announces
 * certificates that became expiring or expired (`certificate.expiring` / `certificate.expired`).
 * Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { checkCertificates } from "@/lib/certificates/certificateCheck";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = withEngineRun("/api/cron/certificate-check", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    const r = await checkCertificates();
    return NextResponse.json({ ok: true, ...r, ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "certificates_unavailable" }, { status: 503 });
  }
}
