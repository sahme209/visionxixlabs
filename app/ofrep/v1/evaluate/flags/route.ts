/** OFREP bulk evaluation for V19 Flags. See lib/flags/v19/ofrep.ts. */
import type { NextRequest } from "next/server";
import { evaluateAll } from "@/lib/flags/v19/ofrep";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function POST(req: NextRequest) { return evaluateAll(req); }
