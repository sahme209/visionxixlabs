import { verificationDesktopCallback, verificationInviteCallback } from "@/lib/auth/verificationCallback";
import { validateInviteToken } from "@/lib/workforce/domains/inviteLinks";
import { NextRequest, NextResponse } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/db";
import { SIGNUP_LIMIT, allowAttempt } from "@/lib/security/durableRateLimit";
import { ensurePersonalWorkspaceMembership } from "@/lib/auth/ensurePersonalWorkspaceMembership";
import { decodeFirstTouch, FIRST_TOUCH_COOKIE, SIGNUP_SOURCE_AUDIT_ACTION } from "@/lib/growth/firstTouch";
import { REFERRAL } from "@/lib/growth/referral";
import { recordReferralAcceptance, type ReferralDb } from "@/lib/growth/referralStore";
import { nameWorkspaceAtSignup } from "@/lib/workspace/workspaceNames";
import { workspaceNameForUse } from "@/lib/workspace/workspaceUse";
import { deriveWorkspaceIdFromEmail } from "@/lib/auth/workspaceId";
import { emailVerificationDeliverable, issueEmailVerificationToken, sendEmailVerification } from "@/lib/auth/emailVerification";

export async function POST(req: NextRequest) {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      { error: "Account creation is unavailable right now. Try again later or contact support." },
      { status: 503 }
    );
  }
  // Do this before creating an account: a credentials account without a
  // deliverable verification route is intentionally unusable.
  if (!emailVerificationDeliverable()) {
    return NextResponse.json({ error: "Email verification is not configured. Contact support before creating an account." }, { status: 503 });
  }
  try {
    const sourceIp = clientIp(req) ?? "unknown";
    const { email, password, name, desktopChallenge, inviteToken, acceptedTerms, callbackUrl, workspaceUse, companyName } = await req.json();
    if (!email || typeof email !== "string" || !password || typeof password !== "string") {
      return NextResponse.json({ error: "Email and password required" }, { status: 400 });
    }
    // Two ways to create an account: from the installed app (a pending pairing request), or from
    // a valid invitation, for the exact invited email only.
    const invite = typeof inviteToken === "string" && inviteToken.length <= 1024 ? validateInviteToken(inviteToken) : null;
    const viaInvite = !!invite?.ok && !!invite.payload && invite.payload.email.trim().toLowerCase() === email.trim().toLowerCase();
    if (typeof inviteToken === "string" && !viaInvite) {
      return NextResponse.json({ error: "This invitation is not valid for that email. Use the invited address or ask for a new invitation." }, { status: 400 });
    }
    if (!viaInvite && (typeof desktopChallenge !== "string" || !desktopChallenge.trim())) {
      return NextResponse.json({ error: "Start account creation from the installed V19 application." }, { status: 400 });
    }
    if (acceptedTerms !== true) {
      return NextResponse.json({ error: "Accept the Terms and Privacy Policy to create an account." }, { status: 400 });
    }
    // Someone joining by invitation joins that workspace; everyone else says who their own workspace is for.
    const workspaceChoice = viaInvite ? null : workspaceNameForUse(workspaceUse, companyName);
    if (workspaceChoice && !workspaceChoice.ok) {
      return NextResponse.json({ error: workspaceChoice.error }, { status: 400 });
    }
    if (password.length < 12 || password.length > 128) {
      return NextResponse.json({ error: "Use a password between 12 and 128 characters." }, { status: 400 });
    }
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedName = typeof name === "string" ? name.trim() : "";
    if (normalizedEmail.length > 254) {
      return NextResponse.json({ error: "The email address is too long. Use one with at most 254 characters." }, { status: 400 });
    }
    if (normalizedName.length > 100) {
      return NextResponse.json({ error: "The name is too long. Use at most 100 characters." }, { status: 400 });
    }
    // Count an attempt only once the form itself is valid, so someone fixing a typo in the form
    // isn't locked out for an hour. A team joining from one office shares an address, so
    // invitation sign-ups are limited per invited email instead of per network; other sign-ups
    // stay limited per network.
    const limitSubject = typeof inviteToken === "string" && inviteToken.length > 0 ? `invite:${normalizedEmail}` : sourceIp;
    if (!(await allowAttempt(SIGNUP_LIMIT, limitSubject))) {
      return NextResponse.json({ error: "Too many account-creation attempts. Wait an hour and try again, or contact support." }, { status: 429 });
    }
    if (!viaInvite) {
      const pairing = await prisma.desktopPairingChallengeRecord.findUnique({ where: { id: String(desktopChallenge).trim() } });
      if (!pairing || pairing.status !== "pending" || pairing.consumedAt || pairing.expiresAt.getTime() <= Date.now()) {
        return NextResponse.json({ error: "This desktop sign-up request expired. Return to V19 and start again." }, { status: 400 });
      }
    }
    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      return NextResponse.json({ error: "An account already exists for this email. Sign in instead." }, { status: 409 });
    }
    const passwordHash = await hash(password, 12);
    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        name: normalizedName || undefined,
      },
    });
    const verification = issueEmailVerificationToken();
    await prisma.emailVerificationToken.create({
      data: { userId: user.id, tokenHash: verification.tokenHash, expiresAt: verification.expiresAt },
    });
    const callback = viaInvite ? verificationInviteCallback(`/accept-invite/${inviteToken}`) : verificationDesktopCallback(callbackUrl, String(desktopChallenge).trim());
    const delivered = await sendEmailVerification({ to: user.email, token: verification.token, ...(callback ? { callbackUrl: callback } : {}) });
    if (!delivered) return NextResponse.json({ error: "Verification email delivery failed. Request a new link before signing in." }, { status: 503 });
    try {
      await ensurePersonalWorkspaceMembership({ userId: user.id, email: user.email });
    } catch (err) {
      // The account row is already committed at this point. Every sign-in
      // (lib/auth.ts authorize + signIn callbacks) retries this same
      // best-effort bootstrap, so a transient failure here must not turn a
      // real account creation into a 500 the operator can't recover from —
      // their very next sign-in self-heals the missing membership.
      console.error("[Signup] workspace bootstrap failed (best-effort):", err);
    }
    if (workspaceChoice?.ok) {
      await nameWorkspaceAtSignup({ organizationId: String(deriveWorkspaceIdFromEmail(user.email)), userId: user.id, name: workspaceChoice.name });
    }
    // Which channel brought this sign-up, when the visitor allowed measurement. Best-effort:
    // attribution must never block account creation.
    const touch = decodeFirstTouch(req.cookies.get(FIRST_TOUCH_COOKIE)?.value);
    if (touch) {
      try {
        await prisma.auditLog.create({ data: { action: SIGNUP_SOURCE_AUDIT_ACTION, actor: "system", metadata: { userId: user.id, viaInvite, ...touch } } });
      } catch { /* best-effort */ }
    }
    // Which workspace invited this account, when the visitor accepted an invite link.
    await recordReferralAcceptance(prisma as unknown as ReferralDb, { userId: user.id, email: user.email, cookieValue: req.cookies.get(REFERRAL.cookie)?.value });
    return NextResponse.json({ id: user.id, email: user.email, name: user.name, verificationRequired: true });
  } catch (e) {
    const err = e as Error & { code?: string };
    console.error("[Signup]", err);
    if (err?.code === "P2002") {
      return NextResponse.json({ error: "An account already exists for this email. Sign in instead." }, { status: 409 });
    }
    if (err?.code === "P2021" || err?.message?.includes("does not exist")) {
      return NextResponse.json({ error: "Account creation is unavailable right now. Try again later or contact support." }, { status: 503 });
    }
    if (err?.code === "P1001" || err?.code === "P1002" || err?.message?.includes("Can't reach") || err?.message?.includes("connection")) {
      return NextResponse.json({ error: "Account creation is unavailable right now. Try again later or contact support." }, { status: 503 });
    }
    return NextResponse.json({ error: "Sign up failed. Try again later." }, { status: 500 });
  }
}
