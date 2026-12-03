/**
 * What a procurement or accounts-payable team needs to add Vision XIX Labs as a supplier.
 * "missing" means we do not have it to hand over today, and the page says so instead of
 * implying it exists. When a document becomes available, change its status and detail here.
 */

export type VendorItemStatus = "provided" | "on_request" | "missing";

export interface VendorItem {
  readonly label: string;
  readonly status: VendorItemStatus;
  readonly detail: string;
  readonly href?: string;
}

export const VENDOR_PROFILE_LAST_REVIEWED = "2026-12-03";

export const VENDOR_PROFILE: ReadonlyArray<VendorItem> = [
  { label: "Legal name", status: "provided", detail: "Vision XIX Labs LLC" },
  { label: "Entity type", status: "provided", detail: "Limited liability company organized in Georgia, United States" },
  { label: "Business address", status: "provided", detail: "262 Quay Dr, Lawrenceville, GA 30044, United States" },
  { label: "Product", status: "provided", detail: "V19: deployment governance software, sold as a subscription with prepaid AI credit" },
  { label: "Contacts", status: "provided", detail: "Support and billing: support@visionxixlabs.com. Security: the Security topic on the contact page.", href: "/contact?intent=security" },
  { label: "Form W-9 (US taxpayer ID)", status: "missing", detail: "Vision XIX Labs LLC is a US company and provides a Form W-9, not a W-8. It is not published here because it contains the taxpayer ID; ask through the contact page and it is sent to your accounts payable team directly once signed." },
  { label: "Certificate of insurance", status: "missing", detail: "No general liability or cyber insurance certificate is on file yet. If your onboarding requires one, tell us the coverage you need." },
  { label: "DUNS / SAM UEI", status: "missing", detail: "Not registered yet. V19 is not available on US government contract vehicles." },
  { label: "Payment methods", status: "provided", detail: "Card through Stripe. After 3 paid months, owners can add credit and pay a net-30 Stripe invoice by bank transfer or card.", href: "/docs/usage-billing" },
  { label: "Customer agreement", status: "provided", detail: "Terms of Service: a software subscription agreement governed by Georgia law.", href: "/terms" },
  { label: "Privacy policy", status: "provided", detail: "How personal data is collected and used.", href: "/privacy" },
  { label: "Data processing agreement (DPA)", status: "provided", detail: "A DPA template with EU Standard Contractual Clauses and the UK addendum is published; it binds once both parties sign. We can also review your own DPA.", href: "/trust/dpa" },
  { label: "Security questionnaire", status: "provided", detail: "SIG Lite / CAIQ-style answers, downloadable as CSV.", href: "/trust#security-review" },
  { label: "Information security policies", status: "provided", detail: "Seven written policies (information security, access control, change management, incident response, risk assessment, vendor management, business continuity), version 1 adopted on 2026-12-01, free to download. Policy adoption is not an audit.", href: "/trust#policies" },
  { label: "CSA STAR Level 1 (CAIQ v4.1)", status: "provided", detail: "Self-assessment answers to all 283 CAIQ v4.1 questions, submitted to the CSA STAR registry on 2026-12-03. Level 1 is self-attested, not audited; the registry listing appears after CSA's review.", href: "/trust#csa-star" },
  { label: "SOC 2 or ISO 27001 report", status: "missing", detail: "No independent certification or active audit. A self-assessment against the SOC 2 criteria is published, clearly marked as not audited.", href: "/trust#soc2-self-assessment" },
  { label: "Accessibility report (VPAT)", status: "provided", detail: "Self-evaluated WCAG 2.2 AA conformance report covering the website, signed-in web app and desktop app screens, laid out like a VPAT. Not a third-party audit; untested criteria are listed as such.", href: "/trust#accessibility" },
  { label: "IT deployment guide", status: "provided", detail: "Packages, silent install, MDM settings and file verification.", href: "/docs/enterprise-deployment" },
];

const STATUS_TEXT: Record<VendorItemStatus, string> = { provided: "Provided", on_request: "On request", missing: "Not available yet" };

export function vendorStatusText(status: VendorItemStatus): string {
  return STATUS_TEXT[status];
}
