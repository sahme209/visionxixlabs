import { createHash } from "node:crypto";
import { etagMatches } from "./statuspageEtag";

/**
 * Conditional GET for the public status feeds that tools poll (Atom feed, maintenance calendar,
 * badges). Each answer carries an ETag of the exact body, computed from what was just built for
 * this request, so a 304 is never stale. `ignore` names one value written into the body that
 * changes on every request without anything having changed (such as "now" in an empty feed);
 * it is left out of the tag so a poller still gets 304s.
 */
export function bodyEtag(prefix: string, body: string, ignore?: string): string {
  const stable = ignore ? body.split(ignore).join("") : body;
  return `"${prefix}-${createHash("sha256").update(stable).digest("base64url").slice(0, 32)}"`;
}

/** Headers a 304 keeps: everything except those that describe a body it does not have. */
const BODY_HEADERS = new Set(["content-type", "content-length", "content-disposition"]);

export function conditionalResponse(
  request: Request,
  body: string,
  headers: Record<string, string>,
  tag: { prefix: string; ignore?: string },
): Response {
  const etag = bodyEtag(tag.prefix, body, tag.ignore);
  const all: Record<string, string> = { ...headers, etag };
  if (all["access-control-allow-origin"]) all["access-control-expose-headers"] = "etag";
  if (etagMatches(request.headers.get("if-none-match"), etag)) {
    const kept = Object.fromEntries(Object.entries(all).filter(([k]) => !BODY_HEADERS.has(k.toLowerCase())));
    return new Response(null, { status: 304, headers: kept });
  }
  return new Response(body, { status: 200, headers: all });
}
