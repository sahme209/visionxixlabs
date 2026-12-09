/**
 * The confirm card for "approve this deploy for me once it's ready", asked in the Agent chat.
 *
 * The Agent's tool offer_approval_handoff only finds the request and checks it could be handed over. This card
 * shows what would happen and the six conditions, takes a reason, and only the person's own press on
 * "Hand it to the Agent" creates the hand-off, through the same route as Deployments → Approvals. "Not now"
 * hands nothing over. The rules are in lib/approvalHandoff/handoffKernel.ts and handoffOffer.ts.
 */
import { useEffect, useState } from "react";
import { Bot, Check } from "lucide-react";
import { desktopClient } from "../lib/desktopClient";
import { HANDOFF_OFFER_TOOL, readOffer, type HandoffOffer } from "../../../lib/approvalHandoff/handoffOffer";
import { NOTE_MAX, NOTE_MIN } from "../../../lib/approvalHandoff/handoffKernel";
import { handoffError } from "./deploy/ApprovalHandoffs";

export type OfferAction = { id: string; toolName: string; status: string; resultJson?: unknown };
type Offer = Extract<HandoffOffer, { kind: "approval_handoff_offer" }>;

export const isHandoffOfferAction = (action: { toolName: string }) => action.toolName === HANDOFF_OFFER_TOOL;

/** Pure: the newest valid offer in the conversation, with its action id, or null. */
export function latestHandoffOffer(actions: ReadonlyArray<OfferAction>): { actionId: string; offer: Offer } | null {
  for (let index = actions.length - 1; index >= 0; index -= 1) {
    const action = actions[index];
    if (!isHandoffOfferAction(action) || action.status !== "executed") continue;
    const offer = readOffer(action.resultJson);
    if (offer) return { actionId: action.id, offer };
  }
  return null;
}

/** Pure: the one-line summary the card leads with. */
export function offerHeadline(offer: Offer): string {
  return offer.mode === "request"
    ? `Approve ${offer.repositoryFullName}@${offer.commit.slice(0, 7)} to ${offer.environment} for you, once it's ready`
    : `Approve your share of deploys to ${offer.environment}${offer.repositoryFullName ? ` (${offer.repositoryFullName})` : ""} for ${offer.days} day${offer.days === 1 ? "" : "s"}, up to ${offer.maxUses}`;
}

export function ApprovalHandoffOfferCard({ actionId, offer }: { actionId: string; offer: Offer }) {
  const [note, setNote] = useState("");
  const [state, setState] = useState<"open" | "saving" | "done" | "dismissed">("open");
  const [error, setError] = useState<string | null>(null);

  // A card reopened later says so if this request was already handed over.
  useEffect(() => {
    setState("open"); setError(null); setNote("");
    if (offer.mode !== "request") return;
    let cancelled = false;
    void desktopClient.listApprovalHandoffs().then((r) => { if (!cancelled && r.ok && r.data.byRequest[offer.requestId]?.status === "active") setState("done"); });
    return () => { cancelled = true; };
  }, [actionId, offer.mode, offer.mode === "request" ? offer.requestId : offer.environmentId]);

  if (state === "dismissed") return null;
  const reasonOk = note.trim().length >= NOTE_MIN;

  const handOver = async () => {
    if (!reasonOk || state === "saving") return;
    setState("saving"); setError(null);
    const r = offer.mode === "request"
      ? await desktopClient.handOffApproval(offer.requestId, note.trim())
      : await desktopClient.handOffStanding({ environmentId: offer.environmentId, ...(offer.repositoryFullName ? { repositoryFullName: offer.repositoryFullName } : {}), days: offer.days, maxUses: offer.maxUses, maxFiles: offer.maxFiles, allowMigrations: false, note: note.trim() });
    if (r.ok) setState("done");
    else { setState("open"); setError(handoffError(r.error)); }
  };

  return (
    <section aria-label="Hand an approval to the Agent" className="agent-plan-signoff agent-handoff-offer">
      <p className="agent-plan-signoff-title flex items-center gap-2"><Bot size={14} aria-hidden="true" />{offerHeadline(offer)}</p>
      {state === "done" ? (
        <p className="agent-plan-signoff-note flex items-center gap-2" role="status"><Check size={12} aria-hidden="true" />Handed over. The Agent approves as you only when all six hold, and emails you if anything new comes up. Take it back any time in Deployments → Approvals → Handed to the Agent.</p>
      ) : (
        <>
          <p className="agent-plan-signoff-note">
            {offer.mode === "request" ? `${offer.requester ? `Requested by ${offer.requester}. ` : ""}` : `At most ${offer.maxFiles} changed files and no database migrations. `}
            It counts as your approval, never a second person, and nothing is handed over until you press the button. The Agent approves only when:
          </p>
          <ul className="agent-handoff-conditions" aria-label="What the Agent checks">
            {offer.conditions.map((c) => <li key={c}>{c}</li>)}
          </ul>
          <label className="agent-handoff-reason">
            <span>Your reason (recorded with your name on the approval)</span>
            <input className="input" value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} placeholder="For example: reviewed the diff with Dana, fine to ship once checks pass" />
          </label>
          {error && <p className="agent-handoff-error" role="alert">{error}</p>}
          <div className="agent-plan-signoff-actions">
            <button type="button" className="btn-primary btn-sm" disabled={!reasonOk || state === "saving"} onClick={() => void handOver()}>{state === "saving" ? "Handing over…" : "Hand it to the Agent"}</button>
            <button type="button" className="btn-secondary btn-sm" disabled={state === "saving"} onClick={() => setState("dismissed")}>Not now</button>
          </div>
          {!reasonOk && <p className="agent-handoff-hint">Add a short reason to continue.</p>}
        </>
      )}
    </section>
  );
}
