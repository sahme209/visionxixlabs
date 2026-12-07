# Deploy calendar

Last reviewed: 2026-12-06

## Why buyers want it

Regulated and growing teams lose real money and time to the same four problems:

1. **Collisions.** Two teams ship to Production in the same hour; when it breaks, nobody knows which change did it. Deploy lanes (one deploy at a time) stop the overlap at run time, but people still find out only when they are already in line.
2. **Surprise freezes.** Someone plans Friday's release, then a quarter-end freeze lands on it. They find out when the release gate turns the deploy away.
3. **No shared view of "who is deploying when".** The plan lives in a spreadsheet, a Slack thread or a CAB meeting, separate from the tool that actually enforces the windows.
4. **Auditors ask for planned against actual.** "Show me the changes you planned, and that what went out matches." Most teams rebuild that by hand from tickets and pipeline logs.

A month grid of free-text events solves none of these, because it doesn't know the rules or the deploys. V19's calendar does.

## What it is

- **The calendar is the gate.** Each slot is checked with `evaluateChangeWindow`, the decision the release gate makes. A slot where the environment is closed or frozen can't be booked, and the person sees when it next opens. A slot the window closes on part-way, or that a freeze starts in, is booked with that sentence under it.
- **Re-checked every time it is read.** Nothing is stored as a flag. If an admin adds a freeze or changes the window after a slot was booked, the slot shows "Gate would refuse" at once, in the desktop app, the cockpit and the picture.
- **Collisions before they happen.** Overlapping slots on one environment are shown to both people (with "you take turns" when one deploy at a time is on). Owners and admins can refuse overlaps instead.
- **Planned and what happened.** After each slot V19 matches the first successful V19 deploy run to that environment (and repository, when the slot names one) sent from 15 minutes before the slot to its end (on time) or up to 2 hours after (late, with by how much). Otherwise the slot didn't happen. Deploys that match no slot are listed as "went out without a slot".
- **In your own calendar.** Each person makes a private subscription link (iCalendar) for Google Calendar, Outlook or Apple Calendar: every booked slot and freeze, refreshed about every 15 minutes. Only the SHA-256 of the link is stored. It stops when the person stops it, makes a new one or leaves the workspace, or when an admin stops it or turns subscriptions off. With "busy" detail, subscribed calendars show only "Deploy booked · Production" and "Freeze · Production".
- **A slot is a plan, not a permission.** It never lets a deploy past the release gate, and a deploy without a slot is not refused (it is recorded as unplanned).

## Where it lives

| Place | What |
|---|---|
| Desktop → Deployments → **Calendar** (was Scheduled) | Book a slot with a live check, Open water picture with slot bars (1 day back, 14 days), Booked ahead with re-checks and Cancel, Planned and what happened (7 days), your calendar link. Approved change requests waiting for their window stay listed below. |
| Cockpit → Governance → **Deploy calendar** | Workspace rules (overlaps, subscriptions, feed detail), booked slots with Cancel, the 7-day record, every working subscription link with Stop. |
| `GET /api/calendar/feed/<link>` | The iCalendar feed. Every refusal is the same 404. |

## Rules and limits

- Slot length 5 minutes to 12 hours; up to 90 days ahead; title 120 characters, note 500.
- Any member books; the person who booked it, or an owner or admin, cancels it before it ends. Cancelled slots stay on the record.
- Booking takes a per-environment Postgres advisory lock so "refuse overlaps" holds under concurrent bookings.
- The feed covers 30 days back to 90 days ahead for slots, and freezes from 3 days back to 45 days ahead, for at most 20 environments.
- Audit: `deploy_calendar.slot_booked`, `deploy_calendar.slot_cancelled`, `deploy_calendar.feed_created`, `deploy_calendar.feed_revoked`, `deploy_calendar.policy_changed`.

## Code

- Kernel (pure): `lib/deployCalendar/calendarKernel.ts`; feed: `calendarFeed.ts`; words: `calendarPresentation.ts`.
- Store and HTTP: `calendarStore.ts`, `calendarHttp.ts`; routes under `app/api/desktop/deploy-calendar`, `app/api/control/deploy-calendar`, `app/api/calendar/feed/[token]`.
- UI: `desktop/src/components/DeployCalendar.tsx`, `components/cockpit/DeployCalendarPanel.tsx`; slot bars in `lib/releaseops/openWater.ts`.
- Migration: `20261206193000_deploy_calendar` (tables `DeploySlot`, `DeployCalendarFeed`, `DeployCalendarPolicy`). Apply to production after merge.

## Compared with others

Harness and Octopus Deploy both have deployment freezes (Octopus also recurring ones), and GitHub has none. As far as their public docs show, none of them lets a team book deploy slots checked against those freezes, or reconciles planned slots with the deploys that went out. ServiceNow's change schedule shows planned changes but is not the system that enforces the window.

## Not yet

- Requiring a booked slot before a deploy to an environment (a gate option).
- A slot giving its holder the first turn in the deploy lane.
- Booking from the API, SDKs and the Agent.
- Matching deploys that run only in GitHub Actions or an outside tool: planned and what happened reads V19 deploy runs today.
