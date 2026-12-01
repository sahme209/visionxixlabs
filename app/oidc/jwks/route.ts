/** Public keys that verify V19 deploy-credential tokens. */
import { NextResponse } from "next/server";
import { publishedKeys } from "@/lib/credentials/credentialSigner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  const keys = await publishedKeys().catch(() => undefined);
  if (keys === undefined) return NextResponse.json({ error: "keys_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ keys }, { headers: { "Cache-Control": "public, max-age=300" } });
}
