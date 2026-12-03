import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@/lib/prismaClient";
import { publicUrl } from "@/lib/http/publicUrl";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { isImageFeedKind, isValidFeedName, MAX_IMAGE_FEEDS, validateImageFeed } from "@/lib/releaseops/imageFeeds";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const FIELDS = ["region", "roleArn", "repository", "registryId", "registry", "tenantId", "clientId", "workloadIdentityProvider", "serviceAccount"] as const;

/**
 * POST (form) — add or remove an image feed: a read-only view of one container registry repository.
 * Owners and admins only. Fields: action=create, name, kind (ecr | acr | gar | oci_public) and that kind's
 * settings (no secrets) — or action=delete, id. Redirects back to Services with the result.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403 });
  const organizationId = String(c.organizationId), userId = String(c.userId);
  const back = (result: string, detail?: string) => {
    const url = publicUrl("/control/services", req);
    url.searchParams.set("feedResult", result);
    if (detail) url.searchParams.set("feedDetail", detail.slice(0, 200));
    url.hash = "image-feeds";
    return NextResponse.redirect(url, 303);
  };
  let form: FormData;
  try { form = await req.formData(); } catch { return back("invalid"); }
  const field = (name: string) => { const v = form.get(name); return typeof v === "string" ? v.trim() : ""; };
  const audit = async (kind: string, detail: Record<string, unknown>) => {
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "governance.update", outcome: "success", entityRef: `image_feed:${String(detail.name ?? detail.id ?? "")}`, correlationId: randomUUID() as CorrelationId, detail: { kind, ...detail } });
    } catch { /* best-effort */ }
  };

  try {
    if (field("action") === "delete") {
      const id = field("id");
      if (!/^[a-z0-9]{1,40}$/.test(id)) return back("invalid");
      const removed = await prisma.imageFeed.deleteMany({ where: { id, organizationId } });
      if (removed.count === 0) return back("not_found");
      await audit("image_feed.delete", { id });
      return back("deleted");
    }

    const name = field("name"), kind = field("kind");
    if (!isValidFeedName(name)) return back("invalid", "name is lowercase letters, digits and hyphens, up to 48 characters");
    if (!isImageFeedKind(kind)) return back("invalid", "kind is ecr, acr, gar or oci_public");
    const settings: Record<string, string | undefined> = {};
    for (const f of FIELDS) settings[f] = field(f) || undefined;
    const valid = validateImageFeed(kind, settings);
    if (!valid.ok) return back("invalid", valid.detail);
    if ((await prisma.imageFeed.count({ where: { organizationId } })) >= MAX_IMAGE_FEEDS) return back("limit");
    try {
      await prisma.imageFeed.create({ data: { organizationId, name, kind, config: valid.config as unknown as Prisma.InputJsonValue, image: valid.image, createdBy: userId }, select: { id: true } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return back("exists");
      throw err;
    }
    await audit("image_feed.create", { name, kind, image: valid.image });
    return back("created");
  } catch {
    return back("unavailable");
  }
}
