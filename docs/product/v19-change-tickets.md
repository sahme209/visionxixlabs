# V19 change tickets (December 6, 2026)

## Why a team would use it instead of Jira Service Management or ServiceNow

Jira Service Management and ServiceNow both have change calendars, conflict detection and deployment gating. V19 does not claim to replace a full ITSM suite. What it does differently:

- **The ticket and the deploy are one record.** A V19 change ticket gates the deploy inside V19, for every tool V19 gates (V19 deploys, GitHub environments, Azure DevOps, GitLab, Harness, Octopus), with no ITSM licence, sync app or webhook glue.
- **Separation of duties is enforced, not configured.** The requester can't approve; each approver counts once; an approver can't deploy with the ticket; each ticket is used once.
- **It closes itself from what happened.** Failed deploy → failed. Good deploy → watched for 24 h → successful, or successful with issues if incidents were raised. Nothing shipped by the end of the window → not implemented. No one fills in a closure form.
- **Risk is explained.** Points come from facts V19 already has (production, freeze, outside windows, overlap, the environment's recent failure rate, no rollback plan) and every reason is shown.
- **Free slots come from your own history.** "Find a free slot" uses the same window and freeze rules as the gate, avoids other bookings, and marks the hour this environment has failed least.
- **One calendar.** Each ticket books a slot on the deploy calendar (docs/product/deploy-calendar.md), so it shows beside everyone's slots, in personal calendar links, and in "planned and what happened". Withdrawing or rejecting a ticket cancels its slot.

Jira and ServiceNow stay the default integrations. Teams whose change process lives there keep it.

## Where it lives

- Desktop: Tickets → Change requests (V19 change tickets above release plans). The ticket's slot shows in Deployments → Calendar.
- Cockpit: Tickets (V19 change tickets section, deep links `?ticket=V19-n`, `?new=1&environmentId=&start=`); Governance environment change-ticket rule option "Approved V19 change ticket"; deploy calendar rules in Governance → Deploy calendar.
- API: `/api/control/change-tickets`, `/api/desktop/change-tickets` (`?slots=1&environmentId=&minutes=&days=` for free slots), cron `/api/cron/v19-change-tickets` hourly.
- Code: pure kernels `lib/changeTickets/v19/ticketKernel.ts`, `calendarKernel.ts` (booking facts, free slots); server `ticketHttp.ts`; browser-safe `ticketPresentation.ts`; gate `lib/releaseops/changeTicketStore.ts` (`v19TicketGate`).
- Audit: `change_ticket.raised`, `.approved`, `.rejected`, `.cancelled`, `.closed`.
- Migration `20261206201000_v19_change_tickets` (table `V19ChangeTicket`, with `deploySlotId`) must be applied to production at the next release, after `20261206193000_deploy_calendar`. Until then the routes answer `migration_pending`.

## Honest limits

- Not yet exercised against a live database; tests are kernel and component tests.
- The quietest-hour hint uses UTC hours and needs at least five past deploys in that hour.
- Booking the calendar slot is best effort: if the deploy calendar is unavailable the ticket is still raised, without a slot.
- No CAB meetings, emergency-change type or standard (pre-approved) change catalogue yet.
