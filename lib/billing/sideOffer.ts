/**
 * The one card at the bottom of the side menu (cockpit ☰ and desktop ☰). Pure.
 *
 * Samir, 2026-12-08: "I really like how Vercel offers things", a single small card under the menu
 * with one line and one button. V19's version follows the purchase rules (memo
 * https://claude.ai/artifact/P8pYW4RYV1Tqfr5HKmFm7s):
 *  - It appears only at a real moment of need, read from this workspace's own facts, and says that
 *    fact, so nobody asks "why are they offering this?". With no such moment, there is no card.
 *  - At most one card is shown. `sideOffers` returns them most urgent first; the menu shows the first
 *    one the person has not dismissed.
 *  - A paid offer puts the price on the button and the free way right under it. Paid offers go only
 *    to owners and admins, who are the ones who can buy.
 *  - A dismissed card stays hidden until its facts change (a new month, another app with no server),
 *    which is why every card id carries those facts.
 */
import { suggestCreditPack, type CreditPackLike } from "./creditSuggestion";
import { moneyText } from "./requestReceipt";
import { SEALED_ARCHIVE_BUTTON } from "./paidAddOns";
import { MANAGED_SERVER_SIZES, serverGap } from "@/lib/hosting/managedServers";

import type { SideOffer } from "./sideOfferCard";
export type { SideOffer, SideOfferKind, SideOfferLink } from "./sideOfferCard";
export { addDismissed, firstSideOffer, readDismissed, SIDE_OFFER_DISMISSED_KEY } from "./sideOfferCard";

export interface SideOfferFacts {
  now: Date;
  /** Owners and admins: the people who can buy. */
  canManage: boolean;
  credit: { usedCents: number; leftCents: number; packs: readonly CreditPackLike[]; checkoutOpen: boolean } | null;
  servers: { offered: boolean; waitingApps: readonly string[]; ownServers: number } | null;
  /** The sealed archive's own "full offer" sentence (archiveGap), or null when there is no gap. */
  archive: { gap: string | null; cutoff: string | null } | null;
  liveTruth: { enabled: boolean; services: number; withAddress: number } | null;
  /**
   * V19 Runner tests with nowhere to run: repositories with a test job queued for 10+ minutes or dropped for
   * no runner in the last 7 days, while no server has test jobs on. `servers` counts active servers (any of
   * them can take test jobs); `managedOffered` is whether V19-run servers can be bought right now.
   */
  tests?: { waitingRepos: readonly string[]; ciServers: number; servers: number; managedOffered: boolean; hosted?: { offered: boolean; on: boolean; rate: string } } | null;
}

/** "New" lasts this long after a feature ships; after it, the feature is just part of V19. */
export const NEW_FEATURES = {
  liveTruth: { shipped: "2026-12-07", newUntil: "2027-02-01" },
} as const;

const DAY = 86_400_000;
const monthKey = (now: Date) => now.toISOString().slice(0, 7);
const dayMonth = (at: Date) => at.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function creditOffer(f: SideOfferFacts): SideOffer | null {
  const c = f.credit;
  if (!f.canManage || !c || !c.checkoutOpen || c.usedCents <= 0) return null;
  const suggestion = suggestCreditPack({ usedCents: c.usedCents, leftCents: c.leftCents, now: f.now, packs: c.packs });
  if (!suggestion) return null;
  const pack = c.packs.find((p) => p.sku === suggestion.sku);
  if (!pack) return null;
  const start = Date.UTC(f.now.getUTCFullYear(), f.now.getUTCMonth(), 1);
  const perDay = c.usedCents / Math.max(1, (f.now.getTime() - start) / DAY);
  const body = c.leftCents <= 0
    ? "Your AI credit for this month is used up, so the Agent stops before each paid step."
    : `At this month's pace, your AI credit runs out around ${dayMonth(new Date(f.now.getTime() + (c.leftCents / perDay) * DAY))}.`;
  const total = pack.creditCents + pack.bonusCents;
  const tail = total >= suggestion.shortfallCents
    ? `${moneyText(total)} more covers the rest of the month.`
    : `This month's pace needs about ${moneyText(suggestion.shortfallCents)} more.`;
  return {
    id: `credit_runway:${monthKey(f.now)}`, kind: "credit_runway", title: "AI credit", badge: null,
    body: `${body} ${tail}`,
    action: { label: `Add ${moneyText(pack.creditCents + pack.bonusCents)} of credit for ${moneyText(pack.priceCents)}`, href: "/control/usage-billing?tab=credits" },
    free: { label: "Or use your own AI key", href: "/control/ai-agents#provider-keys-heading" },
  };
}

