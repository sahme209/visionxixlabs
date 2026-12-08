# V19 outside-dependency map

Living document. Owner: thread "Map every outside dependency V19 could own". Re-checked monthly (next check: 2027-01-06).
Last reviewed: 2026-12-07.

The founder console shows this map at `/founder/dependencies` (Operations → Outside dependencies, `g x`): steps that matter now first, then a lane per item from "planned" to "promoted". Its data is `lib/founder/dependencies.ts`; a test keeps every name there present in this file, so update both together. A step with a page of its own links straight to it (for example "Open V19 Secrets"), and steps that are past due, due within 30 days or need Samir also appear, at most two, in the founder home's next moves.

## The rule

Samir's standing direction (2026-12-06): find every outside product V19 relies on or connects to, and for each one plan V19's **own version alongside the integration**. The integration stays the default for customers. V19's own version is offered as an option and promoted more later, not now. No spend without Samir's OK.

What always stays a vendor: Stripe (payments), Apple / Microsoft Store (app stores), code signing (Apple notarization, Microsoft Store, Sigstore), domains and DNS registration. Email sending (Resend) also stays a vendor per the own-the-stack roadmap: running our own mail servers costs deliverability, which is worse for customers.

## How to read the scores

- **Feasible**: can a small team run a version good enough that a customer would pick it? Yes / Partly / No.
- **Effort**: S (days), M (2 to 4 weeks of thread rounds), L (months).
- **Cost of depending**: what we or the customer pay today, from public list prices where noted. Prices are approximate public list prices as of December 2026 and must be checked before quoting outside.
- **Risk of depending**: what happens to V19 if the vendor changes price, API or terms, or shuts down.
- **Fit**: how much owning it strengthens V19's niche (universal change safety for regulated firms). High fit = the thing is itself a production change surface or the signal that decides one.

## Part A. What V19 runs on (our own operations)

| Dependency | Used for | Cost today | Risk | Own version | Status / owner |
|---|---|---|---|---|---|
| GitHub (repos, PRs) | Our source code, PR loop | $0 (public repo) | High lock-in; one account | V19 Code (Forgejo) | Underway: V19 Code threads; migration only on Samir's yes |
| GitHub Actions | Tests, builds, releases | $0 standard runners; queue waits up to 48 min on release days | Medium | V19 Runner | Underway: "Make V19 deploys faster than GitHub" (AWS spot runner, Oracle free VM) |
| GHCR (container registry) | Website server image | $0 | Low | Forgejo package registry inside V19 Code | Fold into V19 Code (Forgejo ships a container/npm registry) |
| Vercel (hosting, crons, edge) | Website, cockpit, API, 51 crons | ~$22/mo now ($20 Pro seat + ~$1 to $2 builds since builds moved to GitHub; Oct was $96.81) | Medium | V19 Hosting on our AWS server | Underway: hidden production copy live at next. since 2026-12-06; 7-day check ends 2026-12-13, then DNS switch with Samir's yes |
| App settings kept in Vercel | Server releases read the website's settings from Vercel env | Inside Vercel plan | High: cancelling Vercel would remove them | V19 Secrets | Planned: move before Vercel is cancelled |
| AWS website server | Staging + hidden production copy (t4g.small, us-east-2) | ~$18.30/mo, budget alerts to $20 | Low | No: rented servers are the plan | Keep |
| Oracle Always Free | Planned free machines for V19 Code and the runner | $0 (idle machines can be reclaimed) | Medium | No | Keep; retry for capacity continues |
| Vercel Web Analytics | Website page views | Inside Vercel plan | Low | V19 Hosting Analytics tab (proxy logs) | Underway: switch when the site moves off Vercel |
| Neon Postgres | Main database | Billed through Vercel Marketplace (not separated yet) | High if it fails; low lock-in (plain Postgres) | Hosting one-click Postgres exists, but our main DB stays on Neon | Keep. Move billing to Neon direct before leaving Vercel. Revisit only on a cost or outage trigger |
| Frontier models (Anthropic, OpenAI, Gemini, DeepInfra off) | Agent, support, setup assist | BYOK / customer credits; DeepInfra off | Medium (price, policy) | V19 AI (Qwen 4B fine-tune) | Underway: V19 AI track |
| Resend | Outbound + inbound email | Free tier / low | Low | None (stays vendor) | Keep |
| AWS S3 | Sealed 7-year audit archive | ~$290/yr approved | Low | No: durability is the product | Keep |
| GitHub Releases (sahme209/axiom-releases) | Desktop downloads | $0 | Medium (repo/account) | V19 Hosting static files or Forgejo releases | Fold into V19 Code / hosting later |
| Slack, Teams | Approvals and notices in chat | $0 (our app) | Low | Not worth owning (network effect) | Keep; V19 desktop notices already exist |
| Amazon Cognito, Google, GitHub sign-in | Customer sign-in providers | ~$0 at our volume | Low | Own SAML/OIDC SSO + SCIM already built | Keep providers as options |
| Kaggle GPUs, Hugging Face | V19 AI training and model hosting | $0 | Medium (free-tier terms) | Own GPUs only when revenue justifies | V19 AI track |
| Renovate / Dependabot | Dependency updates | $0 | Low | Dependency updates inside V19 Code | Fold into V19 Code parity list |
| Apollo, social networks | Outreach and posting | $0 free tiers | Low | Marketing autopilot | Underway: "Move recurring automations onto V19's own AI" |

