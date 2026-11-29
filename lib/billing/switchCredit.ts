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

const PERSONAL_MAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com",
  "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net",
  "mail.com", "yandex.com", "yandex.ru", "zoho.com", "fastmail.com", "hey.com", "tutanota.com", "qq.com", "163.com",
]);

/** The company domain of a verified owner email, or null for personal mail or an unverified address. */
export function companyDomain(email: string | null | undefined, verified: boolean): string | null {
  if (!email || !verified) return null;
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain) || PERSONAL_MAIL.has(domain)) return null;
  return domain;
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
