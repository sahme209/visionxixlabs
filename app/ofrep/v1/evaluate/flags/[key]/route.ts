/** OFREP single-flag evaluation for V19 Flags. See lib/flags/v19/ofrep.ts. */
import type { NextRequest } from "next/server";
import { evaluateOne } from "@/lib/flags/v19/ofrep";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  return evaluateOne(req, decodeURIComponent(key));
}
