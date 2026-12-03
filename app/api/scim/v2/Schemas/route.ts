/** SCIM 2.0 Schemas (RFC 7643 §7): the User and Group attributes V19 supports. Auth: API key with scim:provision. */
import type { NextRequest } from "next/server";
import { schemas } from "@/lib/iam/scim/scimService";
import { scimAuth, scimResponse } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const a = await scimAuth(req, "GET /api/scim/v2/Schemas");
  if (!a.ok) return a.response;
  return scimResponse({ status: 200, body: schemas(a.ctx.baseUrl) });
}
