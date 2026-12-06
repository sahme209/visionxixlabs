/**
 * GET/POST /api/control/batch — V19 Batch in the cockpit (docs/product/v19-batch.md).
 * GET: flows, pending changes, servers, environments; ?flow=<id> one flow with runs and changes; ?run=<id> one run.
 * POST { action: propose | decide | pause | resume | run | backfill | cancel, ... } (lib/batch/batchHttp.ts).
 * Any workspace member reads; each action checks the person's role. Self-approval is desktop-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { readBatch, writeBatch, type BatchHttpOut } from "@/lib/batch/batchHttp";
import type { BatchActor } from "@/lib/batch/batchStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: BatchHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function actor(): Promise<BatchActor | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), roles: c.roles.map(String), surface: "cockpit" };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const a = await actor();
  if (!a) return send({ status: 403, body: { ok: false, error: "workspace_membership_required" } });
  return send(await readBatch(a, request.nextUrl.searchParams));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return send({ status: 403, body: { ok: false, error: "cross_origin_refused" } });
  const a = await actor();
  if (!a) return send({ status: 403, body: { ok: false, error: "workspace_membership_required" } });
  const body = await request.json().catch(() => null);
  return send(await writeBatch(a, body && typeof body === "object" && !Array.isArray(body) ? body : null));
}
