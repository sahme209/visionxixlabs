/** Cockpit pages the V19 AI helper may offer to open (one list for the panel and the route). */
import { COCKPIT_NAV_ITEMS } from "@/components/cockpit/cockpitNavigation";
import type { HelperPage } from "./helperKernel";

export const COCKPIT_HELPER_PAGES: HelperPage[] = COCKPIT_NAV_ITEMS.map(item => ({
  id: item.href,
  label: item.label,
  ...(item.keywords ? { hint: item.keywords.split(" ").slice(0, 6).join(" ") } : {}),
}));

/** The listed page for a cockpit path: the longest listed href the path starts with. */
export function cockpitHelperPage(pathname: string): HelperPage {
  const match = COCKPIT_HELPER_PAGES
    .filter(p => pathname === p.id || pathname.startsWith(`${p.id}/`))
    .sort((a, b) => b.id.length - a.id.length)[0];
  return match ?? { id: pathname, label: "this page" };
}
