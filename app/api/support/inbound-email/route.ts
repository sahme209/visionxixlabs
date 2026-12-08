/**
 * POST /api/support/inbound-email — Resend "email.received" webhook for support@.
 *
 * Verifies the Svix signature (RESEND_INBOUND_WEBHOOK_SECRET), fetches the message body
 * from Resend, drops automated senders and loops, and hands the newest part of the
 * message to V19 Support, which replies in the same email thread. Mail that fails
 * SPF and DKIM is still answered (replies only ever go to the sending address or the
 * account's stored address), but it is recorded as unauthenticated.
 */
import { NextResponse, type NextRequest } from "next/server";
import { verifySvixSignature } from "@/lib/supportAgent/tokens";
import { isAutomatedSender, latestReplyText, parseAddress } from "@/lib/supportAgent/email";
import { handleSupportMessage } from "@/lib/supportAgent/conversation.server";
import { logAudit } from "@/lib/security/auditLog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

const MAX_BODY = 256_000;

interface ReceivedEmail {
  from?: string; subject?: string; text?: string | null; html?: string | null; message_id?: string | null;
  headers?: Record<string, string> | null; to?: string[];
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const secret = process.env.RESEND_INBOUND_WEBHOOK_SECRET?.trim();
  if (!secret) return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413 });
  const ok = verifySvixSignature({ secret, id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature"), body: raw });
  if (!ok) return NextResponse.json({ ok: false, error: "invalid_signature" }, { status: 401 });

  let event: { type?: string; data?: { email_id?: string; from?: string; subject?: string; message_id?: string } };
  try { event = JSON.parse(raw); } catch { return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 }); }
  if (event.type !== "email.received" || typeof event.data?.email_id !== "string") return NextResponse.json({ ok: true, ignored: true });

  const email = await fetchReceivedEmail(event.data.email_id);
  if (!email) return NextResponse.json({ ok: false, error: "email_unavailable" }, { status: 502 });

  const sender = parseAddress(email.from ?? event.data.from ?? "");
  const headers = email.headers ?? {};
  if (!sender || isAutomatedSender(sender.email, headers)) {
    await logAudit({ action: "support_inbound_skipped", actor: "system", metadata: { reason: sender ? "automated_sender" : "unparseable_sender" } });
    return NextResponse.json({ ok: true, skipped: true });
  }
  const own = (process.env.SUPPORT_REPLY_TO || "support@visionxixlabs.com").toLowerCase();
  if (sender.email === own) return NextResponse.json({ ok: true, skipped: true });

  const body = latestReplyText(email.text ?? htmlToText(email.html ?? ""));
  const result = await handleSupportMessage({
    channel: "email",
    fromEmail: sender.email,
    fromName: sender.name,
    subject: (email.subject ?? event.data.subject ?? "").slice(0, 200),
    text: body || "(empty message)",
    messageId: email.message_id ?? event.data.message_id ?? null,
  });
  return NextResponse.json({ ok: true, leadId: result.leadId, status: result.result.status });
}

async function fetchReceivedEmail(id: string): Promise<ReceivedEmail | null> {
  const key = process.env.RESEND_API_KEY;
  if (!key?.startsWith("re_") || !/^[A-Za-z0-9-]{1,100}$/.test(id)) return null;
  try {
    const res = await fetch(`https://api.resend.com/emails/receiving/${id}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    return (await res.json()) as ReceivedEmail;
  } catch {
    return null;
  }
}

function htmlToText(html: string): string {
  return html.replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
