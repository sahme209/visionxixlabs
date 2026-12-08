/**
 * Loads the side-menu cards once the menu first opens and keeps this person's dismissals on this
 * device. Shared by the cockpit and the desktop app; each passes its own loader.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { addDismissed, firstSideOffer, readDismissed, SIDE_OFFER_DISMISSED_KEY, type SideOffer } from "./sideOfferCard";

function storage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

export function useSideOffer(open: boolean, load: () => Promise<SideOffer[] | null>): { offer: SideOffer | null; dismiss: () => void } {
  const [offers, setOffers] = useState<SideOffer[] | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(() => readDismissed(storage()?.getItem(SIDE_OFFER_DISMISSED_KEY) ?? null));
  // One dismissal hides the card for this opening of the menu; the next card, if any, waits for the next opening.
  const [quiet, setQuiet] = useState(false);
  const loadedAt = useRef(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!open) { setQuiet(false); return; }
    // Read again at most every five minutes, so a card goes away soon after its need is met.
    if (Date.now() - loadedAt.current < 5 * 60_000) return;
    loadedAt.current = Date.now();
    load().then((list) => { if (mounted.current) setOffers(list ?? []); }).catch(() => { if (mounted.current) setOffers([]); });
  }, [open, load]);

  const offer = quiet || !offers ? null : firstSideOffer(offers, dismissed);
  const dismiss = useCallback(() => {
    if (!offer) return;
    const s = storage();
    const next = addDismissed(s?.getItem(SIDE_OFFER_DISMISSED_KEY) ?? null, offer.id);
    try { s?.setItem(SIDE_OFFER_DISMISSED_KEY, next); } catch { /* private mode: dismissed for now only */ }
    setDismissed(readDismissed(next));
    setQuiet(true);
  }, [offer]);
  return { offer, dismiss };
}
