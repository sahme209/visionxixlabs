/**
 * What is waiting for review in the active workspace (cockpit bell and tab counts), read again by the
 * cockpit every minute and when the tab comes back into view so counts never go stale while a page is open.
 *   GET  { ok, data: { workspaceId, queue } }  (members of the workspace)
 * A count that could not be read is left out, never sent as 0. Unchecked security alerts are counted for owners and admins only.
 */
import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { readReviewQueue } from "@/lib/cockpit/reviewQueue";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const workspaceId = String(c.organizationId);
  // Security alerts are owner/admin-only, like the page that lists them (membership role, the last in the list).
  const role = c.roles[c.roles.length - 1];
  const queue = await readReviewQueue(workspaceId, new Date(), { securityAlerts: role === "owner" || role === "admin" }).catch(() => null);
  if (!queue) return NextResponse.json({ ok: false, error: "review_queue_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: { workspaceId, queue } }, { headers: noStore });
}