Already owned (no vendor): status page (/status, subscriptions, automatic incidents), customer support (V19 Support), desktop crash reports, docs search (help knowledge base + reranker), per-workspace feature switches, rate limiting.

## Part B. What customers connect inside V19

V19 has 40+ native integrations (lib/integrations) and 129 Agent connectors. Grouped by category:

| Category | Integrations today | V19's own version (alongside) | Feasible | Effort | Cost to the customer today | Fit | Owner |
|---|---|---|---|---|---|---|---|
| Source control | GitHub, GitLab (deploy gates), Forgejo | V19 Code | Yes | L | GitHub Team $4/user/mo, Enterprise $21 | High | Underway |
| CI | GitHub Actions, Jenkins, CircleCI, Buildkite, Azure Pipelines | V19 Runner | Yes | M | Per-minute runner billing | High | Underway |
| Hosting | Vercel, AWS, Azure, GCP | V19 Hosting | Partly (no edge network or serverless) | L | Vercel Pro $20/user/mo + usage | High | Underway |
| Batch / data pipelines | Airflow, Dagster, Prefect, Argo, Control-M, Databricks, Kubernetes jobs | V19 batch platform | Yes | M | Astronomer / Dagster Cloud usage | Medium | Underway: "Build V19's own batch job platform" |
| AI models | Anthropic, OpenAI, Gemini | V19 AI | Partly (small model) | L | Per token | Medium | Underway |
| **Monitoring, uptime, errors** | Datadog, New Relic, Dynatrace, Grafana, Prometheus, Honeycomb, Sentry, Elastic, Splunk, Checkly, CloudWatch | **V19 Watch**: post-deploy health checks, HTTP/uptime checks, error and latency signal per release, deploy-linked rollback trigger | Partly (not a full APM; the slice that decides a release) | M | Datadog Infra Pro ~$15/host/mo; New Relic per user; Checkly per check run | **Highest**: the signal that approves or rolls back a change | **Built 2026-12-06** (not promoted) |
| **Incident and on-call** | PagerDuty, Opsgenie, incident.io, FireHydrant, Rootly, Grafana OnCall, Splunk On-Call, ServiceNow | **V19 On-call**: schedules, escalation, paging to desktop/mobile push and email, incident timeline tied to the change that caused it | Yes (SMS/voice paging would need a vendor such as Twilio) | M | PagerDuty roughly $21 to $41 per user/mo | High. Market moment: Atlassian is shutting down Opsgenie (end of sale June 2025, shutdown in 2027) and Grafana OnCall open source is in maintenance mode | **Built 2026-12-06** (not promoted) |
| **Feature flags** | LaunchDarkly, Unleash | **V19 Flags**: flags with OpenFeature SDKs, where flipping a production flag is a governed change (approval, audit, scheduled rollout, auto-revert on Watch signal) | Yes | M | LaunchDarkly priced per service connection and per client-side MAU; raised ~20% in 2025 | **High**: a flag flip is an unreviewed production change today | **Built 2026-12-06** (not promoted) |
| **Secrets** | AWS Secrets Manager, Azure Key Vault, GCP Secret Manager, Vault (via cloud connectors) | **V19 Secrets**: store, version, rotate and inject secrets into V19 Runner and V19 Hosting; every read and change audited; `secret://` references already exist | Yes, with strict security review | M to L | Doppler ~$21/user/mo; HCP Vault Secrets retired, pushing teams to pricier Vault tiers | High | **Built 2026-12-06** (docs/product/v19-secrets.md) |
| Status pages | Statuspage (Atlassian), others | **V19 Status pages for customers** (reuse our own /status engine: components, incidents, subscribers, webhooks) | Yes | S | Statuspage ~$29 to $399/mo | Medium | Fold into the V19 Watch thread |
| Infrastructure as code | Terraform / OpenTofu (local + plan reads) | **V19 IaC runs**: remote state, governed plan/apply, drift checks (alternative to HCP Terraform, Spacelift, env0) | Yes | M to L | HCP Terraform per managed resource | High | Later (after Secrets) |
| Ticketing / change records | Jira, Linear, ServiceNow | V19 change records (already built) + V19 Code issues | Partly | S | ServiceNow ITSM is expensive per seat | High for change records only | Keep integrations; position change records as the ServiceNow change alternative. No full Jira |
| Artifact registry | ECR, GHCR, Artifactory | Forgejo package registry via V19 Code | Yes | S | Artifactory per GB/seat | Medium | Fold into V19 Code |
| GitOps / deploy tools | Argo CD, Flux, Harness, Octopus | V19 deploys natively | Yes | Done | n/a | High | Existing core product |
| Chat | Slack, Teams, Discord | No: keep integrations | No | n/a | n/a | Low | Keep |
| Service catalog | Backstage | V19 operating graph / inventory | Partly | S | Self-hosted cost | Low | Keep integration |
| Email (for customer apps) | Resend etc. | No | No | n/a | n/a | Low | Keep vendor |

