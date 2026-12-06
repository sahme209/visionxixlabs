import { statusBadgeSvg } from "@/lib/status/statusBadge";
import { loadPublicWatchPage } from "@/lib/watch/watchStatusPage";

export const dynamic = "force-dynamic";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Embeddable badge for a published V19 Watch status page. "unknown" rather than an error image when it can't be read. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const page = await loadPublicWatchPage((await params).slug).catch(() => null);
  if (!page) return new Response("Not found", { status: 404 });
  return new Response(statusBadgeSvg(page.overall, escape(page.title.slice(0, 40))), {
    headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=60" },
  });
}
