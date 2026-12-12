# Desktop and cockpit: where each feature lives

Last reviewed: 2026-12-12

V19 has two apps. They are meant for different jobs.

- **Desktop app**: the daily workspace for engineers and approvers. Deploy, approve, run the Agent, watch runs, handle tickets and production changes.
- **Web cockpit** (`/control`): the control plane for admins and auditors. Organization policy, setup, billing, reports and evidence. Many of these people never install an app.

**The rule.** Anything a person acts on day to day is in the desktop app. Setup, admin and compliance work stays in the cockpit, and the desktop app links straight to the exact cockpit page, on the V19 server it is connected to (hosted or self-hosted). Admin setup that only the desktop app could do also belongs in the cockpit.

The placement list in code is `desktop/src/lib/cockpitParity.ts`. The test `lib/desktop/__tests__/cockpitOnlyPages.test.ts` fails when a cockpit page is added without a placement, when a placement points at a page that no longer exists, or when this document misses a page.

## Cockpit pages, one by one

| Cockpit page | Where it lives | In the desktop app | Stays in the cockpit |
|---|---|---|---|
| `/control` Overview | Both | Home | |
| `/control/governance` Governance | Both | Deployments → Approvals (decide deploy approvals); Settings → Environments (branch deploy rules); Deployments → Approvals → See it running (preview window, also on merge approvals, agent requests and "Agent changes to check"); Repositories → Pull requests → See it running | Approval policy proposals, approver groups, policy as code. New environments can be created in both (cockpit Governance → Environment rules → New environment, 2026-12-12; desktop Settings → Environments). Branch deploy rules are editable in both (new in the cockpit, 2026-12-05). Preview window on/off and added hosts (admin setting, including whether pictures of pages are kept; the window itself is desktop-only, visits and their pictures show in both; looks on a pull request show on the cockpit pull request page and looks on an agent's request on the cockpit Agent gateway page). |
| `/control/runs` Runs | Both | Deployments → Runs | |
| `/control/tickets` Tickets | Both | Tickets | |
| `/control/on-call` On-call | Both | Tickets → On-call (who is on call, your pages, Acknowledge) | Setting up schedules, overrides and escalation policies |
| `/control/changes` Changes | Both (new in desktop, 2026-12-05) | Changes tab (beside Tickets, ⌘3): review unexplained changes, governed changes, watch health | Setting up cloud change watches (AWS, Azure, Google Cloud, Kubernetes) |
| `/control/insights` Insights | Cockpit, linked | | Delivery metrics. Evidence files for auditors, including the paid Auditor Room under the regulator pack, are in Audit & security → Evidence for auditors (desktop: Settings → Audit); evidence for one release is also downloadable from Deployments |
| `/control/services` Services | Cockpit, linked | | Automatic promotion, per-service settings (the older secrets form now hands off to Secrets) |
| `/control/import` Import | Cockpit, linked | | One-time pipeline migration |
| `/control/variables` Variables | Both | Settings → Environments → Configuration (per-environment values) | Workspace defaults and variable sets |
| `/control/code` Code | Both (pull requests on GitHub, 2026-12-06) | Repositories → Pull requests: diff, checks, V19 merge check, ask for approval, merge; Tests on V19 Runner (result, steps, log, Stop tests) for the head commit, and a test word on each list row | Pull requests on GitHub (`?source=github`, summary cards filter by merge check, a test word on each row; the old `/control/pulls` link redirects here; v19/tests opens the job under Runners); repositories on your own V19 Code server: code browser, issues, CI runs, change records |
| `/control/runners` Runners | Cockpit, linked | Each pull request's test result, failing tests by name, steps, slower-than-usual steps and log are on the desktop pull request page (daily review) | Admin setup: which servers run test jobs, the job list with GitHub speed comparison and logs |
| `/control/secrets` Secrets | Both | Deployments → Secrets (each secret's version, rotation due, waiting changes, workloads still on an old version) | Setting, rotating, restoring and deleting values; rotation reminders |
| `/control/flags` Flags | Both | Changes → Flags: turn a flag on or off per environment with a gradual rollout, schedule it, stop a rollout, see recent flag changes | Create flags |
| `/control/hosting` Hosting | Cockpit, linked | | Early version; apps on your own servers. V19-run servers (paid add-on, switched off) are offered here |
| `/control/watch` Watch | Both | Deployments → environment → Release health (V19 Watch line) | Setup of checks, rollback mode and public status pages stays in the cockpit |
| `/control/checks` Checks | Both | Settings → Checks | |
| `/control/processes` Deploy processes | Both (pauses in desktop, 2026-12-12) | Deployments → Approvals → Releases paused for you: continue or stop a release waiting at a manual step, with a note of what you checked (also in Needs you, the bell and the Deployments badge) | Building the steps a deploy runs, step templates, lifecycles, and making and deploying releases (setup; changes to production need approval) |
| `/control/runbooks` Runbooks | Both | Runbooks | |
| `/control/tenants` Tenants | Both | Settings → Tenants | |
| `/control/ai-agents` AI & Agents | Both | Settings → Agents, Models and AI calls | The AI call log is in both: cockpit AI & Agents → AI call log (`/control/ai-agents/calls`) |
| `/control/agent-gateway` Agent gateway | Both | Deployments → Approvals (decide agent requests) | Agent firewall findings and agent scorecards |
| `/control/trust-tools` Trust tools | Cockpit, linked | | Audit seals, rule replay, change preview |
| `/control/airflow` Airflow & schedulers | Both | Batches | |
| `/control/batch` Batch flows | Both | Batches → Run on V19 | |
| `/control/integrations` Integrations | Both | Settings → Integrations | Release-signal tools can be connected in both (new in the cockpit, 2026-12-05) |
| `/control/plugins` Apps & Skills | Both | Apps & Skills | Connectors (December 6, 2026): the Agent rule per connector (Reads only, Ask every time, Allowed, Blocked), connect/disconnect, servers added by address and members' requests work in both apps: desktop Apps & Skills → Connectors and cockpit Apps & Skills → Connectors (`/control/plugins?tab=connectors`), through one shared handler (`lib/integrations/connectorMarketplace/connectorHttp.ts`) with the same labels (`connectorLabels.ts`), limits and audit |
| `/control/members` Members | Both | Settings → Members | Roles, remove, invites and (December 6, 2026) Sign out everywhere / Sign everyone else out work in both apps through the same service (`lib/auth/workspaceSignOutService.ts`; desktop route `/api/desktop/workspace-members/sign-out`) |
| `/control/access` Privileged access | Both | Settings → Privileged access | |
| `/control/usage-billing` Usage & billing | Both | Settings → Usage & billing | Buying credit packs, invoices, payment methods |
| `/control/audit-security` Audit & Security | Both | Settings → Audit | |
| `/control/api-keys` API keys | Both | Settings → API keys | IP allow list in both, with the same words (lib/security/apiKeyCopy.ts) |
| `/control/webhooks` Webhooks | Cockpit, linked | | Event delivery to your endpoints and chat tools |
| `/control/settings` Settings & sessions | Both | Settings → Profile and Identity | Browser sessions and two-step sign-in |
| `/account/help` Help | Both | Documentation and the ? help menu | |

Every "Cockpit, linked" page and every "Stays in the cockpit" part is listed in desktop Settings → General → More in the web cockpit, with one click to open it.

## The other direction: desktop features the cockpit needs

| Desktop feature | Decision | Status |
|---|---|---|
| Agent with local files, repositories and the free on-device V19 AI | Desktop only. It needs the person's computer. | By design |
| Cloning and local editing of repositories | Desktop only, for the same reason | By design |
| Branch deploy rules per environment (which branches may deploy where, and what each deploy must show) | Admin setup, so it belongs in the cockpit too | Done: cockpit Governance → Branch deploy rules. Same server checks as desktop (`lib/releaseops/branchPolicyHttp.ts`) |
| Connecting release-signal tools (monitoring, incidents, errors, flags, CI) | Admin setup, so it belongs in the cockpit too | Done: cockpit Integrations → Release signals. Same forms and server checks as desktop (`desktop/src/lib/signalProviderForms.ts`, `lib/integrations/signals/signalConnectionHttp.ts`) |
| AI call log (every AI provider call, per engine) | Useful to admins and engineers alike, so both | Done: desktop Settings → AI → AI calls, cockpit AI & Agents → AI call log |
| Live rollouts, cloud accounts, company sign-in | Already in both | Done |

## Round 2 (2026-12-05): admin setup the cockpit was missing

- **Branch deploy rules** can be added and removed in cockpit Governance, next to the promotion lifecycles they define. Production rules must still require a merged pull request, passing tests and promotion from an earlier environment, in both apps. Removing a rule pauses while Governance is enrolled. Each change is audited with the app it came from.
- **Release-signal tools** can be connected, have their key replaced, or be disconnected from cockpit Integrations, with the same 26 forms as the desktop app. Owners and admins only; the server re-checks that the person is still an admin right before saving. Secrets are never shown or pre-filled.
- **AI call log** is reachable in both apps. Since December 7, 2026 it also lists the Agent's own model calls, as three features: Agent (V19's hosted lane), Agent on your own Anthropic key, and Agent on free starter actions. Only calls that reached a model are listed; a Stop or a refusal before the call is not. The log shows that a call ran on your key, not what Anthropic charged for it: the amount is on your Anthropic usage page. The desktop screen existed but had no way in; it is now Settings → AI → AI calls.

## Round 1 (2026-12-05)

- Desktop Tickets has two sub-tabs: Tickets and Production changes. Production changes uses the same server rules as the cockpit (`lib/changes/changesHttp.ts`), so any member can see changes and only owners and admins can record a review. A review is written to the audit log and the change stays unexplained in the record and the count.
- Desktop links to the cockpit now open the V19 server the app is connected to, not always the hosted site.
- The placement list is one source of truth with a test, replacing an older test that had stopped checking anything after the cockpit navigation moved files.

## Finding things with ⌘K (December 5, 2026)

Desktop ⌘K lists every desktop place, Settings section and action. Typing also finds cockpit-only pages and the admin half of shared pages under "Web cockpit" (from `desktop/src/lib/cockpitParity.ts`), which open in the browser: for example "auditor room" finds Audit & Security, "runner" finds Runners, "security alerts" finds Settings & sessions and "servers" finds Hosting. "Tickets: Production changes" opens that sub-tab directly.
