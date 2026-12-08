/**
 * GET /api/v1/hosting/apps/{app}/env — what each environment of the app starts with, variable by variable: the plain
 * value and where it comes from (the environment, the app for all environments, the app for that environment), and
 * V19 secrets by name only (`secret: true`, value null). What `vxl host env ls` prints and `vxl host env pull` writes
 * to a local .env file. {app} is the slug or id. Environments are listed dev first.
 *
 * Auth: Bearer API key with `hosting:read`. Read-only; a secret's value never leaves V19 this way.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { hostingEnvVariables } from "@/lib/hosting/hostingApiStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "hosting:read", "GET /api/v1/hosting/apps/{app}/env");
  if (auth instanceof NextResponse) return auth;
  const { app } = await params;
  try {
    const result = await hostingEnvVariables(auth.organizationId, app);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { app: result.app, environments: result.environments, variables: result.variables } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
