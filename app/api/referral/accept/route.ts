import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { REFERRAL, isReferralCode } from "@/lib/growth/referral";
import { referrerFor, type ReferralDb } from "@/lib/growth/referralStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Accepts an invite: remembers the code in one cookie on this device, then goes to /download. */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const raw = form?.get("code");
  const code = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  const origin = req.nextUrl.origin;
  if (!isReferralCode(code)) return NextResponse.redirect(new URL("/download", origin), 303);
  let known = false;
  try { known = !!(await referrerFor(prisma as unknown as ReferralDb, code)); } catch { known = false; }
  if (!known) return NextResponse.redirect(new URL(`/r/${code}`, origin), 303);
  const res = NextResponse.redirect(new URL("/download", origin), 303);
  res.cookies.set(REFERRAL.cookie, code, { maxAge: REFERRAL.cookieMaxAgeSeconds, path: "/", sameSite: "lax", secure: req.nextUrl.protocol === "https:", httpOnly: true });
  return res;
}
