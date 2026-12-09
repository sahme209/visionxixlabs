/**
 * CORS preflight for the public status feeds that a browser may read from another site
 * (the Statuspage v2 endpoints, their OpenAPI description, the Atom feed and the maintenance
 * calendar). A plain cross-origin GET needs no preflight, but a browser widget that sends the
 * ETag back in If-None-Match does: If-None-Match is not a CORS-safelisted header, so the browser
 * first asks with OPTIONS. Without this answer the browser refuses the conditional request and the
 * widget can never get a 304. The same goes for If-Modified-Since, which the Atom feed answers.
 * Only reading is offered: GET and HEAD, the two conditional headers, no credentials.
 */

export const STATUS_PREFLIGHT_MAX_AGE_SECONDS = 86_400;

export const STATUS_PREFLIGHT_HEADERS: Readonly<Record<string, string>> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "if-none-match, if-modified-since",
  "access-control-max-age": String(STATUS_PREFLIGHT_MAX_AGE_SECONDS),
  allow: "GET, HEAD, OPTIONS",
  "cache-control": `public, max-age=${STATUS_PREFLIGHT_MAX_AGE_SECONDS}`,
};

/** Route handler for OPTIONS: 204 with the preflight headers, whatever the request asked for. */
export function statusPreflight(_request: Request): Response {
  return new Response(null, { status: 204, headers: STATUS_PREFLIGHT_HEADERS });
}
