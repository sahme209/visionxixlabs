import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { CUSTOMER_KEY_INPUT_TEXT, customerKeySentence, type CustomerKeyInputError } from "@/lib/security/customerKey";
import { checkCustomerKey, policiesFor, readCustomerKey, readCustomerKeyUses, removeCustomerKey, saveCustomerKey } from "@/lib/security/customerKeyServer";
import { KEY_USE_EXPLAINER, keyCheckSentence, keyUseSummary } from "@/lib/security/customerKeyUse";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
/** The membership role (last in the list); a time-limited elevation never counts here. */
const membershipRole = (roles: string[]) => roles[roles.length - 1];

/** GET [?roleArn=...]: the workspace's own encryption key, and the policies to paste for a role. Owners and admins read; owners act. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const role = membershipRole(c.roles);
  if (role !== "owner" && role !== "admin") return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, headers: noStore });
  const org = String(c.organizationId);
  try {
    const view = await readCustomerKey(org);
    const roleArn = request.nextUrl.searchParams.get("roleArn");
    const policies = roleArn && roleArn.length <= 2048 ? policiesFor(org, roleArn) : null;
    // Key use log (round 27): unreadable is null so the panel says so, never an empty list.
    const now = new Date();
    const uses = await readCustomerKeyUses(org, now).catch(() => null);
    const keyUse = uses ? { uses, summary: keyUseSummary(uses, now).sentence, explainer: KEY_USE_EXPLAINER } : null;
    return NextResponse.json({ ok: true, data: { ...view, sentence: customerKeySentence(view), canEdit: role === "owner", policies, keyUse } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "customer_key_unavailable" }, { status: 503, headers: noStore });
  }
}

/** POST { action: "save", region, roleArn, keyArn } | { action: "remove", abandon?: true } (owners) | { action: "check" } (owners and admins). */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const body = (await request.json().catch(() => null)) as { action?: unknown; region?: unknown; roleArn?: unknown; keyArn?: unknown; abandon?: unknown } | null;
  const base = { organizationId: String(c.organizationId), role: membershipRole(c.roles), userId: String(c.userId) };
  try {
    if (body?.action === "save") {
      const r = await saveCustomerKey({ ...base, raw: { region: body.region, roleArn: body.roleArn, keyArn: body.keyArn } });
      const message = r.ok ? undefined : CUSTOMER_KEY_INPUT_TEXT[r.error as CustomerKeyInputError];
      return NextResponse.json(message ? { ...r, message } : r, { status: r.ok ? 200 : r.error === "owner_required" ? 403 : r.error === "key_check_failed" || r.error === "already_configured" || r.error === "not_available" ? 409 : 400, headers: noStore });
    }
    if (body?.action === "check") {
      const r = await checkCustomerKey(base);
      return NextResponse.json(r.ok ? { ...r, sentence: keyCheckSentence(r.check) } : r, { status: r.ok ? 200 : r.error === "owner_or_admin_required" ? 403 : 409, headers: noStore });
    }
    if (body?.action === "remove") {
      const r = await removeCustomerKey({ ...base, abandon: body.abandon === true });
      return NextResponse.json(r, { status: r.ok ? 200 : r.error === "owner_required" ? 403 : 409, headers: noStore });
    }
    return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "customer_key_unavailable" }, { status: 503, headers: noStore });
  }
}
