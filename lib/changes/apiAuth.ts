import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey, type AuthSuccess } from "@/lib/security/authenticateApiKey";
import type { RequiredScope } from "@/lib/security/apiKeyScope";

export const noStore = { "Cache-Control": "private, no-store" };

/** Authenticate a /api/v1/changes request, or return the response to send. */
export async function changeApiAuth(req: NextRequest, scope: RequiredScope, route: string): Promise<AuthSuccess | NextResponse> {
  const auth = await authenticateApiKey({ authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: scope, correlationId: `v1_changes_${Date.now().toString(36)}`, route });
  if (auth.ok) return auth;
  const headers: Record<string, string> = { ...noStore };
  if (typeof auth.retryAfterSeconds === "number") headers["Retry-After"] = String(auth.retryAfterSeconds);
  return NextResponse.json({ ok: false, error: auth.reason, ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}) }, { status: auth.httpStatus, headers });
}

/** Read a bounded JSON body. Stops reading as soon as the byte limit is passed,
 * so a huge upload can't make the function buffer it all in memory first. */
export async function readJson(req: NextRequest, maxBytes: number): Promise<{ ok: true; value: unknown } | NextResponse> {
  const tooLarge = () => NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  const invalid = () => NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400, headers: noStore });
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > maxBytes) return tooLarge();
  const text = await readBoundedText(req.body, maxBytes);
  if (text === "too_large") return tooLarge();
  if (text === null) return invalid();
  try { return { ok: true, value: JSON.parse(text) }; } catch { return invalid(); }
}

async function readBoundedText(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<string | "too_large" | null> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let complete = false;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) { complete = true; break; }
      total += part.value.byteLength;
      if (total > maxBytes) return "too_large";
      chunks.push(part.value);
    }
  } catch {
    return null;
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    try { reader.releaseLock(); } catch { /* already released */ }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
}
