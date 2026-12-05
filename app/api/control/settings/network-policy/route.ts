import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { clientIp } from "@/lib/http/clientIp";
import { prisma } from "@/lib/db";
import { networkPolicy } from "@/lib/security/networkPolicyServer";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };
/** The membership role (last in the list); a time-limited elevation never manages the allow list. */
const membershipRole = (roles: string[]) => roles[roles.length - 1];

/**
 * GET/PUT the workspace IP allow list. Owners and admins read it with the address they're
 * connecting from and the last 7 days of requests from outside the list; only owners change it.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const role = membershipRole(c.roles);
  if (role !== "owner" && role !== "admin") return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const organizationId = String(c.organizationId);
  try {
    const [policy, observations] = await Promise.all([networkPolicy.get(organizationId), networkPolicy.observations(organizationId)]);
    const userIds = [...new Set(observations.filter((o) => !o.subject.startsWith("api_key:")).map((o) => o.subject))];
    const keyIds = [...new Set(observations.filter((o) => o.subject.startsWith("api_key:")).map((o) => o.subject.slice(8)))];
    const [users, keys] = await Promise.all([
      userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } }) : [],
      keyIds.length ? prisma.apiKey.findMany({ where: { id: { in: keyIds }, organizationId }, select: { id: true, name: true, prefix: true } }) : [],
    ]);
    const who = new Map<string, string>([
      ...users.map((u) => [u.id, u.email] as [string, string]),
      ...keys.map((k) => [`api_key:${k.id}`, `API key ${k.name || k.prefix}`] as [string, string]),
    ]);
    return NextResponse.json({ ok: true, data: {
      policy, yourIp: clientIp(request), canEdit: role === "owner",
      observations: observations.map((o) => ({ ...o, who: who.get(o.subject) ?? "Former member or deleted key" })),
    } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "network_policy_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { mode?: unknown; entries?: unknown; applyToApiKeys?: unknown } | null;
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  try {
    const r = await networkPolicy.set(String(c.organizationId), String(c.userId), membershipRole(c.roles) === "owner", body, clientIp(request));
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error, ...(r.entry ? { entry: r.entry } : {}) }, { status: r.status, headers: noStore });
    return NextResponse.json({ ok: true, data: r.value }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "network_policy_unavailable" }, { status: 503, headers: noStore });
  }
}
