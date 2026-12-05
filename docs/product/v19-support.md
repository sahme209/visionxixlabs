# V19 Support (AI support assistant)

V19 Support answers customers on three channels and resolves common problems without a person:

| Channel | Entry point | Reply |
|---|---|---|
| Contact form | `POST /api/contact` queues a `CONTACT_RESOLUTION` AgentJob; it runs right after the response and every 5 minutes via `/api/agents/run` | Email |
| Email to support@ | Resend `email.received` webhook → `POST /api/support/inbound-email` (Svix-signed) | Email in the same thread |
| In-app chat | Chat bubble → "Talk to V19 Support" → `POST /api/support/agent` | Chat |

Code: `lib/supportAgent/` (pure kernel, policy, replies and tokens; `agent.ts` runs one turn through injected tools; `*.server.ts` holds the live tools). Conversations are `Lead` rows (`source` = `contact`, `support_email`, `support_chat`) with the transcript under `fullPayload.support`; every turn writes an `AuditLog` entry `support_turn`. The founder console's Contact requests list shows them with escalation badges.

## What it does on its own
- Answers how-to questions from the V19 docs index, live service status, pricing, downloads, vendor and security questionnaires (self-serve pack, honest self-assessment wording, no compliance claims).
- Sends password reset links (single use, one hour) and fresh verification links — only to the address stored on the account.
- Refunds unused prepaid credit packs within 30 days (Terms), up to `SUPPORT_AUTO_REFUND_MAX_CENTS` (default $500), when an owner or admin asks and confirms. The policy is re-checked at confirmation; Stripe's idempotency key makes a second click a no-op. `SUPPORT_AUTO_REFUNDS=off` pauses this.
- Logs bug reports; ignores unsolicited sales pitches.
- Reviewed facts in `lib/support/knowledgeBase.ts` cover questions the docs index alone answered badly (updated 2026-12-03): "Does V19 guard GitHub Copilot?" (Copilot CLI and VS Code agent sessions on macOS and Linux via `vxl guard config --for copilot`; not the github.com cloud agent, not Windows yet), "What's your SLA?" (no contractual uptime or response-time terms; link to `/trust#security-review`, worded so it passes the forbidden-claims check) and "Is V19 free for personal projects?" (`/personal`). Tests: `lib/support/__tests__/customerScenarioFacts.test.ts`.

