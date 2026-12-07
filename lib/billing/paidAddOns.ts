/**
 * Paid add-ons that sit inside the free product (memo 2026-12-05,
 * https://claude.ai/artifact/7m1sJDbB3vsGFHqWiPeidL). Pure.
 *
 * The core stays free. An add-on is offered only at the moment a customer needs it, with the price
 * on the button and the free path next to it. Nothing that is free today becomes paid.
 *
 * Every price here is a PROPOSAL until the owner approves it. Add-ons stay hidden from customers
 * and cannot be bought until V19_PAID_ADDONS=on, because showing a new price is a live price change.
 */
import { subprocessorInUse } from "@/lib/trust/documentLibrary";
import { AWS_SUBPROCESSOR } from "@/lib/trust/trustCenter";


export type PaidAddOnKey = "auditor_room" | "managed_servers" | "build_minutes" | "sealed_archive" | "standby_code_copy" | "ai_top_up_in_flow";
export type PaidAddOnStage = "built" | "planned" | "exists";

export interface PaidAddOn {
  key: PaidAddOnKey;
  rank: number;
  name: string;
  /** One customer-facing line with the price, exactly as the offer shows it. */
  priceLine: string;
  /** Where in the product the offer appears. */
  placement: string;
  /** The free path shown next to the paid one. */
  freePath: string;
  stage: PaidAddOnStage;
}

export const AUDITOR_ROOM = {
  sku: "auditor_room",
  priceCents: 29_900,
  /** The room stays open this many days after payment. */
  openDays: 90,
  /** The largest sample an auditor can draw in one go. */
  maxSampleSize: 250,
  defaultSampleSize: 25,
} as const;

export const PAID_ADD_ONS: readonly PaidAddOn[] = [
  { key: "auditor_room", rank: 1, name: "Auditor Room", priceLine: "$299 per audit period (90 days), paid once by card, no renewal, full refund if your auditor never opens it", placement: "Audit & security, Evidence for auditors, under the regulator evidence pack", freePath: "Download the pack yourself and send it", stage: "built" },
  { key: "managed_servers", rank: 2, name: "V19-run servers", priceLine: "Small $29, Medium $59, Large $119 for 30 days, paid by card, no automatic renewal", placement: "Hosting, Servers, \"Let V19 run a server\"", freePath: "Run it on your own server", stage: "built" },
  { key: "build_minutes", rank: 3, name: "V19 build minutes", priceLine: "Linux 2-core $0.008/minute, 4-core $0.016/minute, macOS $0.16/minute; first 1,000 Linux minutes free each month", placement: "The pipeline speed card when runs wait for a runner", freePath: "Your own runners or GitHub's", stage: "planned" },
  { key: "sealed_archive", rank: 4, name: "Sealed 7-year archive", priceLine: "$290 for 12 months, paid once by card, no renewal; everything archived stays locked for seven years", placement: "Audit & security, Streams & retention, when removal waits for a copy outside V19 or retention is six years or more", freePath: "Stream the audit trail to your own bucket", stage: "built" },
  { key: "standby_code_copy", rank: 5, name: "Standby code copy", priceLine: "$5 per repository per month", placement: "Repositories, and the banner when GitHub reports an outage", freePath: "Stay on GitHub only", stage: "planned" },
  { key: "ai_top_up_in_flow", rank: 6, name: "AI top-up in the moment", priceLine: "Existing credit packs from $10 at the published rate card", placement: "When an agent run stops for credit", freePath: "Bring your own key, or the local model", stage: "exists" },
];

/** Paid add-ons are offered and can be bought only after the owner turns them on. */
export function paidAddOnsLive(env: Record<string, string | undefined> = process.env): boolean {
  return env.V19_PAID_ADDONS === "on";
}

/**
 * The add-ons a customer can actually buy right now: built, switched on, and (for V19-run servers
 * and the sealed archive) separately approved, because each one's price is its own live price change.
 */
export function offeredPaidAddOns(env: Record<string, string | undefined> = process.env, now: Date = new Date()): PaidAddOn[] {
  if (!paidAddOnsLive(env)) return [];
  const awsInUse = subprocessorInUse(AWS_SUBPROCESSOR, now);
  return PAID_ADD_ONS.filter((a) => a.stage === "built" && (a.key !== "managed_servers" || (env.V19_MANAGED_SERVERS === "on" && awsInUse)) && (a.key !== "sealed_archive" || (env.V19_SEALED_ARCHIVE === "on" && awsInUse)));
}

export const usdWhole = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/** The button text: the price and what it covers, nothing hidden. */
export const SEALED_ARCHIVE_BUTTON = "Start the sealed archive, $290 for 12 months" as const;
export const AUDITOR_ROOM_BUTTON = `Open auditor room, ${usdWhole(AUDITOR_ROOM.priceCents)}` as const;
