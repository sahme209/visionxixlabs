/**
 * The confirm card for "book me a deploy slot", asked in the Agent chat.
 *
 * The Agent's tool offer_deploy_slot only checks the time the way the booking does. This card shows the slot
 * and any warning, and only the person's press on "Book it" books it, through the same route as Deployments
 * → Calendar, where it is checked again under the environment's lock. "Not now" books nothing. The rules are
 * in lib/deployCalendar/slotOffer.ts.
 */
import { useEffect, useState } from "react";
import { CalendarClock, Check } from "lucide-react";
import { desktopClient } from "../lib/desktopClient";
import { CALENDAR_ERRORS, dayAndTime } from "../../../lib/deployCalendar/calendarKernel";
import { SLOT_OFFER_TOOL, readSlotOffer, type SlotOffer } from "../../../lib/deployCalendar/slotOffer";

type Offer = Extract<SlotOffer, { kind: "deploy_slot_offer" }>;
export type SlotOfferAction = { id: string; toolName: string; status: string; resultJson?: unknown };

export const isSlotOfferAction = (action: { toolName: string }) => action.toolName === SLOT_OFFER_TOOL;

/** Pure: the newest valid slot offer in the conversation, with its action id, or null. */
export function latestSlotOffer(actions: ReadonlyArray<SlotOfferAction>): { actionId: string; offer: Offer } | null {
  for (let index = actions.length - 1; index >= 0; index -= 1) {
    const action = actions[index];
    if (action.toolName !== SLOT_OFFER_TOOL || action.status !== "executed") continue;
    const offer = readSlotOffer(action.resultJson);
    if (offer) return { actionId: action.id, offer };
  }
  return null;
}

/** Pure: the one-line summary the card leads with. */
export function slotOfferHeadline(offer: Offer, now: Date): string {
  const mins = Math.round((Date.parse(offer.endsAt) - Date.parse(offer.startsAt)) / 60_000);
  return `Book "${offer.title}" on ${offer.environment}, ${dayAndTime(offer.startsAt, now)} for ${mins} minutes`;
}

export function DeploySlotOfferCard({ actionId, offer, now = new Date() }: { actionId: string; offer: Offer; now?: Date }) {
  const [state, setState] = useState<"open" | "saving" | "done" | "dismissed">("open");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setState("open"); setError(null); }, [actionId]);
  if (state === "dismissed") return null;
  const past = Date.parse(offer.endsAt) <= now.getTime();

  const book = async () => {
    if (state === "saving" || past) return;
    setState("saving"); setError(null);
    const r = await desktopClient.bookDeploySlot({ environmentId: offer.environmentId, title: offer.title, startsAt: offer.startsAt, endsAt: offer.endsAt, ...(offer.repositoryFullName ? { repositoryFullName: offer.repositoryFullName } : {}) });
    if (r.ok) setState("done");
    else { setState("open"); setError(CALENDAR_ERRORS[r.error] ?? "The slot couldn't be booked. Try again, or book it in Deployments → Calendar."); }
  };

  return (
    <section aria-label="Book a deploy slot" className="agent-plan-signoff agent-handoff-offer">
      <p className="agent-plan-signoff-title flex items-center gap-2"><CalendarClock size={14} aria-hidden="true" />{slotOfferHeadline(offer, now)}</p>
      {state === "done" ? (
        <p className="agent-plan-signoff-note flex items-center gap-2" role="status"><Check size={12} aria-hidden="true" />Booked. It is on the team's calendar under your name, and you get one email when it opens.</p>
      ) : (
        <>
          <p className="agent-plan-signoff-note">
            {offer.slotRequired ? `${offer.environment} takes deploys only in a booked slot, so this is when your deploy can go out. ` : "A slot is a plan, not a permission: the usual checks still decide. "}
            Nothing is booked until you press Book it, and the calendar checks the time again then. For another time, just ask.
          </p>
          {offer.warnings.length > 0 && <ul className="agent-handoff-conditions" aria-label="Worth knowing">{offer.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          {past && <p className="agent-handoff-error" role="alert">This time has passed. Ask the Agent for a new one.</p>}
          {error && <p className="agent-handoff-error" role="alert">{error}</p>}
          <div className="agent-plan-signoff-actions">
            <button type="button" className="btn-primary btn-sm" disabled={state === "saving" || past} onClick={() => void book()}>{state === "saving" ? "Booking…" : "Book it"}</button>
            <button type="button" className="btn-secondary btn-sm" disabled={state === "saving"} onClick={() => setState("dismissed")}>Not now</button>
          </div>
        </>
      )}
    </section>
  );
}
