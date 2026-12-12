"use client";
/** The side menu's one card in the cockpit (☰). Actions go to the cockpit page and close the menu. */
import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { SideOfferCard } from "@/components/billing/SideOfferCard";
import type { SideOffer } from "@/lib/billing/sideOfferCard";
import { useSideOffer } from "@/lib/billing/useSideOffer";

export function CockpitSideOffer({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const router = useRouter();
  const load = useCallback(async (): Promise<SideOffer[] | null> => {
    const res = await fetch("/api/control/side-offer", { cache: "no-store" });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; offers?: SideOffer[] } | null;
    return res.ok && json?.ok && Array.isArray(json.offers) ? json.offers : null;
  }, []);
  const { offer, dismiss } = useSideOffer(open, load);
  if (!offer) return null;
  return <SideOfferCard offer={offer} onDismiss={dismiss} onOpen={(href) => { onNavigate(); router.push(href); }} />;
}
