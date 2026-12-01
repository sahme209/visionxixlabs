# Information Security Policy

| | |
|---|---|
| Policy ID | POL-01 |
| Owner | Founder, Vision XIX Labs LLC (security owner) |
| Status | **Draft, 2026-12-01. Not yet adopted.** Becomes effective when the owner signs the adoption record in `README.md`. |
| Review | At least once a year, and after any security incident or major change |
| Applies to | Everyone with access to V19 production systems, source code or customer data, including contractors and AI agents acting for the company |

## Purpose
Set out how Vision XIX Labs protects V19, its customers' data and its own systems, and point to the specific policies that carry it out.

## Principles
1. **Least privilege.** People, keys and agents get only the access the task needs, for as long as it needs it.
2. **Controls in code first.** Where a rule can be enforced by the product or the pipeline (types, required checks, approvals), it is, rather than relying on memory.
3. **Evidence by default.** Security-relevant actions leave a record: audit log entries, pull requests, CI runs, release attestations.
4. **Honest claims.** Public statements about security describe what is implemented and verified, and name the gaps. No certification or audit is claimed unless a report exists.
5. **Customer data stays scoped.** Customer data is used only to provide the service, never to train models, and only through the subprocessors listed on the trust page.

## Data classification
| Class | Examples | Handling |
|---|---|---|
| Restricted | Customer connector credentials, AI provider keys, signing keys, database credentials, session secrets | Encrypted at rest (AES-256-GCM for stored credentials), never logged, never in source control, held only in the platform secret stores |
| Confidential | Customer workspace records, audit logs, billing records | Access through the product's role checks; exported only by the customer's owner |
| Internal | Source code, CI logs, internal docs | Repository access limited to the owner and approved automation |
| Public | Website, docs, release files, trust page | Reviewed for accuracy before publishing |

## Related policies
POL-02 Access Control · POL-03 Change Management · POL-04 Incident Response · POL-05 Risk Assessment · POL-06 Vendor Management · POL-07 Business Continuity and Disaster Recovery

## Acceptable use
- Company systems are used for company work. Production data is not copied to personal devices or personal accounts.
- Credentials are never shared in chat, email or tickets. If one is exposed, treat it as an incident (POL-04).
- Devices used for company work have full-disk encryption, a screen lock and current OS updates.

## Exceptions
Any exception is written down with the reason, the risk accepted and an expiry date, and approved by the security owner.