## Quality loop (closes itself)
- **"Did this solve it?"** Every email reply that answered something (not a request for more detail, not a "you're welcome") ends with one signed link to `/support/rate` (30 days, one per reply). Opening the page records nothing; the customer presses "Yes, it's solved" or "No, not yet". "Not yet" needs a short note of what's still wrong; V19 Support answers that note like a new message. A second "not yet" on the same conversation goes to a person (reason `customer_unsatisfied`) and the customer is told. In-app chat shows the same question as Yes/No buttons under each answer; "No" asks what's still wrong and the new answer appears in the chat. Recorded in AuditLog `support_rated` `{ channel, reply, value, decision }`. Rules: `lib/supportAgent/feedback.ts`; flow: `rateConversation` in `lib/supportAgent/conversation.server.ts`; endpoint `POST /api/support/rate` (same-origin, rate-limited).
- **"It's fixed" follow-ups.** When V19 Support tells a customer about a live problem, the conversation remembers it. After each hourly status sample, every such customer gets one email once all components work again (never while status can't be read; dropped quietly after 7 days). AuditLog `support_incident_followup` `{ channel, delivered, problems }`. Code: `lib/supportAgent/incidentFollowUp.server.ts`, called from `takeStatusSample`.
- **Knowledge gaps.** How-to questions the docs could not answer are stored on the conversation and grouped by their main words on `/founder/support` under "Docs to write next".
- **Founder console numbers** (`/founder/support`): share of rated conversations the customer called solved, typical and slowest-1-in-10 first-reply time, customers owed an "it's fixed" email, "not solved" notes in the customers' own words, and the watchdog's unusual-activity alerts from the last 7 days.

## What goes to a person (founder email + audit)
Legal matters, complete DMCA notices (incomplete ones get the missing elements listed), deletion and other privacy requests (a request for a copy of one's own data is answered automatically, see below), security reports, abuse reports, MFA lockouts without recovery codes, refunds outside the automatic policy (with a recommendation), a customer asking twice for a person, questions still unresolved after two follow-ups, and a second "not solved" rating on the same conversation.

## Guardrails
Every reply is signed as an AI assistant; asked "are you human?", it says so first. Replies are blocked if they promise response times, uptime or an SLA, claim SOC 2/ISO/HIPAA compliance, ask for secrets, or claim to be human. The optional V19 AI rewording (`V19_SUPPORT_AI_URL`) may only reword: it must keep every fact and may add no numbers or links.

## Configuration
| Variable | Purpose |
|---|---|
| `RESEND_API_KEY` | Sending replies and reading inbound mail |
| `RESEND_INBOUND_WEBHOOK_SECRET` | Svix secret of the Resend inbound webhook (`whsec_…`) |
| `SUPPORT_TOKEN_SECRET` | Signs reset, refund and "Did this solve it?" links (falls back to `NEXTAUTH_SECRET`); without it no rating link is added |
| `SUPPORT_FROM_EMAIL`, `SUPPORT_REPLY_TO` | Sender and reply-to (default support@visionxixlabs.com) |
| `SUPPORT_ESCALATION_EMAIL` | Where escalations go (default: first `ADMIN_EMAILS`) |
| `SUPPORT_AUTO_REFUNDS`, `SUPPORT_AUTO_REFUND_MAX_CENTS` | Refund switch and cap |
| `V19_SUPPORT_AI_URL`, `V19_SUPPORT_AI_MODEL` | Optional OpenAI-compatible V19 AI endpoint for rewording |

Inbound email setup (live since 2026-12-03): the root domain's MX record points at Resend receiving (`receive.forge.rmta.net`), so all mail to support@visionxixlabs.com goes to Resend. A Resend webhook for `email.received` posts to `https://visionxixlabs.com/api/support/inbound-email`, signed with `RESEND_INBOUND_WEBHOOK_SECRET` (Svix). Unsigned or badly signed requests are refused with 401. Every received message is also kept in the Resend receiving inbox.

## Autonomous operations (no person needed)
| What | Where | Record each action writes |
|---|---|---|
| Status incidents: opened after two bad hourly readings, moved to monitoring on recovery, resolved after two good readings; impact raised when a component goes down. "unknown" readings never open or close anything; incidents a person published are never touched. | `lib/status/incidentAutopilot.ts`, run by `/api/cron/status-sample` (hourly) | `StatusIncident`/`StatusIncidentUpdate` with `createdByUserId = "v19-ops-autopilot"`; AuditLog `status_incident_auto_opened` / `_updated` / `_resolved` |
| Trial ending within 3 days (once per trial end), failed payment (up to 3 reminders, 3 days apart), scheduled cancellation (once per period end) — emailed to owners, admins and finance viewers | `lib/billing/billingNotices.ts`, run by `/api/cron/customer-notices` (daily 15:00 UTC) | AuditLog `billing_notice_sent`, metadata `{ organizationId, kind: "trial_ending" \| "payment_failed" \| "cancellation_scheduled", key, recipients }` |
| One onboarding nudge to a sign-up 2–14 days old with no workspace | `lib/onboarding/onboardingNudges.ts`, same daily cron | AuditLog `onboarding_nudge_sent`, metadata `{ userId, kind: "no_workspace" }` |
| Activation reminders to a workspace's owners: once when it has no repository 3–21 days after creation, once when its first repository is 4–30 days old with no deployment. At most 50 a run, oldest stall first; shown per account on `/founder/funnel` | `lib/onboarding/activationNudges.ts`, same daily cron | AuditLog `activation_nudge_sent`, metadata `{ organizationId, kind: "no_repository" \| "no_deployment", recipients }` |
| Ops watchdog: contact requests left "running" by a timed-out run go back to the queue (or are marked failed with no attempts left); requests waiting over 20 minutes are answered now; requests V19 Support gave up on in the last 7 days go to a person and the customer is told; a status sample missing for 130 minutes is taken now; daily customer notices not run for 26 hours run now (de-duplicated, so nothing is sent twice). A repair that fails emails the founder at most once a day per check. | `lib/ops/opsWatchdog.ts` (rules) and `lib/ops/opsWatchdog.server.ts`, run by `/api/cron/ops-watchdog` (hourly at :35) | AuditLog `ops_watchdog_recovered`, metadata `{ check, action, detail }`; `ops_watchdog_alert` `{ check, error }`; daily heartbeat `customer_notices_ran` `{ trigger, billingSent, onboardingSent, activationSent }`; escalation `support_escalated` with reason `support_failed` |
| Unusual activity: each run counts the last 24 hours against the 14 days before it for support conversations, conversations passed to a person and "not solved" ratings (spike: above median + 3 robust deviations, at least double the median and an absolute floor of 10 / 4 / 3) and sign-ups (drop: none in a day that usually has 5 or more). It emails the founder at most once a day per metric and changes nothing. | `lib/ops/anomaly.ts` (rules) and `checkAnomalies` in `lib/ops/opsWatchdog.server.ts` | AuditLog `ops_anomaly_alert` `{ metric, kind, current, baselineMedian, threshold }`; shown on `/founder/support` |
| Weekly report: on Monday from 14:00 UTC (or the first run after a missed Monday) the founder gets one email covering the last 7 days against the week before: conversations, answered, passed to a person, share closed without them, "Did this solve it?" answers, time to first reply (median and slowest 10%), topics, "didn't help" notes, docs to write next, sign-ups, paying customers at risk, repairs, "it's fixed" emails, billing/onboarding emails and unusual activity. It states numbers only and needs no reply. | `lib/ops/weeklyReport.ts` (text and timing) and `sendWeeklyReport` in `lib/ops/opsWatchdog.server.ts` | AuditLog `ops_weekly_report` `{ conversations, passedToYou, signups }` |
| Incident emails: people who subscribe on /status (and open the confirm link) get one email when an incident opens, is updated or is resolved, by the hourly sampler or an admin, with the incident page link, a settings link to choose components (general notices still reach everyone) and a one-click unsubscribe. Separate from the one "it's fixed" email sent to customers who asked V19 Support about a live problem. | `lib/status/subscriptions.ts` and `lib/status/subscriptions.server.ts`, called from `lib/status/incidentAutopilot.server.ts` and the admin incident routes | AuditLog `status_subscribers_notified` `{ incidentId, kind, sent, failed, skipped }` |
| Customer health watch: once a day it snapshots the health band of every paying workspace (the same score as the founder's Workspaces page) and, when any slipped to "At risk" since the last snapshot, emails the founder once with each one's plan, score, reasons and link, plus who came back. The first snapshot is a baseline. Nothing is sent to customers. The weekly report shows paying customers at risk. | `lib/founder/healthWatch.ts` and `checkCustomerHealth` in `lib/ops/opsWatchdog.server.ts` | AuditLog `customer_health_snapshot` `{ bands, baseline, payingAtRisk, newlyAtRisk, recovered }` |

Switches: `STATUS_INCIDENT_AUTOPILOT=off`, `BILLING_NOTICES=off`, `ONBOARDING_NUDGES=off`, `ACTIVATION_NUDGES=off`, `OPS_WATCHDOG=off`.

## Personal data copies (automatic)

A request for a copy of one's own personal data ("send me a copy of my data", "right of access", "DSAR") is answered without a person. V19 Support emails a JSON file to the address on the V19 account, never to anyone else. The file holds the profile, sign-in methods, workspace memberships, the person's support conversations and recent account activity, with a SHA-256 checksum. It never contains password hashes, two-step secrets, recovery codes, tokens or billing IDs. One copy per account per 24 hours. An address with no account, and anonymous chat, get a neutral reply that doesn't reveal whether an account exists. Any mention of deleting, erasing or closing goes to a person, because deletion can't be undone. Record: `support_data_export_sent` with metadata {userId, hash, counts}. Code: `lib/supportAgent/personalData.ts`.
