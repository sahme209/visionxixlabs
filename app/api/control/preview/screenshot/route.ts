/**
 * GET /api/control/preview/screenshot?organizationId=&visit=&position=
 *
 * One picture kept with a preview visit, as a JPEG, for a signed-in member of the workspace (cockpit,
 * Governance → Preview window). Never cached, never sniffed as anything but an image.
 */
import { NextResponse, type NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { readPreviewScreenshot } from "@/lib/preview/previewStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(req: NextRequest): Promise<Response> {
  const session = await getServerSession(authOptions);
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401, headers: noStore });
  const organizationId = req.nextUrl.searchParams.get("organizationId");
  if (!(await authorizedForOrganization(userId, organizationId))) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403, headers: noStore });
  const visit = req.nextUrl.searchParams.get("visit") ?? "";
  const position = req.nextUrl.searchParams.get("position") ?? "";
  const picture = ID_RE.test(visit) && /^[1-9]$/.test(position) ? await readPreviewScreenshot(organizationId!, visit, Number(position)) : null;
  if (!picture) return NextResponse.json({ ok: false, error: "screenshot_not_found" }, { status: 404, headers: noStore });
  return new Response(Buffer.from(picture.data), {
    headers: { ...noStore, "Content-Type": "image/jpeg", "Content-Length": String(picture.data.length), "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline", "Content-Security-Policy": "default-src 'none'; sandbox", ETag: `"${picture.sha256}"` },
  });
}
