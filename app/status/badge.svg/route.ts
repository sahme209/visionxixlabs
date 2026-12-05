import { buildPublicStatus } from "@/lib/status/publicStatusBuilder";
import { statusBadgeSvg } from "@/lib/status/statusBadge";

export const dynamic = "force-dynamic";

/** Embeddable SVG status badge. Shows "unknown" rather than an error image if the check fails. */
export async function GET(): Promise<Response> {
  let verdict: Parameters<typeof statusBadgeSvg>[0] = "unknown";
  try {
    verdict = (await buildPublicStatus()).overall;
  } catch { /* the badge stays "unknown" */ }
  return new Response(statusBadgeSvg(verdict), {
    headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=60" },
  });
}
