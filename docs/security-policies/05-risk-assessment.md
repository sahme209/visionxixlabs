# Risk Assessment Policy

| | |
|---|---|
| Policy ID | POL-05 |
| Owner | Founder, Vision XIX Labs LLC (security owner) |
| Status | **Draft, 2026-12-01. Not yet adopted.** Becomes effective when the owner signs the adoption record in `README.md`. |
| Review | At least once a year, and after any security incident or major change |
| Applies to | Everyone with access to V19 production systems, source code or customer data, including contractors and AI agents acting for the company |

## Process
At least once a year, and before a major architecture change, the security owner:
1. Lists the assets (systems, data, keys) and threats to them.
2. Rates each risk for likelihood (1–5) and impact (1–5); the score is the product.
3. Chooses a treatment for each: reduce, transfer (for example, insurance or a vendor), avoid, or accept. Risks scoring 15 or more cannot be accepted without a dated plan to reduce them.
4. Records the result in the risk register below and reviews progress each quarter.

## Initial risk register (2026-12-01)
| # | Risk | L | I | Score | Treatment |
|---|---|---|---|---|---|
| R1 | Single person holds all admin access (key-person risk; no second approver) | 4 | 5 | 20 | Reduce: documented break-glass access with a trusted second person; hire or contract a second engineer |
| R2 | Compromise of the owner's accounts (GitHub, Vercel, Neon, Apple) | 2 | 5 | 10 | Reduce: hardware-key two-factor on all admin accounts; quarterly access review |
| R3 | Signing key or CI secret leak | 2 | 5 | 10 | Reduce: secrets only in CI secret stores, release approval gate, provenance attestations; rotate on suspicion |
| R4 | Vulnerable or malicious dependency | 3 | 4 | 12 | Reduce: lockfiles, dependency audit on every change, reviewed update PRs, SBOM per release |
| R5 | Cross-tenant data exposure through an application bug | 2 | 5 | 10 | Reduce: organization access checks on every route, tests; add independent penetration test |
| R6 | Database loss or corruption | 2 | 5 | 10 | Reduce: provider point-in-time restore and snapshots; test a restore twice a year (POL-07) |
| R7 | Hosting or database provider outage | 3 | 3 | 9 | Accept for now (no SLA offered); public status page |
| R8 | AI provider retains or misuses prompt data | 2 | 3 | 6 | Reduce: customer choice of provider, own keys, AI off switch; subprocessor list |
| R9 | No insurance for a security incident | 3 | 4 | 12 | Transfer: obtain cyber liability insurance once revenue allows |
| R10 | Inaccurate public security claims | 2 | 4 | 8 | Reduce: claims kept in code-reviewed data files with tests; trust page names gaps |
