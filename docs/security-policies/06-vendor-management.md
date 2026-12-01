# Vendor Management Policy

| | |
|---|---|
| Policy ID | POL-06 |
| Owner | Founder, Vision XIX Labs LLC (security owner) |
| Status | **Draft, 2026-12-01. Not yet adopted.** Becomes effective when the owner signs the adoption record in `README.md`. |
| Review | At least once a year, and after any security incident or major change |
| Applies to | Everyone with access to V19 production systems, source code or customer data, including contractors and AI agents acting for the company |

## Before using a new vendor that will process customer data
1. Check its security posture: a current SOC 2 Type II or ISO 27001 report, or an equivalent, and its data location.
2. Confirm a data processing agreement or terms that cover confidentiality, breach notification and deletion.
3. Use only the access and data the purpose requires.
4. Add it to the subprocessor list on the trust page **before** customer data flows to it.

## Current subprocessors
| Vendor | Purpose | Assurance on file |
|---|---|---|
| Vercel | Website and API hosting | SOC 2 Type II (vendor-published) |
| Neon | PostgreSQL database | SOC 2 Type II (vendor-published) |
| Stripe | Billing | PCI DSS Level 1, SOC 2 (vendor-published) |
| Resend | Transactional email | To review |
| AI model providers (directly or via Vercel AI Gateway), DeepInfra | AI features the customer chooses | Provider terms; customer can select, restrict or disable |
| GitHub | Source, CI and release file hosting | SOC 2 Type II (vendor-published) |

## Ongoing
- Review each vendor once a year: is it still needed, is its report current, has its data handling changed. Record the review in `reviews/`.
- Remove vendors that are no longer used and update the subprocessor list the same day.
- Customers are told about new subprocessors through the trust page; enterprise contracts may require advance notice.
