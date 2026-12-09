/**
 * The side-menu card's shape and the dismissal helpers, with no imports, so the desktop app can use
 * them too. The rules that choose a card are in ./sideOffer.ts (server only).
 */
export type SideOfferKind = "credit_runway" | "server_gap" | "tests_waiting" | "archive_gap" | "new_feature";

export interface SideOfferLink { label: string; href: string }

export interface SideOffer {
  /** Kind plus the facts behind it; dismissing hides exactly this card. */
  id: string;
  kind: SideOfferKind;
  title: string;
  /** "New" only for a feature that is new; paid offers carry no badge. */
  badge: "New" | null;
  /** Why this card is here, in this workspace's own facts. */
  body: string;
  /** Cockpit path. A paid action carries its price in the label. */
  action: SideOfferLink;
  /** The free way, right under the button. */
  free: SideOfferLink | null;
}

/** The card to show, given the ids this person dismissed. */
export function firstSideOffer(offers: readonly SideOffer[], dismissed: ReadonlySet<string>): SideOffer | null {
  return offers.find((o) => !dismissed.has(o.id)) ?? null;
}

/** Where a dismissal is kept on this device (cockpit browser and desktop app alike). */
export const SIDE_OFFER_DISMISSED_KEY = "v19.sideOffer.dismissed";

/** Reads dismissed ids from storage text; anything unreadable counts as nothing dismissed. Keeps the newest 50. */
export function readDismissed(raw: string | null): Set<string> {
  try {
    const list = JSON.parse(raw ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(-50) : []);
  } catch {
    return new Set();
  }
}

export function addDismissed(raw: string | null, id: string): string {
  const list = [...readDismissed(raw)].filter((x) => x !== id);
  list.push(id);
  return JSON.stringify(list.slice(-50));
}
