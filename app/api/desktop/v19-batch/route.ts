/**
 * GET/POST /api/desktop/v19-batch — V19 Batch in the desktop app (Batches → Run on V19), with the same rules as
 * the cockpit (lib/batch/batchHttp.ts). Desktop sessions only. The owner of a one-person workspace may approve
 * their own change here from a sign-in issued in the last 12 hours.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readBatch, writeBatch, type BatchHttpOut } from "@/lib/batch/batchHttp";
import type { BatchActor } from "@/lib/batch/batchStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: BatchHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function actor(request: NextRequest, route: string, write: boolean): Promise<BatchActor | null> {
  const s = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route, allowApiKey: false });
  if (!s || s.credentialKind !== "desktop_session") return null;
  const record = write ? await prisma.desktopSessionRecord.findFirst({ where: { id: s.id, userId: String(s.userId), organizationId: String(s.organizationId), revokedAt: null }, select: { issuedAt: true } }).catch(() => null) : null;
  return { organizationId: String(s.organizationId), userId: String(s.userId), roles: s.role ? [String(s.role)] : [], surface: "desktop", signedInAt: record?.issuedAt ?? null };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const a = await actor(request, "GET /api/desktop/v19-batch", false);
  if (!a) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  return send(await readBatch(a, request.nextUrl.searchParams));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const a = await actor(request, "POST /api/desktop/v19-batch", true);
  if (!a) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const body = await request.json().catch(() => null);
  return send(await writeBatch(a, body && typeof body === "object" && !Array.isArray(body) ? body : null));
}
