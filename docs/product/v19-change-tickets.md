# V19 change tickets and the change calendar (December 6, 2026)

## Why a team would use it instead of Jira Service Management or ServiceNow

Jira Service Management and ServiceNow both have change calendars, conflict detection and deployment gating. V19 does not claim to replace a full ITSM suite. What it does differently:

- **The ticket and the deploy are one record.** A V19 change ticket gates the deploy inside V19, for every tool V19 gates (V19 deploys, GitHub environments, Azure DevOps, GitLab, Harness, Octopus), with no ITSM licence, sync app or webhook glue.
- **Separation of duties is enforced, not configured.** The requester can't approve; each approver counts once; an approver can't deploy with the ticket; each ticket is used once.
- **It closes itself from what happened.** Failed deploy → failed. Good deploy → watched for 24 h → successful, or successful with issues if incidents were raised. Nothing shipped by the end of the window → not implemented. No one fills in a closure form.
- **Risk is explained.** Points come from facts V19 already has (production, freeze, outside windows, overlap, the environment's recent failure rate, no rollback plan) and every reason is shown.
- **Free slots come from your own history.** "Find a free slot" uses the same window and freeze rules as the gate and marks the hour this environment has failed least.

Jira and ServiceNow stay the default integrations. Teams whose change process lives there keep it; their tickets still show on the V19 calendar.

## Where it lives

- Desktop: Tickets → Change requests (V19 change tickets above release plans); Deployments → Calendar (renamed from Scheduled; calendar on top, Scheduled changes below).
- Cockpit: Tickets (V19 change tickets section, deep links `?ticket=V19-n`, `?new=1&environmentId=&start=`); Change calendar `/control/calendar` (Delivery menu, next to Tickets); Governance environment change-ticket rule option "Approved V19 change ticket".
- API: `/api/control/change-tickets`, `/api/control/change-calendar`, `/api/desktop/change-tickets`, `/api/desktop/change-calendar`, feed `/api/calendar/<token>/changes.ics`, cron `/api/cron/v19-change-tickets` hourly.
- Code: pure kernels `lib/changeTickets/v19/ticketKernel.ts`, `calendarKernel.ts`; server `ticketHttp.ts`; browser-safe `ticketPresentation.ts`; gate `lib/releaseops/changeTicketStore.ts` (`v19TicketGate`).
- Audit: `change_ticket.raised`, `.approved`, `.rejected`, `.cancelled`, `.closed`, `change_calendar.feed_created`, `.feed_revoked`.
- Migration `20261206200000_v19_change_tickets` (tables `V19ChangeTicket`, `ChangeCalendarFeed`) must be applied to production at the next release. Until then the routes answer `migration_pending`.

## Honest limits

- Not yet exercised against a live database; tests are kernel and component tests.
- The quietest-hour hint uses UTC hours and needs at least five past deploys in that hour.
- The feed refresh interval is chosen by the calendar app, not V19.
- No CAB meetings, emergency-change type or standard (pre-approved) change catalogue yet.
