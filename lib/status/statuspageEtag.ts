import { createHash } from "node:crypto";

/**
 * Conditional GET for the Statuspage v2 endpoints. Aggregators poll these every minute;
 * an unchanged feed answers 304 with no body instead of the whole JSON again.
 * The tag is a hash of the bytes served with only the time of the check itself left out
 * (`checkedAt`, written as every updated_at that equals it): a feed re-read a minute later
 * with nothing else changed keeps its tag, and any change to a status, component, incident,
 * update or maintenance window changes it.
 */
export function statuspageEtag(body: string, checkedAt?: string): string {
  const stable = checkedAt ? body.split(JSON.stringify(checkedAt)).join('""') : body;
  return `"sp2-${createHash("sha256").update(stable).digest("base64url").slice(0, 32)}"`;
}

/** Strips a weak prefix; If-None-Match uses weak comparison (RFC 9110 §13.1.2). */
function opaque(tag: string): string {
  return tag.startsWith("W/") ? tag.slice(2) : tag;
}

/** True when the request's If-None-Match header names this tag (or is "*"). */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const want = opaque(etag);
  return ifNoneMatch
    .split(",")
    .map((t) => t.trim())
    .some((t) => t === "*" || opaque(t) === want);
}