function serverOffer(f: SideOfferFacts): SideOffer | null {
  const s = f.servers;
  if (!f.canManage || !s || !s.offered) return null;
  const gap = serverGap(s.waitingApps, s.ownServers);
  if (!gap) return null;
  const from = Math.min(...MANAGED_SERVER_SIZES.map((size) => size.priceCents));
  return {
    id: `server_gap:${[...s.waitingApps].sort().join(",")}`, kind: "server_gap", title: "A server for your app", badge: null,
    body: gap,
    action: { label: `Let V19 run one, from ${moneyText(from)} for 30 days`, href: "/control/hosting#v19-servers" },
    free: { label: "Or add your own server, free", href: "/control/hosting" },
  };
}

function archiveOfferCard(f: SideOfferFacts): SideOffer | null {
  const a = f.archive;
  if (!f.canManage || !a?.gap) return null;
  return {
    id: `archive_gap:${a.cutoff ?? "long_retention"}`, kind: "archive_gap", title: "Sealed 7-year archive", badge: null,
    body: a.gap,
    action: { label: SEALED_ARCHIVE_BUTTON, href: "/control/audit-security?tab=retention#sealed-archive" },
    free: { label: "Or stream it to your own bucket, free", href: "/control/audit-security?tab=retention" },
  };
}

function liveTruthOffer(f: SideOfferFacts): SideOffer | null {
  const l = f.liveTruth;
  if (!f.canManage || !l || !l.enabled || l.services === 0 || l.withAddress > 0) return null;
  if (f.now.getTime() >= Date.parse(NEW_FEATURES.liveTruth.newUntil)) return null;
  const which = l.services === 1 ? "your watched service is" : `your ${l.services} watched services are`;
  return {
    id: "new_feature:live_truth", kind: "new_feature", title: "Live truth", badge: "New",
    body: `See whether ${which} really serving the commit V19 deployed. Free, and it only reads.`,
    action: { label: "Set up Live truth", href: "/control/watch#live-truth-heading" },
    free: null,
  };
}

function testsWaitingOffer(f: SideOfferFacts): SideOffer | null {
  const t = f.tests;
  if (!f.canManage || !t || t.waitingRepos.length === 0 || t.ciServers > 0) return null;
  const repos = [...t.waitingRepos].sort();
  const names = repos.length > 2 ? `${repos.slice(0, 2).join(", ")} and ${repos.length - 2} more` : repos.join(" and ");
  const body = `Tests on ${names} have no V19 runner, so they wait and are dropped after 6 hours.`;
  const id = `tests_waiting:${repos.join(",")}`;
  // V19's own test machines are the closest fit: priced per minute on the button, the free way beside it.
  if (t.hosted?.on) {
    return { id, kind: "tests_waiting", title: "Tests on V19 Runner", badge: null, body: `${body} Each one shows its price on Runners before it starts.`,
      action: { label: "See the waiting runs", href: "/control/runners#hosted-runners" }, free: { label: t.servers > 0 ? "Or turn on test jobs on your server, free" : "Or add your own server, free", href: t.servers > 0 ? "/control/runners" : "/control/hosting" } };
  }
  if (t.hosted?.offered && t.servers === 0) {
    return { id, kind: "tests_waiting", title: "Tests on V19 Runner", badge: null, body: `${body} V19 can run them on its machines, billed by the second.`,
      action: { label: `Run them on V19's machines, ${t.hosted.rate}`, href: "/control/runners#hosted-runners" }, free: { label: "Or add your own server, free", href: "/control/hosting" } };
  }
  if (t.servers > 0) {
    return { id, kind: "tests_waiting", title: "Tests on V19 Runner", badge: null, body: `${body} Turn on test jobs on one of your servers; it's free.`,
      action: { label: "Turn on test jobs", href: "/control/runners" }, free: null };
  }
  if (t.managedOffered) {
    const from = Math.min(...MANAGED_SERVER_SIZES.map((size) => size.priceCents));
    return { id, kind: "tests_waiting", title: "Tests on V19 Runner", badge: null, body: `${body} Add a server and turn on test jobs.`,
      action: { label: `Let V19 run a server, from ${moneyText(from)} for 30 days`, href: "/control/hosting#v19-servers" },
      free: { label: "Or add your own server, free", href: "/control/hosting" } };
  }
  return { id, kind: "tests_waiting", title: "Tests on V19 Runner", badge: null, body: `${body} Add any server you rent and turn on test jobs; it's free.`,
    action: { label: "Add a server", href: "/control/hosting" }, free: null };
}

/** Every card that fits right now, most urgent first. Show only the first one not dismissed. */
export function sideOffers(f: SideOfferFacts): SideOffer[] {
  return [creditOffer(f), serverOffer(f), testsWaitingOffer(f), archiveOfferCard(f), liveTruthOffer(f)].filter((o): o is SideOffer => o !== null);
}
