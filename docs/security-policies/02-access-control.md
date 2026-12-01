# Access Control Policy

| | |
|---|---|
| Policy ID | POL-02 |
| Owner | Founder, Vision XIX Labs LLC (security owner) |
| Status | **Draft, 2026-12-01. Not yet adopted.** Becomes effective when the owner signs the adoption record in `README.md`. |
| Review | At least once a year, and after any security incident or major change |
| Applies to | Everyone with access to V19 production systems, source code or customer data, including contractors and AI agents acting for the company |

## Company systems
| System | Who has access | How access is protected |
|---|---|---|
| GitHub (source, CI, releases) | Owner; CI service identities | Owner account with two-factor authentication; branch protection and required checks on `main`; release environment needs owner approval |
| Vercel (hosting) | Owner | Two-factor authentication; deploy tokens stored only as CI secrets |
| Neon (database) | Owner; the application's own database role | Two-factor authentication; application uses a dedicated role; no shared personal credentials |
| Stripe (billing) | Owner | Two-factor authentication |
| Apple Developer, Microsoft Partner Center (signing, store) | Owner | Two-factor authentication; signing keys stored only as CI secrets |
| Cloud test accounts (AWS, Azure, GCP) | Owner; scoped test roles | Two-factor authentication on root/admin users; test roles limited to test resources |

## Rules
1. Every person has their own account. Shared logins are not allowed.
2. Two-factor authentication is required on every system above.
3. Access is granted for a stated purpose and removed when the purpose ends or the person leaves, the same day.
4. Secrets live in the platform secret stores (GitHub, Vercel). They are rotated when someone with access leaves, when exposure is suspected, and at least yearly for long-lived keys.
5. Automation and AI agents use scoped, expiring credentials and their actions are recorded.

## Access review
The security owner reviews who and what has access to each system above **every quarter**, removes anything unneeded, and records the review (date, systems checked, changes made) in `reviews/`.

## In the product
V19 enforces customer access with roles, SSO (OIDC/SAML) with domain proof, optional or required two-step sign-in, SCIM deprovisioning, and API keys that carry only their scopes and expire within 90 days. See `/docs/members` and `/docs/sso-setup`.
