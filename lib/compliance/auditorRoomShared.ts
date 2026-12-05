/** Auditor Room state and labels, safe to import in the browser (no Node modules). */
export type AuditorRoomState = "awaiting_payment" | "open" | "closed" | "expired" | "refunded" | "payment_failed";

export const AUDITOR_ROOM_STATE_LABEL: Record<AuditorRoomState, string> = {
  awaiting_payment: "Waiting for payment",
  open: "Open",
  closed: "Closed",
  expired: "Expired",
  refunded: "Refunded, closed",
  payment_failed: "Payment did not go through",
};
