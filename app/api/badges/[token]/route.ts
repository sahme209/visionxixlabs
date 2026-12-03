/**
 * GET /api/badges/{token}.svg — a public deployment status badge. No sign-in: the unguessable token is the
 * permission, and revoking the badge (DELETE /api/v1/badges) stops it working. The SVG shows only the
 * badge's label, the version of the latest deployment (tag, else short commit) and its result. Unknown or
 * revoked tokens get a grey "badge not found" image with status 404, never a hint the workspace exists.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { BADGE_TOKEN, badgeView, notFoundBadge, renderBadgeSvg, type BadgeView } from "@/lib/releaseops/deploymentBadge";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function svg(view: BadgeView, status: number, maxAge: number): NextResponse {
  return new NextResponse(renderBadgeSvg(view), {
    status,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      // Short cache so a README updates within a minute or two of a deployment.
      "Cache-Control": `public, max-age=${maxAge}, s-maxage=${maxAge}`,
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }): Promise<NextResponse> {
  const { token: raw } = await ctx.params;
  const token = raw.endsWith(".svg") ? raw.slice(0, -4) : raw;
  if (!BADGE_TOKEN.test(token)) return svg(notFoundBadge(), 404, 300);
  try {
    const badge = await prisma.deploymentBadge.findFirst({ where: { token, revokedAt: null }, select: { organizationId: true, environmentId: true, repositoryFullName: true, label: true } });
    if (!badge) return svg(notFoundBadge(), 404, 300);
    const latest = await prisma.deploymentExecution.findFirst({
      where: { organizationId: badge.organizationId, environmentId: badge.environmentId, repositoryFullName: badge.repositoryFullName, status: { not: "reserved" } },
      orderBy: { createdAt: "desc" },
      select: { status: true, conclusion: true, sourceRef: true, sourceKind: true, sourceCommitSha: true },
    });
    return svg(badgeView(badge.label, latest), 200, 60);
  } catch {
    return svg({ label: "V19", message: "unavailable", color: "#6b7280" }, 503, 30);
  }
}
