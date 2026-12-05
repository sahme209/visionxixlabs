import { SITE_URL } from "@/lib/seo";
import { subprocessorFeed } from "@/lib/trust/documentLibrary";

// The change log only changes with a release, so the feed is built once.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(subprocessorFeed(SITE_URL), { headers: { "Content-Type": "application/atom+xml; charset=utf-8" } });
}
