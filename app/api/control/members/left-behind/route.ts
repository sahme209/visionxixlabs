import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { publicUrl } from "@/lib/http/publicUrl";
import { prisma } from "@/lib/db";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { tidyLeftBehind, type TidyDb } from "@/lib/iam/leftBehindTidy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
/** The membership role (last in the list); a time-limited elevation never tidies anything. */
const membershipRole = (roles: string[]) => roles[roles.length - 1];

/**
 * POST tidies what one person who left still holds (lib/iam/leftBehindTidy.ts): hand-offs, Agent goals
 * and routines, deploy slots booked ahead, API keys they made. Owners and admins only. Form posts from
 * Members come back to Members; JSON gets JSON. Body: { person } (a user id, or "key:<email>").
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const isForm = (request.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded");
  const back = (q: string) => NextResponse.redirect(publicUrl(`/control/members?${q}#left-behind`, request), 303);
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  let person: unknown;
  if (isForm) person = (await request.formData().catch(() => null))?.get("person");
  else person = ((await request.json().catch(() => null)) as { person?: unknown } | null)?.person;
  if (typeof person !== "string" || !person) return isForm ? back("error=invalid_person") : NextResponse.json({ ok: false, error: "invalid_person" }, { status: 400, headers: noStore });
  try {
    const r = await tidyLeftBehind(prisma as unknown as TidyDb, {
      organizationId: String(c.organizationId),
      actor: { userId: String(c.userId), label: String(c.email ?? c.userId), membershipRole: membershipRole(c.roles) },
      person,
    });
    if (!r.ok) {
      const status = r.error === "not_allowed" ? 403 : r.error === "still_a_member" ? 409 : 400;
      return isForm ? back(`error=${r.error}`) : NextResponse.json({ ok: false, error: r.error }, { status, headers: noStore });
    }
    try {
      await auditRecord({ organizationId: String(c.organizationId) as OrganizationId, actorUserId: String(c.userId) as UserId, action: "members.left_behind_tidied", outcome: "success", entityRef: `user:${r.who}`, correlationId: randomUUID() as CorrelationId, detail: { ...r.done } });
    } catch { /* best-effort */ }
    const d = r.done;
    return isForm ? back(`notice=left_behind_tidied&h=${d.handoffs}&g=${d.goals}&r=${d.routines}&s=${d.slots}&k=${d.keys}`)
      : NextResponse.json({ ok: true, data: r.done }, { headers: noStore });
  } catch {
    return isForm ? back("error=tidy_unavailable") : NextResponse.json({ ok: false, error: "tidy_unavailable" }, { status: 503, headers: noStore });
  }
}
