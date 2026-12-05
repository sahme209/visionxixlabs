/**
 * Production service pricing (owner-approved 2026-11-29). Pure.
 *
 * Users, projects, targets, tenants, environments and deployments are free and unlimited.
 * A "production service" is a repository V19 deployed to a production environment in a calendar
 * month (UTC). The first 10 are free forever (25 for workspaces that signed up before charging
 * starts). Above that: $15 per service per month up to 100, $10 above 100, paid from the prepaid
 * wallet. The price is published now; nothing is charged before CHARGING_STARTS.
 */
export const SERVICE_PRICING = {
  version: "service_pricing_v1",
  approvedOn: "2026-11-29",
  /** First month that is charged (UTC). */
  chargingStarts: "2027-07-01",
  freeServices: 10,
  /** Workspaces created before chargingStarts keep this many free for life. */
  earlySignupFreeServices: 25,
  standardCentsPerService: 1_500,
  /** Services above this count are charged at volumeCentsPerService. */
  volumeThreshold: 100,
  volumeCentsPerService: 1_000,
} as const;

export interface ServiceCharge {
  month: string;
  services: number;
  freeServices: number;
  standardServices: number;
  volumeServices: number;
  /** What the month costs at list price. */
  listCents: number;
  /** What is actually charged: 0 before chargingStarts or during an import grace period. */
  chargedCents: number;
  reason: "charged" | "before_charging_starts" | "import_grace" | "within_free";
}

export const isEarlySignup = (workspaceCreatedAt: Date) => workspaceCreatedAt.getTime() < Date.parse(`${SERVICE_PRICING.chargingStarts}T00:00:00Z`);

/** Pure: the service charge for one workspace and month (YYYY-MM). */
export function serviceCharge(input: { month: string; services: number; workspaceCreatedAt: Date; importGraceUntil?: Date | null }): ServiceCharge {
  const services = Math.max(0, Math.floor(input.services));
  const freeServices = isEarlySignup(input.workspaceCreatedAt) ? SERVICE_PRICING.earlySignupFreeServices : SERVICE_PRICING.freeServices;
  const billable = Math.max(0, services - freeServices);
  // Services numbered above volumeThreshold (counting free ones) are at the volume rate.
  const volumeServices = Math.max(0, services - Math.max(SERVICE_PRICING.volumeThreshold, freeServices));
  const standardServices = billable - volumeServices;
  const listCents = standardServices * SERVICE_PRICING.standardCentsPerService + volumeServices * SERVICE_PRICING.volumeCentsPerService;
  const monthStart = Date.parse(`${input.month}-01T00:00:00Z`);
  let reason: ServiceCharge["reason"] = "charged";
  if (billable === 0) reason = "within_free";
  else if (monthStart < Date.parse(`${SERVICE_PRICING.chargingStarts}T00:00:00Z`)) reason = "before_charging_starts";
  else if (input.importGraceUntil && monthStart < input.importGraceUntil.getTime()) reason = "import_grace";
  return { month: input.month, services, freeServices, standardServices, volumeServices, listCents, chargedCents: reason === "charged" ? listCents : 0, reason };
}

/**
 * The early sign-up rule in one customer-facing sentence. /plans and /personal render this
 * constant; /docs/usage-billing repeats it literally (the support corpus reads literal text),
 * and a test keeps the three in step.
 */
export const EARLY_SIGNUP_RULE = "Workspaces created before 1 July 2027 keep 25 production services free for life." as const;

/** Public price list lines, for the plans page and docs. */
export const SERVICE_PRICE_LIST = [
  { what: "Users, projects, targets, tenants, environments and deployments", price: "Free, unlimited" },
  { what: "Production services, first 10", price: "Free forever (25 for workspaces created before 1 July 2027)" },
  { what: "Production services 11 to 100", price: "$15 per service per month, from your prepaid balance" },
  { what: "Production services above 100", price: "$10 per service per month" },
] as const;

/**
 * Pure: what the free part saved the workspace this month at list price — free services, plus a
 * charge that was waived (before charging starts, or during an import grace period). Shown on the
 * Usage page so customers see the value they already get, not only what they pay.
 */
export function serviceSavingsCents(charge: Pick<ServiceCharge, "services" | "freeServices" | "listCents" | "chargedCents" | "reason">): number {
  const freeUsed = Math.min(charge.services, charge.freeServices);
  const freeRate = freeUsed * SERVICE_PRICING.standardCentsPerService;
  const waived = charge.reason === "before_charging_starts" || charge.reason === "import_grace" ? Math.max(0, charge.listCents - charge.chargedCents) : 0;
  return freeRate + waived;
}
