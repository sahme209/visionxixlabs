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

/**
 * HTTP-date (RFC 9110 §5.6.7) of a modification time, whole seconds. Undefined when there is
 * no modification time to state, or it is not a real date.
 */
export function httpDate(at: Date | undefined): string | undefined {
  return at && Number.isFinite(at.getTime()) ? at.toUTCString() : undefined;
}

/**
 * If-Modified-Since (RFC 9110 §13.1.3), evaluated only as §13.2.2 allows: never when the request
 * also sends If-None-Match (the ETag decides then), only for GET and HEAD, and an unreadable date
 * is ignored rather than guessed. True means "not modified since": the newest change is at or
 * before the client's date, compared in whole seconds because that is all an HTTP-date carries.
 * A date in the future is ignored too, so a client clock ahead of ours never pins an old copy.
 */
export function notModifiedSince(request: Request, lastModified: Date | undefined, now: Date = new Date()): boolean {
  if (!lastModified || !Number.isFinite(lastModified.getTime())) return false;
  if (request.headers.get("if-none-match") !== null) return false;
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const since = request.headers.get("if-modified-since");
  if (!since) return false;
  const sinceMs = Date.parse(since);
  if (!Number.isFinite(sinceMs) || sinceMs > now.getTime()) return false;
  return Math.floor(lastModified.getTime() / 1000) <= Math.floor(sinceMs / 1000);
}

/**
 * `lastModified` is the newest change to what the body lists, for feeds where every change
 * that alters the body also moves it forward. Leave it out where the body can change without
 * a newer time (such as a window that drops old entries), so If-Modified-Since never earns a
 * stale 304; the ETag still covers those feeds exactly.
 */
export function conditionalResponse(
  request: Request,
  body: string,
  headers: Record<string, string>,
  tag: { prefix: string; ignore?: string; lastModified?: Date },
): Response {
  const etag = bodyEtag(tag.prefix, body, tag.ignore);
  const all: Record<string, string> = { ...headers, etag };
  const modified = httpDate(tag.lastModified);
  if (modified) all["last-modified"] = modified;
  if (all["access-control-allow-origin"]) all["access-control-expose-headers"] = "etag";
  if (etagMatches(request.headers.get("if-none-match"), etag) || notModifiedSince(request, tag.lastModified)) {
    const kept = Object.fromEntries(Object.entries(all).filter(([k]) => !BODY_HEADERS.has(k.toLowerCase())));
    return new Response(null, { status: 304, headers: kept });
  }
  return new Response(body, { status: 200, headers: all });
}
