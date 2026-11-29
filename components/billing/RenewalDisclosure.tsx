/**
 * Automatic-renewal terms shown right next to every subscribe button (California and similar
 * automatic-renewal laws require them in visual proximity to the consent). Keep the wording plain
 * and complete: that it renews, how often, at what price, until when, and how to cancel.
 */
export function renewalText(input: { interval: "monthly" | "annual"; pricePerUserCents?: number | null; planName?: string }): string {
  const period = input.interval === "annual" ? "year" : "month";
  const price = typeof input.pricePerUserCents === "number" && input.pricePerUserCents > 0
    ? ` at $${(input.pricePerUserCents / 100).toFixed(2).replace(/\.00$/, "")} per user per ${input.interval === "annual" ? "month, billed yearly" : "month"}`
    : ", at the price shown at checkout";
  return `${input.planName ? `${input.planName} is a subscription. It` : "This subscription"} renews automatically every ${period}${price}, until you cancel. Cancel anytime in Usage & billing; you keep access until the end of the period you paid for.`;
}

export function RenewalDisclosure(props: { interval: "monthly" | "annual"; pricePerUserCents?: number | null; planName?: string; className?: string }) {
  return <p className={props.className ?? "mt-2 text-xs leading-5 text-zinc-400"} data-renewal-terms>{renewalText(props)}</p>;
}
