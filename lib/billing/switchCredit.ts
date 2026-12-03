import { isPersonalMailDomain, mailDomain } from "@/lib/growth/workspaceAudience";

/**
 * Automatic switch credit (owner-approved 2026-11-29). Pure decision + constants.
 *
 * A company that runs 5 or more production services through V19 in a month earns $500 of AI
 * credit for that month, up to 5 months ($2,500). It is granted by the system with no form,
 * once per company email domain: the domain of the workspace owner's verified email, never a
 * personal-mail domain, and never a second time from another workspace with the same domain.
 * The credit expires 12 months after it is granted, like bonus credit.
 */
export const SWITCH_CREDIT = {
  monthlyCents: 50_000,
  maxGrants: 5,
  minProductionServices: 5,
  /** First usage month that can earn a grant. */
  firstMonth: "2026-12",
  validityMonths: 12,
  sku: "switch_credit",
} as const;

/** The company domain of a verified owner email, or null for personal mail or an unverified address. */
export function companyDomain(email: string | null | undefined, verified: boolean): string | null {
  if (!verified) return null;
  const domain = mailDomain(email);
  return domain && !isPersonalMailDomain(domain) ? domain : null;
}

export type SwitchCreditDecision =
  | { grant: true; month: string; cents: number; grantNumber: number }
  | { grant: false; reason: "before_program" | "too_few_services" | "no_company_domain" | "domain_used_elsewhere" | "all_grants_used" | "already_granted_for_month" };

export function decideSwitchCredit(input: {
  month: string;
  productionServices: number;
  domain: string | null;
  grantedMonths: readonly string[];
  domainGrantedToAnotherWorkspace: boolean;
}): SwitchCreditDecision {
  if (input.month < SWITCH_CREDIT.firstMonth) return { grant: false, reason: "before_program" };
  if (input.productionServices < SWITCH_CREDIT.minProductionServices) return { grant: false, reason: "too_few_services" };
  if (!input.domain) return { grant: false, reason: "no_company_domain" };
  if (input.domainGrantedToAnotherWorkspace) return { grant: false, reason: "domain_used_elsewhere" };
  if (input.grantedMonths.includes(input.month)) return { grant: false, reason: "already_granted_for_month" };
  if (input.grantedMonths.length >= SWITCH_CREDIT.maxGrants) return { grant: false, reason: "all_grants_used" };
  return { grant: true, month: input.month, cents: SWITCH_CREDIT.monthlyCents, grantNumber: input.grantedMonths.length + 1 };
}
