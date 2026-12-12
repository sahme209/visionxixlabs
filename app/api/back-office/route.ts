/**
 * Back office step-up API (lib/backOffice/stepUp.server.ts). Hidden like the rest of the back office:
 * without the private entrance cookie the proxy returns 404 before this runs, and anyone who is not
 * an owner gets 404 here too. POST only, same-origin only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { backOfficeOwner, passkeyRelyingParty, requestFacts } from "@/lib/backOffice/backOfficeGate.server";
import { cookieName, STEP_UP_COOKIE, stepUpMinutes } from "@/lib/backOffice/backOfficeKernel";
import { activePasskeys, finishAuthentication, finishRecovery, finishRegistration, lockEverywhere, passkeyOptions, recoveryAllowed, removePasskey, sendRecoveryCode } from "@/lib/backOffice/stepUp.server";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
const hidden = () => NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: noStore });

function str(value: unknown, max = 8192): string | null {
  return typeof value === "string" && value.length <= max ? value : null;
}

export async function POST(req: NextRequest) {
  const rp = passkeyRelyingParty();
  const origin = req.headers.get("origin");
  if (!rp || origin !== rp.origin) return hidden();
  const access = await backOfficeOwner("api:/api/back-office");
  if (!access.ok) return access.reason === "rate_limited" ? reply({ ok: false, error: "rate_limited" }, 429) : hidden();
  const email = access.email;
  const unlocked = access.stepUp !== null;
  const facts = await requestFacts();
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return reply({ ok: false, error: "bad_request" }, 400);
  }
  const action = str(body.action, 40);
  const withCookie = (token: string) => {
    const res = reply({ ok: true });
    res.cookies.set(cookieName(STEP_UP_COOKIE, facts.secure), token, { httpOnly: true, secure: facts.secure, sameSite: "lax", path: "/", maxAge: stepUpMinutes(process.env) * 60 });
    return res;
  };

  switch (action) {
    case "status": {
      const keys = await activePasskeys(email);
      return reply({ ok: true, email, unlocked, expiresAtMs: access.stepUp?.expiresAtMs ?? null, recoveryAllowed: recoveryAllowed(), passkeys: keys.map((k) => ({ id: k.id, label: k.label, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt })) });
    }
    case "passkey_options": {
      const purpose = body.purpose === "register" ? "register" : "authenticate";
      const r = await passkeyOptions(email, purpose, unlocked, facts);
      return r.ok ? reply({ ok: true, options: r.options }) : reply({ ok: false, error: r.error }, r.error === "rate_limited" ? 429 : 400);
    }
    case "passkey_register": {
      const c = (body.credential ?? {}) as Record<string, unknown>;
      const r = await finishRegistration(email, unlocked, { credentialId: c.credentialId, clientDataJSON: c.clientDataJSON, authenticatorData: c.authenticatorData, publicKey: c.publicKey, publicKeyAlgorithm: c.publicKeyAlgorithm }, str(body.label, 200) ?? "", facts);
      return r.ok ? reply({ ok: true }) : reply({ ok: false, error: r.error }, 400);
    }
    case "passkey_authenticate": {
      const c = (body.credential ?? {}) as Record<string, unknown>;
      const r = await finishAuthentication(email, { credentialId: c.credentialId, clientDataJSON: c.clientDataJSON, authenticatorData: c.authenticatorData, signature: c.signature }, facts);
      return r.ok ? withCookie(r.token) : reply({ ok: false, error: r.error }, r.error === "rate_limited" ? 429 : 401);
    }
    case "recovery_send": {
      const r = await sendRecoveryCode(email, facts);
      return r.ok ? reply({ ok: true }) : reply({ ok: false, error: r.error }, r.error === "rate_limited" ? 429 : 400);
    }
    case "recovery_finish": {
      const r = await finishRecovery(email, str(body.code, 32) ?? "", str(body.authenticatorCode, 32), facts);
      return r.ok ? withCookie(r.token) : reply({ ok: false, error: r.error }, r.error === "rate_limited" ? 429 : 401);
    }
    case "passkey_remove": {
      if (!unlocked) return reply({ ok: false, error: "unlock_first" }, 401);
      const id = str(body.id, 64);
      if (!id) return reply({ ok: false, error: "bad_request" }, 400);
      const r = await removePasskey(email, id, access.stepUp!.method, facts);
      if (!r.ok) return reply({ ok: false, error: r.error }, 404);
      return r.token ? withCookie(r.token) : reply({ ok: true });
    }
    case "lock":
    case "lock_everywhere": {
      // Locking is always allowed to a signed-in owner, unlocked or not: it only ever removes access.
      if (action === "lock_everywhere") {
        const r = await lockEverywhere(email, facts);
        if (!r.ok) return reply({ ok: false, error: r.error }, 503);
      }
      const res = reply({ ok: true });
      res.cookies.set(cookieName(STEP_UP_COOKIE, facts.secure), "", { httpOnly: true, secure: facts.secure, sameSite: "lax", path: "/", maxAge: 0 });
      return res;
    }
    default:
      return reply({ ok: false, error: "bad_request" }, 400);
  }
}
