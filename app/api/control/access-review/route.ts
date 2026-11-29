import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { accessReviewCsv } from "@/lib/iam/accessReviewBuilder";
import { readAccessReview } from "@/lib/iam/accessReviewRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/** GET ?days=30..365&format=csv|json — user access review download for workspace owners and admins. */
export async function GET(req: NextRequest) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (!c.roles.some((role) => role === "owner" || role === "admin")) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const raw = req.nextUrl.searchParams.get("days") ?? "90";
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 30 || days > 365) return NextResponse.json({ ok: false, error: "invalid_days", message: "days must be a whole number from 30 to 365." }, { status: 400, headers: noStore });
  const review = await readAccessReview(String(c.organizationId), new Date(), days);
  try {
    await auditRecord({ organizationId: String(c.organizationId) as OrganizationId, actorUserId: String(c.userId) as UserId, action: "audit.export", outcome: "success", entityRef: "access_review", correlationId: randomUUID() as CorrelationId, detail: { members: review.members.length, ...review.totals, unusedRevokeDays: days, truncated: review.truncated } });
  } catch { /* best-effort */ }
  const name = `v19-access-review-${review.generatedAt.slice(0, 10)}`;
  const headers = { ...noStore, "x-v19-truncated": String(review.truncated) };
  if (req.nextUrl.searchParams.get("format") === "json") return new NextResponse(JSON.stringify(review, null, 2), { headers: { ...headers, "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="${name}.json"` } });
  return new NextResponse(accessReviewCsv(review), { headers: { ...headers, "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}.csv"` } });
}
