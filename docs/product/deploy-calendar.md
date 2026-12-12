# Deploy calendar

Last reviewed: 2026-12-12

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
- **Planned and what happened.** After each slot V19 matches the first successful deploy (V19's own runs, and since round 5 GitHub Actions, outside-tool and Agent gateway deploys it saw) to that environment (and repository, when the slot names one) sent from 15 minutes before the slot to its end (on time) or up to 2 hours after (late, with by how much). Otherwise the slot didn't happen. Deploys that match no slot are listed as "went out without a slot".
- **In your own calendar.** Each person makes a private subscription link (iCalendar) for Google Calendar, Outlook or Apple Calendar: every booked slot and freeze, refreshed about every 15 minutes. Only the SHA-256 of the link is stored. It stops when the person stops it, makes a new one or leaves the workspace, or when an admin stops it or turns subscriptions off. With "busy" detail, subscribed calendars show only "Deploy booked · Production" and "Freeze · Production".
- **Right now first.** The top of the calendar lists the few things that matter in the next hours, most urgent first, each with its one action: your slot the gate would now refuse ("Find a new time"), your slot that ended without a deploy (it still counts as late for 2 hours) and your open slot ("Deploy now"), whose slot is open on which environment, slots starting within 2 hours, and freezes now or within a day. Times are relative and move on with the clock between reads. Pure rule: `calendarNow` in `lib/deployCalendar/calendarNow.ts`.
- **Pick a clear time.** The booking form offers up to four clear times for the chosen environment and length, at least 3 hours apart, found with the same `checkSlot` the booking uses (`suggestOpenings`), so a suggestion never brings a warning or refusal. Typing a time still works and is still checked live.
- **Move a slot.** "Find a new time" opens the form filled from your slot and moves the slot itself (round 6): it keeps its place on the record and any link to it, and the server checks the new time like a booking.
- **On the Deploy screen.** Deploy shows one line for the selected environment: your open slot (the deploy counts as on time), someone else's open slot (you can still deploy; it is recorded without a slot), or a slot starting within 2 hours; the environment card says "Your slot" or "Booked". "Deploy now" from the calendar opens Deploy on that environment.
- **A slot is a plan, not a permission.** It never lets a deploy past the release gate, and a deploy without a slot is not refused (it is recorded as unplanned).

## Where it lives

| Place | What |
|---|---|
| Desktop → Deployments → **Calendar** (was Scheduled) | Right now (most urgent first, with Deploy now and Find a new time), book a slot from offered clear times with a live check, Open water picture with slot bars (1 day back, 14 days; an open window's close-up has "Book a slot here", which opens the form on that environment and start), Booked ahead with re-checks and Cancel, Planned and what happened (7 days), your calendar link. Approved change requests waiting for their window stay listed below. |
| Desktop → Deployments → **Deploy** | One line on whose slot the selected environment has now or next, and a "Your slot" or "Booked" tag on the environment card. Never refuses. |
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

## Round 3: deploys can need a booked slot

- An owner or admin ticks **Deploys need a booked slot** for an environment in cockpit Governance → Deploy calendar. It is stored as the environment tag `slot-gate:on` (no migration); audit `deploy_calendar.slot_rule_on|slot_rule_off`, and turning it off raises the security alert `slot_rule_off`.
- On such an environment a V19 deploy (`runGovernedDeploy`, after the change-window gate) needs the deployer's own booked slot to be open: from 15 minutes before its start to its end (`decideSlotGate` in `lib/deployCalendar/slotGate.ts`). Otherwise it is refused `deploy_slot_required` (409, through `gateRefusal`, so `release.gate_refused` and the `deployment.blocked` webhook), with a sentence saying whether your slot hasn't opened yet, who holds the time now, or that you have none. Unreadable slots refuse `deploy_slots_unavailable` (503), never let it through. Rollbacks and the audited emergency bypass are never held. The desktop preflight shows the same blocker.
- A deploy let through records `deploySlotId` on `release.deploy_triggered`.
- Runs V19 doesn't start itself (GitHub Actions, the Agent gateway, outside tools) are held by the same rule since round 5, below.
- Desktop Deploy shows "Slot needed" on the environment and a red line with **Book a slot**, which opens Calendar with the booking form on that environment.
- With one deploy at a time on, a claim whose person is in their open slot (`inSlot`, worked out on each read, never stored) goes ahead of claims without one; rollbacks still go first. The board says "in their booked slot".

## Round 4: pipelines hold their own slots

A pipeline deploys with an API key as the key's owner, so on an environment that needs a booked slot it
needs that owner's slot. `/api/v1/deploy-slots` (scope `deploy:slots`) lets it book one as that same
owner, with every check a person's booking gets (`lib/deployCalendar/slotApi.ts` pure, routes in
`app/api/v1/deploy-slots/`):

- **Book**: `POST` with `startsAt` "now" (the default), an exact time, or "next": the first time in the
  next 14 days with the window open, no freeze and no other slot, found under the same per-environment
  lock as the booking. Booking again with the same title on that environment while the slot is ahead or
  open returns it (`reused`), so a retried step never books twice.
- **Wait**: `GET` says where the owner stands now (`standing.mayDeployNow`, the deploy's own decision)
  with the slots ahead and three clear times; `vxl slot wait` polls it.
- **Cancel**: `DELETE /api/v1/deploy-slots/{id}`, only the owner's own slots.
- A deploy refused with `deploy_slot_required` from `/api/v1/deployments` carries `bookSlot`, the request
  that books one.

The slot reads "Dana (API key github-actions)" on the calendar, and bookings and cancellations are audited
with the key. SDKs in TypeScript, Python, Go and Swift; the release-agent key preset includes the scope.
No migration.

## Round 5: every way into an environment

Until now the slot rule and the record saw only deploys V19 starts itself. A GitHub Actions run or an
outside tool's run could reach an environment that "needs a booked slot" without one, and never showed
in planned and what happened. Both are closed.

**The slot rule holds runs V19 doesn't start.** Such a run has no deployer of its own, so a slot covers
it when it is open and either names the run's repository, or belongs to a person who answers for the run
and names no other repository (`runSlotOpen`, `decideRunSlotGate` in `slotGate.ts`; server
`runSlotGate` in `calendarStore.ts`). It is held at three places:

| Way in | Where it is held | Who answers for it |
|---|---|---|
| GitHub Actions run, cleared by V19 (one deploy at a time on, no approval rule) | The deploy lane passes it over (`slotHeld`, set on each read): it keeps its place, gets no turn and is not cleared; the next in line goes. The board says "waiting for a booked slot" and the timeline says it once. | Nobody: only a slot naming the repository. |
| GitHub Actions run a person approves on the run map | `decidePipelineGate` refuses the approval `deploy_slot_required` (409) before telling GitHub; audit `deploy_calendar.run_held`. Rejecting is never held. | The approver. |
| An agent's or pipeline's deploy on the Agent gateway, and the Azure DevOps, GitLab, Harness and Octopus Deploy gates built on it | `getGatewayRequest` answers `mayProceed: false`, reason `deploy_slot_holds`, each time it is asked. Outside gates keep waiting (`lastError`, audit `deploy_calendar.external_held` once); Kubernetes gates say so. | The approvers, then the API key's owner (the person `/api/v1/deploy-slots` books as). |

A run is never failed for it: it waits and goes on by itself once a covering slot is open. Unreadable
slots hold the run. A GitHub run in a slot that names its repository goes ahead in line like a person in
their slot. Nothing changes on an environment without the rule.

**Planned and what happened reads every way out.** `readCalendar` adds (best-effort, `mergeDeploys`
drops a second record of the same deploy: same environment and repository within ten minutes):

- GitHub Actions runs and outside tools' runs that held a deploy lane and finished well (`DeployLaneClaim`
  with its "finished" event read by `runFinishedWell`; a failed or cancelled run is not a deploy);
- deploys asked on the Agent gateway and reported `succeeded`.

Each says how it went out ("through GitHub Actions"). The cockpit now also lists the deploys that went
out without a slot. No migration.

Honest limit: V19 can only list a run it heard of. A GitHub run shows when the V19 App is that
environment's protection rule and one deploy at a time is on, or when it asked the Agent gateway; a
pipeline that touches neither is not seen.

## Round 6 (December 12): release trains, and a slot that keeps up with the plan

Harness and Octopus have no calendar a person books; teams that run release trains keep them in a shared
calendar or a spreadsheet and re-enter them every week. Four additions close that:

| What | How it works |
|---|---|
| **Repeating slots** | The booking form has "Repeats" (every day, every weekday, every week, every two weeks) and how many slots (2 to 26). Each slot is an ordinary slot checked on its own under the same lock; one the gate would refuse (closed, frozen, or an overlap the workspace refuses) is left out and named, the rest are booked. The first slot must be bookable. The time of day stays the same on the booker's wall clock when the clocks change (`seriesOccurrences` in `slotSeries.ts`); slots past the 90-day limit are left out and counted. All slots share `DeploySlot.seriesId`; audit `deploy_calendar.series_booked`. The form says, before booking, how many slots it would make and how many would be left out. |
| **Cancel the rest of a train** | "Cancel this and the later ones" cancels that slot and the later slots of its series that haven't started (only your own, unless you are an owner or admin); audit `deploy_calendar.series_cancelled`. Slots that already ran stay. |
| **Change a slot** | "Change" on a slot you have (owners and admins: anyone's) edits what it's for, its repository, note and time in place. A new time is checked like a booking, leaving the slot itself out of the overlap check (`changeSlot`). A slot that has started keeps its start; its end can move. The slot keeps its id; audit `deploy_calendar.slot_changed` keeps what it was before. |
| **Hand it to a teammate** | "Hand over" gives the slot to another accepted member. It is theirs from then on, so with the "needs a booked slot" rule on it is their deploy that goes through in it, not the giver's (`handOverSlot`, audit `deploy_calendar.slot_handed_over` with who gave it). Owners and admins can also do this in the cockpit when someone is out. |
| **End it early** | "Done, end it now" on an open slot ends it at once and gives the time left back (`freeSlot`, audit `deploy_calendar.slot_freed`). The slot stays on the record with its real end. |

A slot a V19 change ticket booked follows its ticket: its time and owner can't be changed from the
calendar (`slot_in_ticket`). Pure rules in `lib/deployCalendar/slotSeries.ts` (`parseRepeat`,
`seriesOccurrences`, `parseSlotChange`, `slotActions`); routes `/api/desktop/deploy-calendar/slots/change`,
`/hand-over`, `/free`, cancel with `series: true`, and `/api/control/deploy-calendar/slots/hand-over`.

Migration `20261212120000_deploy_slot_series` (one nullable column and an index) must be applied to
production before or with the deploy: the calendar reads the column on every slot.

Honest limits: a series is a set of slots made once, not a rule that keeps making them, so a train is
booked up to 26 slots and 90 days at a time. Pipelines can't change or end a slot through the API yet.

### Pipelines change and end their slots

`PATCH /api/v1/deploy-slots/{id}` changes a slot the key's owner booked, in place: title, repository, ref,
note, start, end or `minutes`. A new time is checked like a booking; once the slot has started only its
end can move. `{ "end": "now" }` ends an open slot when the deploy is done and gives the rest back. SDKs:
`changeDeploySlot` / `endDeploySlot` in all four languages, and `vxl slot change <id>` / `vxl slot done <id>`.

### Reminders and webhooks

When a slot opens (15 minutes before it starts) the person who holds it gets one email, unless a pipeline
booked it or it was booked within 30 minutes of opening. Webhooks `deploy_slot.booked`, `changed`,
`cancelled`, `opening` and `missed` tell other tools; `missed` fires once when a slot ended and no deploy
went out in it or in the 2 hours after (the same matching as planned against what happened, and never on a
failed read). Each `opening` and `missed` is recorded first as audit `deploy_calendar.slot_opening` /
`slot_missed`, so it is never sent twice. The sweep runs every minute with deploy lanes
(`/api/cron/external-gates`, `lib/deployCalendar/slotSignalsServer.ts`); `V19_SLOT_SIGNALS=off` stops it.

### Booking from the Agent

Ask the Agent in chat ("hold production for the ledger release tomorrow at 14:00", "find me 30 minutes on
staging"). Its tool `offer_deploy_slot` (`lib/deployCalendar/slotOffer.ts`, read only) finds the environment
and checks the time with the same `checkSlot` the booking uses, or finds the first clear time ("next"). A
refused time comes back with why and up to three clear times. A good time comes back as a card in the chat
(`desktop/src/components/DeploySlotOfferCard.tsx`) and only the person's press on Book it books the slot,
through the calendar's own route, where it is checked again under the environment's lock. The Agent can't
book, move or cancel a slot by itself. Offered in every chat, never in routine, goal or helper runs.

## Planned and what happened in the release evidence pack (December 12)

The release evidence pack (still `v3`) gains `deploySlots`: each successful deployment of the commit with the booked slot it went out in, matched by the calendar's own `reconcile` (on time, late with minutes, or without a slot), whether the environment needs a slot now, and whether it was a rollback. `summary.deploySlots` counts them, `VERIFY.md` has one line and the zip has `deploy-slots.csv`. A deployment without a slot to an environment that needs one is a gap (a rollback or an emergency bypass, which the slot rule never holds). Only this commit's V19 deployments are matched, so a slot another commit used can still show here. Reading the calendar is not best-effort: the export fails rather than sign a wrong "without a slot". Absent from older packs. Code: `lib/deployCalendar/slotEvidence.ts` (pure), `slotsForEvidence` in `calendarStore.ts`.
