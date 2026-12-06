import { SITE_URL } from "@/lib/seo";
import { trustChangesFeed } from "@/lib/trust/trustChanges";

// Trust Center changes only change with a release, so the feed is built once.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(trustChangesFeed(SITE_URL), { headers: { "Content-Type": "application/atom+xml; charset=utf-8" } });
}
