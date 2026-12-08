/**
 * The receipt for one Agent request, in dollars and cents. Pure.
 *
 * Every model call an Agent request makes places a credit hold (AIUsageReservation) whose
 * correlation id starts with the request's id. A hold settles at the real price (never more than
 * the hold), is released when nothing was charged, or waits briefly for the provider's receipt.
 * This turns those rows into one line the person can trust: what this request cost, or what it has
 * cost so far and the most that is still settling. It never shows a price it can't stand behind:
 * a pending hold is a ceiling ("at most"), not a charge.
 *
 * Rule 6 of the purchase memo (https://claude.ai/artifact/P8pYW4RYV1Tqfr5HKmFm7s): every dollar
 * leaves a receipt, in the customer's unit.
 */

export interface ReceiptHold {
  status: string;
  reservedCents: number;
  settledCents: number | null;
}

export interface RequestReceipt {
  /** Settled charges, final. */
  chargedCents: number;
  /** Holds still waiting for the provider's receipt: the most they can still add. */
  settlingAtMostCents: number;
  /** Model calls that settled or are settling (released holds charged nothing and are not counted). */
  calls: number;
}

const SETTLING = new Set(["reserved", "pending_settlement", "dispatch_unknown"]);

/** The correlation id an Agent request uses; model calls hang off it as `<id>:<n>`. */
export const AGENT_REQUEST_REF = /^agent_msg_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function requestReceipt(holds: readonly ReceiptHold[]): RequestReceipt {
  let chargedCents = 0;
  let settlingAtMostCents = 0;
  let calls = 0;
  for (const hold of holds) {
    if (hold.status === "settled" && Number.isSafeInteger(hold.settledCents) && (hold.settledCents ?? 0) >= 0) {
      chargedCents += hold.settledCents ?? 0;
      calls += 1;
    } else if (SETTLING.has(hold.status) && Number.isSafeInteger(hold.reservedCents) && hold.reservedCents > 0) {
      settlingAtMostCents += hold.reservedCents;
      calls += 1;
    }
  }
  return { chargedCents, settlingAtMostCents, calls };
}

/** "4¢", "$1.20". Under a dollar reads in cents, the unit a single step is priced in. */
export function moneyText(cents: number): string {
  if (cents < 100) return `${cents}¢`;
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars.toLocaleString("en-US")}` : `$${dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * One sentence for the request. With the workspace's own provider key the charge is V19's 10% fee,
 * also paid from AI credit, so the same words hold.
 */
export function receiptText(receipt: RequestReceipt): string {
  const what = "This request";
  const calls = `${receipt.calls} model ${receipt.calls === 1 ? "call" : "calls"}`;
  if (receipt.calls === 0) return "Nothing was charged for this request.";
  if (receipt.settlingAtMostCents === 0) {
    return receipt.chargedCents === 0
      ? `${what}: nothing charged (${calls}).`
      : `${what}: ${moneyText(receipt.chargedCents)} of AI credit (${calls}).`;
  }
  const sofar = receipt.chargedCents > 0 ? `${moneyText(receipt.chargedCents)} so far, ` : "";
  return `${what}: ${sofar}at most ${moneyText(receipt.settlingAtMostCents)} ${sofar ? "more " : ""}still settling (${calls}). You're never charged more than the hold.`;
}
