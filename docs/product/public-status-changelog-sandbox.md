# Public status, changelog and demo sandbox

Last reviewed: 2026-12-03

## Status (`/status`, `/status/incidents/[id]`, `/status/feed.xml`)
- Overall and per-component verdicts come from `buildPublicStatus()` (same source as `/api/status`).
- History comes from hourly `StatusSample` rows. An hour with no sample is "not checked" and never counts as up (`lib/status/statusHistory.ts`).
- Each non-informational component shows its own 90-day bars (`componentDailyBars`); the page shows 7, 30 and 90-day figures (`windowUptime`).
- Every incident has its own page with impact, duration, affected components and every update. The Atom feed links to it; entry ids are unchanged so readers don't see duplicates.
- Incidents are opened and resolved automatically by the hourly sampler (`lib/status/incidentAutopilot.ts`) or published by an admin.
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
