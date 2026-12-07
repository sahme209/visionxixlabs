import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { publicUrl } from "@/lib/http/publicUrl";
import { saveEmailDomains } from "@/lib/iam/emailDomainPolicyServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
/** The membership role (last in the list); a time-limited elevation never changes this setting. */
const membershipRole = (roles: string[]) => roles[roles.length - 1];

/**
 * POST saves which email domains this workspace may invite from (owners only). Body: { domains } as a
 * list or text with commas or new lines; empty allows any address. Form posts from Members come back
 * to that page; JSON gets JSON.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const isForm = (request.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded");
  const back = (q: string) => NextResponse.redirect(publicUrl(`/control/members?${q}#email-domains`, request), 303);
  const fail = (error: string, status: number) => (isForm ? back(`error=${error}`) : NextResponse.json({ ok: false, error }, { status, headers: noStore }));
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.email) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (membershipRole(c.roles) !== "owner") return fail("owner_required", 403);
  let raw: unknown;
  if (isForm) raw = (await request.formData().catch(() => null))?.get("domains") ?? "";
  else raw = ((await request.json().catch(() => null)) as { domains?: unknown } | null)?.domains;
  if (raw !== undefined && typeof raw !== "string" && !Array.isArray(raw)) return fail("invalid_payload", 400);
  if (typeof raw === "string" && raw.length > 2000) return fail("too_many_domains", 400);
  try {
    const r = await saveEmailDomains({ organizationId: String(c.organizationId), raw: raw ?? "", actorUserId: String(c.userId), actorEmail: c.email });
    if (!r.ok) {
      if (isForm) return back(`error=${r.error}${r.error === "domain_invalid" ? `&entry=${encodeURIComponent(r.entry)}` : ""}`);
      return NextResponse.json(r, { status: 400, headers: noStore });
    }
    return isForm ? back("notice=email_domains_saved") : NextResponse.json({ ok: true, data: { domains: r.domains, changed: r.changed } }, { headers: noStore });
  } catch {
    return fail("email_domain_policy_unavailable", 503);
  }
}
