/**
 * The one card at the bottom of the side menu, shared by the cockpit and the desktop app. Purely
 * presentational and dependency-free (the desktop app builds it without the root packages): the app decides what the links do (a page in the cockpit, the browser on desktop).
 * Rules for which card shows are in lib/billing/sideOffer.ts.
 */
import type { SideOffer } from "../../lib/billing/sideOfferCard";
import "./sideOffer.css";

export function SideOfferCard({ offer, onOpen, onDismiss }: { offer: SideOffer; onOpen: (href: string) => void; onDismiss: () => void }) {
  const headingId = `side-offer-${offer.kind}`;
  return (
    <section className="so" aria-labelledby={headingId} data-kind={offer.kind}>
      <div className="so-head">
        <h2 id={headingId} className="so-title">{offer.title}</h2>
        {offer.badge ? <span className="so-new">{offer.badge}</span> : null}
        <button type="button" className="so-close" aria-label={`Dismiss ${offer.title}`} title="Dismiss" onClick={onDismiss}><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg></button>
      </div>
      <p className="so-body">{offer.body}</p>
      <button type="button" className="so-action" onClick={() => onOpen(offer.action.href)}>{offer.action.label}</button>
      {offer.free ? <button type="button" className="so-free" onClick={() => onOpen(offer.free!.href)}>{offer.free.label}</button> : null}
    </section>
  );
}