## Recommended order

New threads, in this order (each keeps the integration as default; the own version is an option shown beside it):

1. **V19 Watch** (monitoring slice + customer status pages). Reason: every other own product (Hosting rollouts, Flags auto-revert, On-call) needs a health signal V19 owns. Builds on Hosting's observability tab and our /status engine.
2. **V19 On-call**. Reason: real switching moment (Opsgenie shutdown, Grafana OnCall OSS in maintenance), and incidents link straight back to the change that caused them, which no paging tool does well.
3. **V19 Flags**. Reason: closes the biggest ungoverned production change path; small surface; OpenFeature makes it easy for customers to try.
4. **V19 Secrets**. Reason: needed by Runner and Hosting anyway; high trust bar so it goes after the three above.
5. **V19 IaC runs**. Later; strong fit but larger.

Not recommended to own: chat, email sending, object storage for the audit archive, payments, app stores, signing, domains.

## Monthly watch checklist

Each month this thread re-runs:

1. `package.json` dependency diff since last check (new SDKs = new vendors).
2. New `process.env.*` names in `lib/`, `app/`, `components/`.
3. New folders in `lib/integrations/` and new entries in the connector marketplace catalog.
4. `vercel.json` crons, `.github/workflows`, `deploy/` for new outside services.
5. Vendor news: price changes, shutdowns, acquisitions for every row above.
6. Update this file, the published map, and tell the coordinator about any new top candidate without an owner.

## Change log

- 2026-12-06: first map. New-thread candidates sent to coordinator: V19 Watch, V19 On-call, V19 Flags, V19 Secrets.
- 2026-12-07: upgrade round. Watch, On-call and Flags are built (not promoted). Added three rows found while checking the Vercel exit: app settings kept in Vercel (must move before cancelling), the AWS website server and Oracle Always Free. Map now also shown in the founder console at /founder/dependencies.
- 2026-12-07: second round. Steps link to the cockpit page where they are taken, and dated or needs-you steps show on the founder home.
- 2026-12-06 (first scheduled re-check, 90 commits since the map): no new outside SDKs in package.json. New integrations are Control-M, Databricks and Kubernetes batch adapters (covered by the batch platform thread) and an AWS spot CI runner (covered by V19 Runner). V19 Watch, On-call, Flags and Secrets threads have started and are shipping code. No new unowned candidate.
