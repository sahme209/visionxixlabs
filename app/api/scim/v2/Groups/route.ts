/**
 * SCIM 2.0 Groups collection: GET lists or filters (displayName/externalId eq), POST creates.
 * Auth: API key with scim:provision. A group grants nothing until a workspace owner maps it to a role.
 */
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { createGroup, listGroups, type ScimGroupDb } from "@/lib/iam/scim/scimGroups";
import { inTransaction, privilegeIncreaseAllowed, readJson, scimAuth, scimResponse } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const a = await scimAuth(req, "GET /api/scim/v2/Groups");
  if (!a.ok) return a.response;
  const p = req.nextUrl.searchParams;
  return scimResponse(await listGroups(prisma as unknown as ScimGroupDb, a.ctx, { filter: p.get("filter"), startIndex: p.get("startIndex"), count: p.get("count"), excludedAttributes: p.get("excludedAttributes") }));
}

export async function POST(req: NextRequest) {
  const a = await scimAuth(req, "POST /api/scim/v2/Groups");
  if (!a.ok) return a.response;
  const body = await readJson(req);
  const opts = { privilegeIncreaseAllowed: await privilegeIncreaseAllowed(a.ctx.organizationId) };
  return scimResponse(await inTransaction((db) => createGroup(db as unknown as ScimGroupDb, a.ctx, body, opts)));
}
