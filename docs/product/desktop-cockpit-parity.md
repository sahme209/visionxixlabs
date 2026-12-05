# Desktop and cockpit: where each feature lives

Last reviewed: 2026-12-05

V19 has two apps. They are meant for different jobs.

- **Desktop app**: the daily workspace for engineers and approvers. Deploy, approve, run the Agent, watch runs, handle tickets and production changes.
- **Web cockpit** (`/control`): the control plane for admins and auditors. Organization policy, setup, billing, reports and evidence. Many of these people never install an app.

**The rule.** Anything a person acts on day to day is in the desktop app. Setup, admin and compliance work stays in the cockpit, and the desktop app links straight to the exact cockpit page, on the V19 server it is connected to (hosted or self-hosted). Admin setup that only the desktop app could do also belongs in the cockpit.

The placement list in code is `desktop/src/lib/cockpitParity.ts`. The test `lib/desktop/__tests__/cockpitOnlyPages.test.ts` fails when a cockpit page is added without a placement, when a placement points at a page that no longer exists, or when this document misses a page.

## Cockpit pages, one by one

| Cockpit page | Where it lives | In the desktop app | Stays in the cockpit |
|---|---|---|---|
| `/control` Overview | Both | Home | |
| `/control/governance` Governance | Both | Deployments → Approvals (decide deploy approvals) | Approval policy proposals, approver groups, policy as code |
| `/control/runs` Runs | Both | Deployments → Runs | |
| `/control/tickets` Tickets | Both | Tickets | |
| `/control/changes` Changes | Both (new in desktop, 2026-12-05) | Tickets → Production changes: review unexplained changes, governed changes, watch health | Setting up cloud change watches (AWS, Azure, Google Cloud, Kubernetes) |
| `/control/insights` Insights | Cockpit, linked | | Delivery metrics and reports; evidence packs for one release are also downloadable from Deployments |
| `/control/services` Services | Cockpit, linked | | Built-in secrets, automatic promotion, per-service settings |
| `/control/import` Import | Cockpit, linked | | One-time pipeline migration |
| `/control/variables` Variables | Both | Settings → Environments → Configuration (per-environment values) | Workspace defaults and variable sets |
| `/control/code` Code | Cockpit, linked | Repositories covers GitHub; V19 Code review moves to desktop when customers move to V19 Code | V19 Code browsing, pull request review and merge |
| `/control/hosting` Hosting | Cockpit, linked | | Early version; apps on your own servers |
| `/control/checks` Checks | Both | Settings → Checks | |
| `/control/runbooks` Runbooks | Both | Runbooks | |
| `/control/tenants` Tenants | Both | Settings → Tenants | |
| `/control/ai-agents` AI & Agents | Both | Settings → Agents and Models | |
| `/control/agent-gateway` Agent gateway | Both | Deployments → Approvals (decide agent requests) | Agent firewall findings and agent scorecards |
| `/control/trust-tools` Trust tools | Cockpit, linked | | Audit seals, rule replay, change preview |
| `/control/airflow` Batches | Both | Batches | |
| `/control/integrations` Integrations | Both | Settings → Integrations | |
| `/control/plugins` Apps & Skills | Both | Apps & Skills | |
| `/control/members` Members | Both | Settings → Permissions | |
| `/control/access` Privileged access | Both | Settings → Privileged access | |
| `/control/usage-billing` Usage & billing | Both | Settings → Plan & usage | Buying credit packs, invoices, payment methods |
| `/control/audit-security` Audit & Security | Both | Settings → Audit | |
| `/control/api-keys` API keys | Both | Settings → API keys | |
| `/control/webhooks` Webhooks | Cockpit, linked | | Event delivery to your endpoints and chat tools |
| `/control/settings` Settings & sessions | Both | Settings → Profile and Identity | Browser sessions and two-step sign-in |
| `/account/help` Help | Both | Documentation and the ? help menu | |

Every "Cockpit, linked" page and every "Stays in the cockpit" part is listed in desktop Settings → General → More in the web cockpit, with one click to open it.

## The other direction: desktop features the cockpit needs

| Desktop feature | Decision | Status |
|---|---|---|
| Agent with local files, repositories and the free on-device V19 AI | Desktop only. It needs the person's computer. | By design |
| Cloning and local editing of repositories | Desktop only, for the same reason | By design |
| Branch rules per environment (which branches may deploy where) | Admin setup, so it belongs in the cockpit too | Next round |
| Connecting release-signal tools (monitoring, incidents, errors, flags) | Admin setup, so it belongs in the cockpit too | Next round |
| AI call log (every AI provider call, per engine) | Useful to admins and engineers alike, so both | Next round: the desktop screen exists but is not reachable, and the cockpit only has the older `/dashboard` page |
| Live rollouts, cloud accounts, company sign-in | Already in both | Done |

## What changed in this round

- Desktop Tickets has two sub-tabs: Tickets and Production changes. Production changes uses the same server rules as the cockpit (`lib/changes/changesHttp.ts`), so any member can see changes and only owners and admins can record a review. A review is written to the audit log and the change stays unexplained in the record and the count.
- Desktop links to the cockpit now open the V19 server the app is connected to, not always the hosted site.
- The placement list is one source of truth with a test, replacing an older test that had stopped checking anything after the cockpit navigation moved files.
