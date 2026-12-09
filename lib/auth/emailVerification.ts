import { createHash, randomBytes } from "crypto";
import { Resend } from "resend";
import { verificationCallback } from "./verificationCallback";
import { resendSendOptions } from "@/lib/email/resendSend";

const TTL_MS = 24 * 60 * 60 * 1000;

export function issueEmailVerificationToken(now = new Date()): { token: string; tokenHash: string; expiresAt: Date } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashEmailVerificationToken(token), expiresAt: new Date(now.getTime() + TTL_MS) };
}

export function hashEmailVerificationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function emailVerificationUrl(token: string, callbackUrl?: string | null): string {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://visionxixlabs.com").replace(/\/$/, "");
  const url = new URL(`${baseUrl}/api/auth/verify-email`);
  url.searchParams.set("token", token);
  const callback = verificationCallback(callbackUrl);
  if (callback) url.searchParams.set("callbackUrl", callback);
  return url.toString();
}

/** Returns false rather than claiming delivery when outbound mail is absent. */
/**
 * Local development only: with V19_DEV_MAIL_LOG=1 under `next dev`, verification links are printed
 * to the server console instead of emailed, so a local install can create accounts without a mail
 * provider. Never active in a production build.
 */
export function devMailLogEnabled(): boolean {
  return process.env.NODE_ENV === "development" && process.env.V19_DEV_MAIL_LOG === "1";
}

/** True when sign-up can deliver a verification link (real mail, or the local dev log). */
export function emailVerificationDeliverable(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.startsWith("re_")) || devMailLogEnabled();
}

export async function sendEmailVerification(input: { to: string; token: string; callbackUrl?: string | null }): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  const url = emailVerificationUrl(input.token, input.callbackUrl);
  if (!key?.startsWith("re_")) {
    if (!devMailLogEnabled()) return false;
    console.info(`[dev-mail] verification link for ${input.to}: ${url}`);
    return true;
  }
  const result = await new Resend(key).emails.send({
    from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>",
    to: input.to,
    subject: "Verify your V19 email address",
    html: `<p>Verify your email address to finish setting up V19.</p><p><a href="${url}">Verify email address</a></p><p>This link expires in 24 hours.</p>`,
  }, resendSendOptions());
  return !result.error;
}

/** Explicit OIDC account-link recovery; plaintext proof goes only to the existing mail transport. */
export async function sendGoogleLinkConfirmation(input: { to: string; code: string; provider?: "gitlab" }): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key?.startsWith("re_")) return false;
  const providerName = input.provider === "gitlab" ? "GitLab" : "Google";
  const result = await new Resend(key).emails.send({
    from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>",
    to: input.to,
    subject: `Confirm your ${providerName} sign-in to V19`,
    text: `To confirm and link ${providerName}, paste this one-use code into the original V19 sign-in window:\n\n${input.code}\n\nIt expires within 10 minutes. If you did not request this, ignore this email.`,
  }, resendSendOptions());
  return !result.error;
}

/** Emails a workspace invitation link. False (never a claimed delivery) when outbound mail isn't configured. */
export async function sendWorkspaceInvite(input: { to: string; url: string; workspaceName: string; role: string }): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key?.startsWith("re_")) {
    if (!devMailLogEnabled()) return false;
    console.info(`[dev-mail] invitation link for ${input.to}: ${input.url}`);
    return true;
  }
  const escape = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  const result = await new Resend(key).emails.send({
    from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>",
    to: input.to,
    subject: `You're invited to ${input.workspaceName} on V19`,
    html: `<p>You've been invited to join <strong>${escape(input.workspaceName)}</strong> on V19 as ${escape(input.role.replaceAll("_", " "))}.</p><p><a href="${escape(input.url)}">Accept the invitation</a></p><p>This link expires in 7 days. If you weren't expecting it, ignore this email.</p>`,
  }, resendSendOptions()).catch(() => ({ error: true }));
  return !result.error;
}
