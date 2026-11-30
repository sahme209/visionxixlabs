import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { clientIp } from "@/lib/http/clientIp";
import { PAIRING_START_LIMIT, allowAttempt } from "@/lib/security/durableRateLimit";
import { canonicalAuthOrigin } from "@/lib/auth/canonicalAuthOrigin";
import { asRecord, optionalString, requireString } from "@/lib/security/validation";

export const dynamic = "force-dynamic";

const PLATFORMS = new Set(["macos-arm", "macos-intel", "windows", "linux", "unknown"]);
const INTENTS = new Set(["sign_in", "sign_up"]);

export async function POST(request: NextRequest) {
  const sourceIp = clientIp(request) ?? "unknown";
  if (!(await allowAttempt(PAIRING_START_LIMIT, sourceIp).catch(() => true))) {
    return NextResponse.json({ error: "Too many sign-in requests from this network. Wait a few minutes and try again." }, { status: 429, headers: { "Retry-After": "120" } });
  }
  let deviceFingerprint: string;
  let deviceLabel: string;
  let platform: string;
  let desktopVersion: string | undefined;
  let intent: "sign_in" | "sign_up" = "sign_in";
  try {
    const body = asRecord(await request.json().catch(() => ({})));
    deviceFingerprint = requireString(body.deviceFingerprint, "deviceFingerprint", { max: 256 });
    // Same rule approval applies, checked here so a bad fingerprint fails before the person is asked to approve.
    if (deviceFingerprint.trim().length < 16 || /^0+$/.test(deviceFingerprint.trim()) || /^x+$/i.test(deviceFingerprint.trim())) throw new Error("deviceFingerprint must be at least 16 characters and not anonymous.");
    deviceLabel = requireString(body.deviceLabel, "deviceLabel", { max: 80 });
    const requestedPlatform = optionalString(body.platform, "platform") ?? "unknown";
    platform = PLATFORMS.has(requestedPlatform) ? requestedPlatform : "unknown";
    desktopVersion = optionalString(body.desktopVersion, "desktopVersion", { max: 64 });
    const requestedIntent = optionalString(body.intent, "intent", { max: 16 }) ?? "sign_in";
    if (!INTENTS.has(requestedIntent)) throw new Error("intent must be sign_in or sign_up.");
    intent = requestedIntent as "sign_in" | "sign_up";
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "The desktop pairing request is invalid." },
      { status: 400 },
    );
  }

  const origin = canonicalAuthOrigin(process.env.NEXTAUTH_URL ?? process.env.NEXT_PUBLIC_BASE_URL ?? "https://visionxixlabs.com");
  if (!origin) return NextResponse.json({ error: "The pairing service is temporarily unavailable." }, { status: 503 });

  const challenge = `pair_${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  try {

    await prisma.desktopPairingChallengeRecord.create({
      data: { id: challenge, deviceFingerprint, deviceLabel, platform, desktopVersion, expiresAt },
    });

    const verificationUrl = new URL("/desktop/connect", origin);
    verificationUrl.searchParams.set("challenge", challenge);
    verificationUrl.searchParams.set("intent", intent);
    return NextResponse.json({
      challenge,
      verificationUrl: verificationUrl.toString(),
      expiresAt: expiresAt.toISOString(),
      expiresInSeconds: 600,
    }, { status: 201 });
  } catch (error) {
    const correlationId = `desktop_pair_start_${crypto.randomUUID()}`;
    console.error(`[${correlationId}] Desktop pairing start failed`, error);
    return NextResponse.json(
      { error: "The pairing service is temporarily unavailable.", correlationId },
      { status: 503 },
    );
  }
}
