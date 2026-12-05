# Public status, changelog and demo sandbox

Last reviewed: 2026-12-05

## Status (`/status`, `/status/incidents/[id]`, `/status/feed.xml`)
- Overall and per-component verdicts come from `buildPublicStatus()` (same source as `/api/status`).
- History comes from hourly `StatusSample` rows. An hour with no sample is "not checked" and never counts as up (`lib/status/statusHistory.ts`).
- Each non-informational component shows its own 90-day bars (`componentDailyBars`); the page shows 7, 30 and 90-day figures (`windowUptime`).
- Every incident has its own page with impact, duration, affected components and every update. The Atom feed links to it; entry ids are unchanged so readers don't see duplicates.
- Incidents are opened and resolved automatically by the hourly sampler (`lib/status/incidentAutopilot.ts`) or published by an admin.
- Incident emails (`components/status/StatusSubscribe.tsx`, `lib/status/subscriptions*.ts`): anyone can enter an address under Incident emails. Nothing is sent until they open the confirm link (double opt-in, valid 7 days, at most one confirm email per address per 10 minutes, same answer whether or not the address is already subscribed). Confirmed subscribers get one email each time an incident opens, gets an update or resolves, whether the hourly sampler or an admin published it. Every email links to the incident page, links to `/status/subscription?manage=` (choose components or unsubscribe) and carries a one-click unsubscribe (RFC 8058 `List-Unsubscribe` headers). A subscriber who picks components only gets incidents and maintenance naming one of them; notices naming no component still go to everyone, and picking none or all means every component. Choosing components never re-subscribes an address that left. `/status/subscription` shows a button rather than acting on page load, so link scanners can't confirm or unsubscribe anyone. Subscribers are Lead rows with source `status_subscriber` (excluded from the founder's lead count). AuditLog: `status_subscription_confirmed`, `status_subscription_ended`, `status_subscription_preferences` `{ subscriberId, components }`, `status_subscribers_notified` `{ incidentId, kind, sent, failed, skipped }`. `STATUS_EMAILS=off` pauses sending.
- Scheduled maintenance (`lib/status/maintenance.ts`, `lib/status/maintenance.server.ts`): a platform admin announces a window at `/admin/status` (title, what customers might notice, start and end in UTC, affected components from `lib/status/statusComponents.ts`; at most 24 hours long and 90 days ahead). From then on nothing needs a person: the 5-minute `/api/agents/run` cron starts and completes the window on time (catching up in order if a run was missed), and subscribers get one email each when it is announced, about an hour before (skipped when announced inside that hour), when it starts and when it is complete, or when an admin cancels it. Every state change is a compare-and-set, so overlapping runs never start a window or send a notice twice. While a window is in progress the incident autopilot opens no automatic incident for its components, but checks keep running and the bars still record what was measured. `/status` lists upcoming and in-progress windows and tags components "in maintenance"; each window has its own page at `/status/maintenance/[id]`. AuditLog: `status_maintenance_scheduled`, `status_maintenance_started`, `status_maintenance_completed`, `status_maintenance_cancelled`, and `status_subscribers_notified` with `kind: maintenance_<notice>`. `STATUS_MAINTENANCE=off` pauses the run.
- No SLA or uptime promise is made anywhere on these pages.

## Changelog (`/changelog`, `/changelog/feed.xml`)
Three sources, refreshed hourly:
1. Curated highlights in `lib/marketing/changelog.ts` (images, guide links).
2. Published desktop releases from the public release repository (via `getDesktopReleaseManifest`).
3. Merged PRs into `main` with a `Changelog:` line in the description (see `.github/pull_request_template.md`). Only opted-in lines are published; code spans, paths and links are refused (`lib/marketing/changelogFeed.ts`). Bots never publish.

Optional env: `CHANGELOG_GITHUB_TOKEN` (raises the GitHub API limit), `CHANGELOG_SOURCE_REPO`.

## Demo sandbox (`/demo/sandbox`)
- A seeded fake workspace (three services, two people) that runs entirely in the browser tab (`sessionStorage`); no account, no API calls, no real workspace data.
- Rules (`lib/demo/sandbox/sandboxEngine.ts`): production takes only a version that passed staging; production waits for an approver who is not the requester; a freeze refuses production deploys and approvals; a forced health-check failure rolls back automatically; manual rollback to the last good version is allowed during a freeze.
- The page says it is simplified: the real product adds checks, tickets, rollout rings and audit evidence.
- Demo scenario: `first_time_workspace_setup` step 0; status and changelog in `v19_support` step 4c.
