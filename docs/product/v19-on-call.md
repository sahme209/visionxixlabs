# V19 On-call

Last reviewed: 2026-12-12

V19 On-call pages the right person when a deployment incident opens, escalates when nobody answers, and names the change that caused it on every page. It sits beside the PagerDuty, Opsgenie and Grafana IRM integrations: those stay the default and keep working; a team can use V19 On-call on its own or alongside them. It costs nothing extra.

## Why now

- Atlassian stopped selling Opsgenie on 4 June 2025 and ends support on 5 April 2027 ([Atlassian announcement](https://www.atlassian.com/blog/announcements/evolution-of-it-operations)). Opsgenie customers have to move.
- Grafana OnCall OSS went into maintenance mode on 11 March 2025, with the repository scheduled to be archived on 24 March 2026 ([Grafana blog](https://grafana.com/blog/grafana-oncall-maintenance-mode/)). Grafana Cloud IRM continues.

(Checked 2026-12-06. Re-check before using either fact in public copy.)

## What it does

| Part | What it is |
| --- | --- |
| Schedules | Members take turns in fixed shifts (8 h, 12 h, 1 day, 3 days, 1 week, 2 weeks) from a first handoff, in a chosen order, shown in the schedule's time zone. |
| Overrides | Someone covers a schedule for a window (swaps, leave). The newest override covering a moment wins. Up to 31 days each. |
| I'll cover / Hand back | Anyone in a rotation (or an owner or admin) can take a schedule for themselves in one click: the next 1, 4 or 8 hours, or the rest of the current shift. It is an override for the person who clicked, never for someone else, up to 7 days. The person it replaces gets an email saying who covers and when. The person covering (or an owner or admin) can hand it back, which removes the override. |
| Escalation policies | Which incident severities it pages for (high and critical by default), up to 5 steps (step 1 right away, each later step after more minutes), each paging up to 5 targets at the same moment (a schedule's on-call person or a named member; a person named twice is paged once), repeated up to 3 more times. A repeat starts 15 minutes after the last step. The oldest policy that covers a severity is used. |
| Pages | One per deployment incident. Paged people see it in the V19 desktop app and get an email. Acknowledge stops escalation. The page closes when the incident is mitigated, resolved or closed in Tickets. |
| Escalate now / Hand to | Someone who was paged (or an owner or admin) can send an unanswered page on to the next step straight away instead of waiting for its time; later steps keep their original times, and on the last step the button is not offered. They can also hand the page to one named member, who is paged at once with who handed it over; if that person doesn't acknowledge either, escalation carries on at its times. Both are on the page's timeline and in the audit log. |
| Linked change | Every page names the release, or the deployment run (repository, branch, commit, environment, who started it, pull request, workflow run) that opened the incident. |

If a step finds nobody on call (empty rotation, rotation not started, member removed), V19 pages the workspace's owners and admins instead and records `nobody_on_call` on the page, so a page is never unseen.

## Where it lives

- **Cockpit** `/control/on-call` (Delivery → On-call): Now (who is on call with a strip of the next 3 or 7 days, I'll cover and Hand back, open pages with "Moves to Ben in 4:12 if nobody acknowledges" counting down, Acknowledge, Escalate now and Hand to), Schedules (rotation, the same strip, overrides), Escalation (policies), History. Owners and admins set up schedules and policies; anyone in a rotation can cover.
- **Desktop app** Tickets → On-call: a page paging you comes first as one card (title, the change that caused it, a large Acknowledge, and who it moves to next with a live countdown); Acknowledge takes effect on screen at once. Under it, "Can't take it?" offers Escalate now and Hand to a named teammate. Each schedule is a strip of who holds which hours for the next 3 days (shifts of a day or less) or 7 days, with covers laid on top and your own shifts marked, plus I'll cover and Hand back. A line at the top says how fresh the picture is ("Live · updated 12 s ago"); it refreshes every 30 seconds and when the window comes back to the front, and if a refresh fails it says what it is still showing and offers Refresh. Open and recently closed pages, and a link to the cockpit to set up. A new page shows a native notification ("You're being paged") even when V19 is in front, a red count on Tickets and the top-bar bell, and an item in Home's Needs you picture. Clicking any of them opens Tickets → On-call.
- **Email** to the paged person's verified address: severity, title, linked change, an Acknowledge link (signed, one page, one person, expires after a day) and an Open in V19 link. Opening the link shows a confirm button; only pressing it acknowledges, so mail scanners can't.

What leads into it: a deployment incident in Tickets, opened by hand or automatically when a deployment fails (`lib/releaseops/failedDeploymentIncident.ts`). Signals from V19 Watch will open incidents later.

## How it runs

- `/api/cron/on-call` runs every minute (Vercel cron and the self-hosted cron runner, both from `vercel.json`). Each pass closes pages whose incident is closed, opens pages for open incidents from the last 24 hours that match a policy, and escalates pages whose next step is due. Steps are claimed before paging, so two passes never page the same step twice.
- `V19_ON_CALL=off` stops paging. Setup still saves; the cockpit says paging is off.
- Acknowledge links use `ON_CALL_TOKEN_SECRET`, falling back to the support token secret or the auth secret. Without any, emails go out without the link.

## Audit

`on_call.schedule_created|updated|deleted`, `on_call.override_added|removed`, `on_call.policy_created|updated|deleted`, `on_call.shift_covered`, `on_call.cover_released`, `on_call.page_triggered|escalated|reassigned|acknowledged`. Each page also keeps its own timeline (`OnCallPageEvent`: triggered, notified, escalated, reassigned, nobody_on_call, acknowledged, resolved).

## Code

- Kernel (pure): `lib/onCall/onCallKernel.ts` (rotation, overrides, validation, escalation, acknowledge tokens, email) and `lib/onCall/onCallPresentation.ts` (words shared with the browser and desktop). Step timing reuses `decideEscalationStep` in `lib/incidents/escalationPolicyEngine.ts`.
- IO: `lib/onCall/onCallServer.ts` (tick, paging, acknowledge, linked change), `lib/onCall/onCallHttp.ts` (shared cockpit/desktop handlers).
- Routes: `/api/control/on-call`, `/api/desktop/on-call` (desktop accepts acknowledge, escalate_now, reassign, cover and release_cover), `/api/cron/on-call`, `/api/on-call/ack`, page `/on-call/ack`.
- UI: `components/cockpit/onCall/OnCallPanel.tsx`, `desktop/src/views/OnCallView.tsx`.
- Tables (migration `20261206140000_on_call`): `OnCallSchedule`, `OnCallOverride`, `OnCallEscalationPolicy`, `OnCallPage`, `OnCallPageEvent`.

## Not yet

- SMS, phone calls and mobile push (email and the desktop app only).
- Incidents from outside V19 (PagerDuty/Opsgenie webhooks) don't page through V19 On-call; they keep paging through those tools.
- Importing schedules from Opsgenie or PagerDuty.
- Not on the website yet: it is offered beside the existing integrations, not promoted.

## V19 Hosting alerts page On-call (December 12, 2026)

Firing V19 Hosting alerts of kind down, error_rate, slow, job_failed and job_missed open one `DeploymentIncident` each (`hsinc_` + sha256 of the alert id, reporter `v19_hosting`, `releaseId` = alert id) from `/api/cron/on-call`, so On-call pages them by policy and severity (prod high, staging medium, else low; slow and job_missed one step lower). They resolve when the alert resolves, never on a failed read; a person's close is never reopened. Notices (crash, out of memory, failed deploy, canary rollback, new error, usage limit) never page. Noise source `v19_hosting`. Switch `V19_HOSTING_PAGES=off`. Pure rules `lib/hosting/hostingPages.ts`, IO `hostingPagesServer.ts`.

## V19 Watch failing releases page On-call (December 12, 2026)

When Watch acts on a failing release (notify or rollback, never a rollback by hand), `syncWatchPages` (Watch cron, `V19_WATCH_PAGES=off`) opens one `wtinc_` incident (sha256 of the Watch action id, reporter `v19_watch`): prod high, staging medium, else low. Guarded production (`guard:strict`) is left to the guard. It resolves when the service reads healthy, never on unknown or a failed read. Noise source `v19_watch`. Pure rules `lib/watch/watchPages.ts`.
