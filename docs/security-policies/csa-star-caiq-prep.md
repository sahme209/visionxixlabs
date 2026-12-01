# CSA STAR Level 1 — CAIQ answer preparation

Prepared 2026-12-01 for a free, self-attested STAR Level 1 listing on the Cloud Security Alliance registry.

**How to use this.** The official CAIQ (v4) is a spreadsheet from CSA with about 260 questions. They are grouped under the 17 Cloud Controls Matrix (CCM) domains below. For each question, answer Yes / No / NA. Then fill in "CSP implementation description" with the matching text from this file. Where a control is provided by a vendor, mark it as shared or third-party owned: hosting on Vercel, the database on Neon (AWS us-east-1), payments on Stripe.

**Rules for answering.**
- Answer **No** when a policy exists only as a draft. POL-01 to POL-07 were adopted on 2026-12-01 (version 1, see `README.md`), so questions asking whether a policy exists and is approved can be answered **Yes**. Questions about acknowledgments, testing or completed reviews still need evidence in `reviews/`.
- Never answer Yes to a question about an independent audit, certification or penetration test.
- Keep answers consistent with the trust page (`/trust`): the security questionnaire, the SOC 2 self-assessment and the subprocessors list.

**Who does what.** The owner creates the CSA account and submits. The listing is public, so the answers will be visible to anyone.

| Domain | Answer direction | Implementation text to use |
|---|---|---|
| **A&A** Audit & Assurance | Mostly **No** | No independent audit or certification. A self-assessment against the SOC 2 Trust Services Criteria is published at /trust#soc2-self-assessment, with known gaps. |
| **AIS** Application & Interface Security | **Yes**, with partial items | Every change goes through a pull request with required type checks and tests, enforced by a repository ruleset. Dependency audits run on every change. API access uses scoped, expiring keys. Input to APIs is validated with closed-union types. No third-party penetration test (answer **No** there). |
| **BCR** Business Continuity & Operational Resilience | **Partial** | Point-in-time restore and snapshots on the managed database. Previous deployments can be promoted back. Continuity plan POL-07: RPO 24h, RTO 24h. Restore testing is twice a year per plan; answer **No** until the first test is recorded. No uptime SLA. |
| **CCC** Change Control & Configuration | **Yes** | POL-03. Repository ruleset requires pull requests and passing checks on `main`, with no force push or bypass. Releases are built in CI from tagged source, signed, published with an SBOM and build provenance, and approved by the owner. |
| **CEK** Cryptography & Key Management | **Yes**, partial | TLS in transit. Connector credentials and customer AI keys use AES-256-GCM application-level encryption before storage. The database provider encrypts data at rest. Signing keys are kept only in CI secret stores. No customer-managed keys (answer **No**). No HSM of our own. |
| **DCS** Datacenter Security | **NA / inherited** | No company-operated data centers. Physical security is provided by Vercel and Neon on AWS; refer to their SOC 2 reports. |
| **DSP** Data Security & Privacy | **Partial** | Data classification in POL-01. Customer data is not used for model training. The subprocessor list is public. Owners can export all workspace data as JSON. Workspace deletion is done on request (no self-service deletion). No customer-set retention periods. US hosting only. |
| **GRC** Governance, Risk & Compliance | **Partial** | Policy set POL-01 to POL-07 with annual review. Risk register in POL-05. Answer **No** on items about a governance board or internal audit. |
| **HRS** Human Resources | Mostly **No / NA** | Founder-led company with no employees. Acceptable-use rules are in POL-01. No background check or training program yet. Answer NA only where the question requires employees. |
| **IAM** Identity & Access Management | **Yes** | Product: SSO (OIDC/SAML) with domain verification, optional or required two-step sign-in, role-based access, SCIM deprovisioning, API keys that expire within 90 days, session length and idle timeout set by the owner. Company systems: individual accounts with two-factor authentication and quarterly access review (POL-02). |
| **IPY** Interoperability & Portability | **Yes**, partial | Public REST API and SDKs (TypeScript, Swift, Python, Go). Audit log export as NDJSON. Full workspace export as JSON. |
| **IVS** Infrastructure & Virtualization | **Inherited** | Serverless hosting on Vercel and a managed database on Neon. No company-managed hosts or hypervisors. Network isolation is provided by the vendors. |
| **LOG** Logging & Monitoring | **Yes**, partial | Audit log of user and admin actions (actor, action, reason, time, outcome) kept for the life of the workspace, with a SIEM export API. Platform logs are on Vercel. Public status page. No 24/7 security operations center (answer **No**). |
| **SEF** Security Incident Management | **Partial** | Incident response plan POL-04 with severity levels and customer notification within 72 hours of confirmed data exposure. Reporting is via the contact page and security.txt. Answer **No** to tabletop/testing questions until one is recorded. |
| **STA** Supply Chain | **Partial** | Vendor policy POL-06 and a public subprocessor list. SBOM, checksums, GPG signatures and build provenance for each desktop release. Vendor reviews are recorded annually from 2026. |
| **TVM** Threat & Vulnerability Management | **Partial** | Dependency audit on every change and on a schedule, with automated update PRs. Critical advisories are patched within 7 days, high within 30 (POL-03). Public vulnerability reporting. No third-party penetration test or bug bounty (answer **No**). |
| **UEM** Universal Endpoint Management | **Partial** | Company devices use full-disk encryption, screen lock and current OS updates (POL-01). There is no MDM for company devices (one founder device). |
