import { SITE_URL } from "@/lib/seo";

/**
 * RFC 9457 problem details for a public status answer whose data could not be read. Every
 * status feed uses it instead of an empty answer: an empty feed reads as "no incidents" and an
 * empty calendar removes windows from subscribed calendars, while a 503 with Retry-After makes
 * readers, calendar apps and pollers keep their last good copy and ask again. Never cached and
 * never a 304, so a failed read can't be replayed as a current answer. Any site may read it.
 */
export function statusReadProblem(opts: { instance: string; title: string; detail: string; headers?: Record<string, string> }): Response {
  const body = {
    type: `${SITE_URL}/docs/status-notifications#feeds`,
    title: opts.title,
    status: 503,
    detail: opts.detail,
    instance: opts.instance,
  };
  return new Response(JSON.stringify(body), {
    status: 503,
    headers: {
      "content-type": "application/problem+json",
      "cache-control": "no-store",
      "retry-after": "60",
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "retry-after",
      ...opts.headers,
    },
  });
}
