/**
 * SCIM 2.0 single group: GET, PUT (replace), PATCH (members and displayName), DELETE.
 * Membership changes re-apply the group's mapped role, if a workspace owner mapped one.
 */
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { deleteGroup, getGroup, patchGroup, replaceGroup, type ScimGroupDb } from "@/lib/iam/scim/scimGroups";
import { inTransaction, privilegeIncreaseAllowed, readJson, scimAuth, scimResponse } from "../../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const a = await scimAuth(req, "GET /api/scim/v2/Groups/[id]");
  if (!a.ok) return a.response;
  return scimResponse(await getGroup(prisma as unknown as ScimGroupDb, a.ctx, (await params).id, req.nextUrl.searchParams.get("excludedAttributes")));
}

export async function PUT(req: NextRequest, { params }: Params) {
  const a = await scimAuth(req, "PUT /api/scim/v2/Groups/[id]");
  if (!a.ok) return a.response;
  const id = (await params).id, body = await readJson(req);
  const opts = { privilegeIncreaseAllowed: await privilegeIncreaseAllowed(a.ctx.organizationId) };
  return scimResponse(await inTransaction((db) => replaceGroup(db as unknown as ScimGroupDb, a.ctx, id, body, opts)));
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const a = await scimAuth(req, "PATCH /api/scim/v2/Groups/[id]");
  if (!a.ok) return a.response;
  const id = (await params).id, body = await readJson(req);
  const opts = { privilegeIncreaseAllowed: await privilegeIncreaseAllowed(a.ctx.organizationId) };
  return scimResponse(await inTransaction((db) => patchGroup(db as unknown as ScimGroupDb, a.ctx, id, body, opts)));
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const a = await scimAuth(req, "DELETE /api/scim/v2/Groups/[id]");
  if (!a.ok) return a.response;
  const id = (await params).id;
  return scimResponse(await inTransaction((db) => deleteGroup(db as unknown as ScimGroupDb, a.ctx, id)));
}
