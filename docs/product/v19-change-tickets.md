# V19 change tickets (December 6, 2026)

## Why a team would use it instead of Jira Service Management or ServiceNow

Jira Service Management and ServiceNow both have change calendars, conflict detection and deployment gating. V19 does not claim to replace a full ITSM suite. What it does differently:

- **The ticket and the deploy are one record.** A V19 change ticket gates the deploy inside V19, for every tool V19 gates (V19 deploys, GitHub environments, Azure DevOps, GitLab, Harness, Octopus), with no ITSM licence, sync app or webhook glue.
- **Separation of duties is enforced, not configured.** The requester can't approve; each approver counts once; an approver can't deploy with the ticket; each ticket is used once.
- **It closes itself from what happened.** Failed deploy → failed. Good deploy → watched for 24 h → successful, or successful with issues if incidents were raised. Nothing shipped by the end of the window → not implemented. No one fills in a closure form.
- **Risk is explained.** Points come from facts V19 already has (production, freeze, outside windows, overlap, the environment's recent failure rate, no rollback plan) and every reason is shown.
- **Free slots come from your own history.** The free slots shown in the ticket form use the same window and freeze rules as the gate, avoids other bookings, and marks the hour this environment has failed least.
- **One calendar.** Each ticket books a slot on the deploy calendar (docs/product/deploy-calendar.md), so it shows beside everyone's slots, in personal calendar links, and in "planned and what happened". Withdrawing or rejecting a ticket cancels its slot.

- **You see the risk before you raise it.** The form scores the ticket on the server as you type (same facts and rules as raising it, nothing saved) and shows the rating, the reasons and how many approvers it will need.

Jira and ServiceNow stay the default integrations. Teams whose change process lives there keep it.

## How it reads (round 2, December 7, 2026)

- **Lanes in the order you act:** Needs your decision, Happening now (window open, deploying, in its 24 h review), Coming up (waiting for approval or booked), Finished (folded away). Soonest first; finished newest first.
- **A five-step track** on every ticket (Raised, Approved, Window open, Deployed, Closed) shows how far it got and where it stopped; screen readers get the same in words.
- **One time that matters,** recomputed every 15 seconds: "Window opens in 2 h", "25 min left to deploy", "Closes itself in 5 h", "Closed 2 h ago".
- **The next step in one sentence** for you: the requester is told to deploy before the window closes, an approver is told someone else deploys under it, the requester sees how many approvals are still missing.
- **Deploy under it** (desktop): when the window is open and you didn't approve it, one button opens Deployments → Deploy on the ticket's environment with the ticket filled in. Nothing is dispatched; you still check readiness and deploy. The gate still decides.
- **Free slots appear as soon as the form opens** and again when the environment or length changes; the picked slot is highlighted.
- **Instant feedback:** after approve, reject or withdraw a line says what happened ("Approved V19-12. It can be deployed in its window.").
- **Nothing stale:** the list rereads every 30 seconds while shown and when the window or tab comes back; the header says when it was last read. Answers in the form are kept with the inputs they were worked out for and only shown while those inputs still match.

## Standard and emergency changes (round 3, December 7, 2026)

- **Three kinds:** normal (default), standard, emergency (`lib/changeTickets/v19/changeTypes.ts`, `V19ChangeTicket.changeType`).
- **Standard changes** are routine changes agreed once (`V19StandardChange`): an owner or admin proposes one in cockpit Tickets → Standard changes (name, environment, optional repository, longest window 15 to 240 minutes, rollback plan); a second owner or admin approves it (never the proposer); any owner or admin retires it. A ticket raised from an active one is approved on raising when it fits: same environment, same repository when the template names one, no longer than allowed, and no freeze, closed change window or overlapping booking (`standardFit`). It records the approval as `standard:<id>`, so nobody is barred from deploying it. A ticket that doesn't fit is raised as a normal change and the preview lists why first. The template's repository and rollback plan fill empty fields. Tickets already raised keep their approval when a template is retired.
- **Emergency changes** need a written reason, may start now, last at most 6 hours, and need exactly one approver whatever the risk (never the requester; the risk is still scored and shown). They come first in Needs your decision. They do not get past a freeze or closed change window: the gate is unchanged, and break-glass (/docs/break-glass) stays the way past a freeze. Once deployed, someone who could approve it, other than the requester, writes a review (POST `action: "review"`, `V19ChangeTicket.review`) within 3 days; until then it shows "Review due in …" or "Review overdue by …" and counts in Needs you.
- Placement: daily use (choosing the kind, raising, reviewing) in desktop Tickets → Change requests and cockpit Tickets; setting up standard changes is admin setup, so cockpit only.
- Audit: `change_ticket.standard_proposed`, `.standard_approved`, `.standard_retired`, `.reviewed`; `change_ticket.raised` names the kind.
- Migration `20261207191000_v19_change_types` (columns `changeType`, `emergencyReason`, `standardChangeId`, `review`; table `V19StandardChange`) must be applied to production with the deploy. Before it, reading tickets fails with `migration_pending` (the new columns are selected), so apply it first.

## Overdue reviews and the emergency count (round 4, December 7, 2026)

- **The hourly sweep stays fair.** `sweepTickets` reads up to 150 of the oldest and 150 of the newest open tickets (so tickets whose deploy never finishes can't keep newer ones from closing), walks workspaces in a shuffled order and stops starting new ones after 45 seconds (`deferredWorkspaces`, picked up next hour). A ticket whose close fails, or whose reminder can't be prepared, is logged and the others carry on. Migration `20261209080000_change_ticket_sweep_indexes` adds the two cross-workspace indexes it reads with; without it the sweep still works, just slower.
- **One reminder per overdue review.** The hourly cron (`sweepTickets` → `remindOverdueReviews` in `ticketHttp.ts`) looks at emergency tickets from the last 30 days. When a deployed one's review is past due (`reviewOverdue`), it emails the requester (told it waits on someone else, since they can't review their own change) and everyone who could write it (the environment's approver group, otherwise owners and admins; verified emails only), using `overdueReviewEmail`. It writes the audit event `change_ticket.review_reminded` first and only sends when that record was written, so the same review is never reminded twice and a failed audit write can never become an hourly email. Before the round 3 migration it does nothing.
- **The review counts from the deploy.** `deployedAtOf` takes a successful closure back by the 24-hour watch, so the due date no longer moves a day later when the ticket closes (round 3 counted it from the closure).
- **Emergency count.** The ticket list shows one line under the heading when there were emergency changes in the last 30 days: "3 emergency changes in the last 30 days · 1 review overdue" (red when any is overdue; nothing at all for a calm team). The heading count now reads "N need you", because it includes reviews as well as decisions (`emergencySummary`, `needsYouText`).
- No migration.

## Emails for approvers and requesters (last phase, December 12, 2026)

- **Approvers hear at once.** When a ticket is raised and still needs approval, V19 emails the people who can approve it and have asked for approval emails (cockpit Services → Email notifications, "A deployment or change ticket needs my approval", for every environment or just one). It is the same opt-in as deploy approvals, so nobody gets a second switch. Never the requester, never someone who already approved; the environment's approver group when it names one, otherwise owners and admins; if the group can't be read nobody is emailed. A standard change that is approved on raising sends nothing.
- **One follow-up when time is short.** The hourly cron emails once more ("Still waiting for approval") when a ticket raised over an hour ago still waits and its window starts within 2 hours or has started (`nudgeWaitingApprovals`). Once per person per ticket; a person who was already approved-by is left out.
- **The requester hears the decision.** When a ticket is approved or rejected, the requester gets one email naming who decided and their note, with the window in UTC. For a ticket that needs two approvers it is sent when the second approves.
- Emails carry the key, title, environment, window, kind, risk and one link to the ticket. No summary text, no rollback plan. They are sent after the response, so raising and deciding never wait on mail. Delivery is once per person (`ReleaseEmailDelivery`), and a failed send is retried by the release email retry job while the ticket still waits and its window is open.
- Code: `renderTicketApprovalEmail`, `renderTicketDecisionEmail` (`lib/releaseops/releaseEmailNotifications.ts`), `emailTicketApprovalRequest`, `emailTicketDecision` (`releaseEmailNotificationsServer.ts`), called from `ticketHttp.ts`.
- No migration.

## Move a ticket's window (last phase, December 12, 2026)

- **Move instead of withdraw and raise again.** The requester, an owner or an admin presses Move the window on an open ticket (desktop Tickets → Change requests, cockpit Tickets), picks a new start and length or one of the free slots shown, and sees in one sentence what the move does to its approval before pressing Move. Allowed until a deploy is made under it (`deploy_started` after that) and never on a closed, rejected or withdrawn ticket.
- **Approvals cover the window they saw.** Approvals are kept only when the new window lies inside the approved one (a shorter change is the same change). Any other move clears them and the ticket waits for approval again; its approvers get one "Window moved, approval needed" email (opt-in like other approval emails). The risk is scored afresh for the new window, so the number of approvers can change.
- **Kinds stay honest.** An emergency stays within 6 hours. A standard change stays pre-approved while it still fits its standard change, otherwise it becomes a normal change and needs approval.
- The slot on the deploy calendar moves with the ticket (booked fresh when it had none). Audit `change_ticket.rescheduled` names the old and new windows and whether approvals were cleared.
- API: POST `action: "reschedule"` `{ id, windowStart, windowEnd, preview? }` on `/api/control|desktop/change-tickets`; with `preview: true` nothing is saved. Rules `rescheduleRefusal`, `rescheduleOutcome` (`ticketKernel.ts`), words `rescheduleHeadline`, `rescheduledText` (`ticketPresentation.ts`).
- No migration.

## Change tickets from a pipeline (last phase, December 12, 2026)

- **The Harness and Octopus gap.** Their pipelines open a change request and wait for its approval before they deploy. A V19 pipeline now does the same with V19's own tickets: `POST /api/v1/v19-change-tickets` raises one, `GET ?key=V19-n` says whether it may deploy now (`standing`), then `POST /api/v1/deployments` with `changeTicket: "V19-n"` deploys under it.
- **As the key's owner.** A key with the new `change:tickets` scope acts as its owner, the same person its deploys run as (they must still be a member who can deploy). So the owner can't approve the pipeline's ticket, an approver can't deploy under one they approved, and the key never has admin powers. Every audit entry names the key.
- **Safe retries.** Raising again with the same title on the same environment while the owner's ticket is still open returns it (`reused: true`). `startsAt: "next"` takes the first free slot in 14 days.
- `standing` is `{ mayDeployNow, waitingFor: "approval" | "window" | null, final, reason }` (`ticketStanding` in `lib/changeTickets/v19/ticketApi.ts`, pure). `final` means it will never allow a deploy (rejected, withdrawn, closed), so a pipeline stops waiting.
- `DELETE ?key=V19-n` withdraws the owner's own ticket; never anyone else's.
- SDKs in TypeScript, Python, Go and Swift (`raiseChangeTicket`, `getChangeTicket`, `listChangeTickets`, `withdrawChangeTicket`); see `sdk/README.md`.
- Code: route `app/api/v1/v19-change-tickets/route.ts`, request rules `parseApiTicketRequest` (`ticketApi.ts`), server `apiRaiseTicket`, `apiReadTicket`, `apiListTickets`, `apiWithdrawTicket` (`ticketHttp.ts`), reusing `createTicket` and `decide`.
- No migration. No `vxl` CLI command yet.

## Where it lives

- Desktop: Tickets → Change requests (V19 change tickets above release plans). The ticket's slot shows in Deployments → Calendar.
- Cockpit: Tickets (V19 change tickets section, deep links `?ticket=V19-n`, `?new=1&environmentId=&start=`); Governance environment change-ticket rule option "Approved V19 change ticket"; deploy calendar rules in Governance → Deploy calendar.
- API: `/api/control/change-tickets`, `/api/desktop/change-tickets` (`?slots=1&environmentId=&minutes=&days=` for free slots; POST `action: "preview"` for the risk as typed, nothing saved, `{ incomplete: <reason> }` until the window is valid), cron `/api/cron/v19-change-tickets` hourly.
- Code: pure kernels `lib/changeTickets/v19/ticketKernel.ts`, `calendarKernel.ts` (booking facts, free slots); server `ticketHttp.ts`; browser-safe `ticketPresentation.ts`; gate `lib/releaseops/changeTicketStore.ts` (`v19TicketGate`).
- Audit: `change_ticket.raised`, `.approved`, `.rejected`, `.cancelled`, `.closed`, `.reviewed`, `.review_reminded`, `.rescheduled`, `.standard_proposed`, `.standard_approved`, `.standard_retired`.
- Migration `20261206201000_v19_change_tickets` (table `V19ChangeTicket`, with `deploySlotId`) must be applied to production at the next release, after `20261206193000_deploy_calendar`. Until then the routes answer `migration_pending`.

## Honest limits

- Not yet exercised against a live database; tests are kernel, presentation and component tests.
- Deploy under it exists in the desktop app only; in the cockpit the next-step line says to deploy under the key.
- The quietest-hour hint uses UTC hours and needs at least five past deploys in that hour.
- Booking the calendar slot is best effort: if the deploy calendar is unavailable the ticket is still raised, without a slot.
- Approval emails go only to people who switched them on; a workspace where nobody has gets none, and the in-app Needs you list is still the place every approver sees. Covered by mocked-database tests, not yet seen in a real mailbox.
## How changes went, and the auditor's copy

One line above the ticket list counts the last 30 days: changes raised, the share of deployed changes that went well (successful or successful with incidents, out of successful + with incidents + failed, shown once three are deployed), failures, the median minutes from raising to the last person's approval (standard-change approvals left out, shown once three are approved) and emergencies. It reads the same 200 tickets the list does (`ticketMetrics`, `metricsLine` in `lib/changeTickets/v19/changeMetrics.ts`, pure). Owners and admins download every ticket raised in a period, at most 400 days and 5,000 rows (said in the file when cut), from cockpit Audit & Security → Evidence for auditors → V19 change tickets (`GET /api/control/change-tickets?export=csv&from=&to=`, `X-Content-SHA256` header, audit `change_ticket.exported`). Cells starting with = + - @ are written with a leading apostrophe so a spreadsheet never runs them.

- No CAB meetings. An overdue emergency review gets one email; there is no second reminder and no escalation beyond it.
- Standard and emergency changes and the overdue-review reminder are covered by kernel, presentation, component and mocked-database tests only, not yet run against a live database or a real mailbox.
