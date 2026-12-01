# Incident Response Plan

| | |
|---|---|
| Policy ID | POL-04 |
| Owner | Founder, Vision XIX Labs LLC (security owner) |
| Status | **Draft, 2026-12-01. Not yet adopted.** Becomes effective when the owner signs the adoption record in `README.md`. |
| Review | At least once a year, and after any security incident or major change |
| Applies to | Everyone with access to V19 production systems, source code or customer data, including contractors and AI agents acting for the company |

## What counts as an incident
Any event that affects, or may affect, the confidentiality, integrity or availability of V19 or customer data. Examples: an exposed credential, unauthorized access, data sent to the wrong customer, a compromised dependency or signing key, a prolonged outage, or a vulnerability report that proves exploitable.

## Severity
| Level | Meaning | Response time |
|---|---|---|
| SEV1 | Confirmed customer data exposure, compromise of production or signing keys, or full outage | Start within 1 hour |
| SEV2 | Likely exposure, partial outage, exploitable vulnerability with no known exploitation | Start within 4 hours |
| SEV3 | Contained issue, no customer impact | Next business day |

## Steps
1. **Detect and record.** Open an incident record (`incidents/YYYY-MM-DD-short-name.md`) with the time, how it was found and who is handling it.
2. **Contain.** Revoke or rotate exposed credentials, disable the affected feature or route, roll back the deploy, or block the attacker, whichever stops the harm fastest.
3. **Assess.** Work out what data and which customers were affected, and since when. Preserve logs and evidence before changing them.
4. **Notify.** For confirmed exposure of customer data, notify affected customers without undue delay and **within 72 hours** of confirmation, with what happened, what data, what we did and what they should do. Meet any stricter contractual or legal deadline. Update the status page for outages.
5. **Recover.** Restore service from a known good version or backup and confirm it works.
6. **Learn.** Within 5 business days, write a short review: timeline, root cause, what worked, and the follow-up actions with owners and dates. Track the actions to completion.

## Contacts
- Security reports come in through `https://visionxixlabs.com/contact?intent=security` and `/.well-known/security.txt`.
- Vendor security contacts: Vercel, Neon, Stripe, GitHub, Apple and Microsoft support portals.

## Testing
Run a tabletop exercise of this plan at least once a year (for example: "the GitHub release key is leaked") and record it in `reviews/`.
