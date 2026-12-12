# Production guard — the V19 production standard

December 8, 2026. Round 1 of "upgrade 3": monitoring that prevents production issues instead of reporting them.

## The new way of thinking

Most teams treat monitoring as a smoke alarm: it rings after customers are hurt, and a person decides what to do.
The teams with the fewest incidents work the other way round. They write down the conditions under which a
release may go out, and the tooling refuses anything that breaks them. V19 now ships that standard as code.

The V19 production standard, for a production environment with the guard on (`guard:strict`):

1. **Every release is watched.** No release goes out unless a V19 Watch check (an address check, or since round 18 a
   metric or log check) watches it and will tell someone or roll back when it fails.
2. **Proven below production first.** The exact commit already ran successfully in a lower environment for the soak
   time (default 30 minutes, `guard-soak:<10..1440>`), and Watch there is not failing it.
3. **Never deploy into a fire.** While production is failing in Watch, burning its error budget at a paging rate, or
   has an open high or critical incident, only rollbacks and stated fixes go out (fix forward, reason of 20+
   characters, audited `guard.fix_forward`).
4. **Someone is on call.** At least one on-call rotation has a person on it, so every alert reaches a human.

Already enforced beside it: spent error budget stops releases (`error_budget_exhausted`), change windows and
freezes, approvals and separation of duties, the stability warning.

Hard rules: anything V19 cannot read is "unknown" and **holds** the deploy (`guard_unavailable`); rollbacks never
pass through the guard; the audited emergency bypass still skips it, as it skips every gate; switching the guard off
is audited (`guard.switched_off`) and raises a security alert. Never describe the guard as preventing all incidents:
it lowers the chance a bad release reaches customers.

## Research (sources checked December 8, 2026)

- Google SRE workbook, chapter 5 "Alerting on SLOs" (sre.google/workbook/alerting-on-slos): multiwindow,
  multi-burn-rate alerts. Page at 14.4x burn over 1 hour (2% of a 30-day budget) and 6x over 6 hours (5%), each with
  a short window at 1/12 of the long one so the alert clears soon after the fix; ticket at 1x over 3 days.
- Google SRE workbook, appendix B "Example error budget policy" (sre.google/workbook/error-budget-policy): when the
  budget is spent, halt changes except P0 fixes and security fixes until the service is back within its SLO.
- Datadog Deployment Gates (docs.datadoghq.com/deployment_gates) and Watchdog Faulty Deployment Detection
  (docs.datadoghq.com/watchdog/faulty_deployment_detection): gate a rollout on monitors and on automatic detection of
  a new version's errors versus the previous one.
- Grafana Cloud's multi-window multi-burn-rate guide (grafana.com blog, 2025-02-28) and Datadog/Splunk burn-rate
  monitor docs: the same 14.4x/6x thresholds are the industry default.
- Progressive delivery (Argo Rollouts analysis, Flagger, Spinnaker Kayenta): promote only after a canary or a lower
  stage passes automated analysis for a bake time. V19 Hosting already has gradual rollouts with automatic rollback;
  the soak rule brings the bake time to every deploy target.
- Alert fatigue (Google SRE book "Monitoring distributed systems", PagerDuty incident response guide): page only on
  symptoms customers feel, every page must be actionable and reach a person. Hence "Someone is on call" and Watch's
  "a failing release must tell someone".

## Audit of V19 before this round

| Area | What existed | Gap |
|---|---|---|
| V19 Watch | HTTPS checks per release, verdict, notify/rollback, status pages, signal API | Nothing required a release to be watched |
| Error budgets | `slo:` tags, hourly samples API, exhausted budget blocks prod, 14.4x 1-hour burn after a deploy recommends rollback | Single window only (no slow burn); budgets only by API |
| Hosting | Gradual rollouts with automatic rollback, release health, alerts, errors, vitals | Only for V19 Hosting apps |
| Live truth | Claimed vs serving commit | Advisory only |
| Gates | Windows/freezes, approvals, stability warning, ring gates (commit in ring N-1) | No soak time, no "production is on fire" gate, no on-call requirement |
| On-call | Rotations, escalation, ack | Not tied to deploys |

## Round 1 (this change)

- `lib/guard/guardKernel.ts` (pure rules, deploy decision), `lib/guard/guardServer.ts` (facts, on/off, audit).
- Deploy gate in `lib/releaseops/governedDeploy.ts` after the blocked-release check; desktop preflight returns the
  report (`guard`) and blockers; desktop Deploy shows the four rules and a fix-forward reason box.
- Error budgets gain the slow burn (`slowBurning`: 6 hours at 6x and the last hour at 6x).
- Cockpit Watch → Production guard (`components/cockpit/watch/ProductionGuardPanel.tsx`, `/api/control/guard`).
- Security alert `production_guard_off`. Docs `/docs/watch#production-guard`, demo step `11w2`.
- No migration: the guard is environment tags.

## Round 2: error budgets that count themselves

- `lib/slo/autoSamples.ts` (pure hourly counts) and `lib/slo/autoSamplesServer.ts` (`syncAutoSlo`), run by the Watch
  cron every 5 minutes after the checks (`V19_AUTO_SLO=off` stops it). For each `slo:`-tagged environment, each Watch
  service becomes the sample service `<name> (V19 Watch)`: check runs (good when passed) plus Hosting requests
  (good unless 5xx) for the current hour and the two before. Both sources are added, never swapped, so an hour only
  grows and re-sending is safe under the "never lower failures" rule. Samples go through `recordSloSamples`, so the
  fast-burn rollback alert works the same. Per-environment isolation, 45 s budget, then deferred.
- Switching the guard on adds `slo:99.9` when the environment has no target (`withDefaultSlo`); an existing target is
  never changed. The cockpit panel says the target and where it is counted from.
- No migration.

## Round 3: every way into production

- V19 Hosting deploys (Deploy button, Git auto-deploy, deploy hooks) already run through `runGovernedDeploy`, so the
  guard held them from round 1; round 3 lets a person fix forward from the cockpit: `guardFixReason` passes through
  `governedAppDeploy` and `/api/control/hosting/apps/<id>/deploy`, and the Deploy dialog stays open on a guard
  refusal with the guard's sentence and, for `guard_fix_reason_required`, a "What this deploy fixes" box. Hosting
  previews, folder uploads and release addresses run on the preview server and never touch production.
- Agent gateway (`getGatewayRequest`, which AI agents and all four external gates poll): an approved deploy-like
  request naming a guarded production environment runs `gatewayGuardStep` (pure, `guardKernel.ts`) each time it is
  read. Fire or unknown → `mayProceed: false`, reason `production_guard_holds` (external gates keep waiting, like a
  freeze); Watch or on-call missing → `production_guard_refuses` (reported as failed). The fix-forward reason is the
  approver's decision note (20+ characters). The soak rule is not checked here: V19 doesn't see the commit or where
  it ran. Requests that name no workspace environment are not guarded.
- External gates write `lastError: production_guard_holds` while held and audit `guard.external_held` once when a
  hold starts.
- No migration.

## Round 4: production signals reach a person

The guard required someone on call, but nothing paged them: a failing Watch service or a burning error budget only
sent a webhook. Now, on every environment with the guard on, the Watch cron (after the checks and the automatic error
budgets) runs `syncGuardPages` (`lib/guard/guardPagesServer.ts`, kernel `guardPages.ts`, kill switch
`V19_GUARD_PAGES=off`):

- One incident per signal: a failing V19 Watch service (high, linked to the release Watch is judging), a fast burn
  (high) and a slow burn (medium), both linked to the latest successful deploy. A service burning fast doesn't also
  page for its slow burn. Reporter `v19_production_guard`, ids `grdinc_<kind><environment><signal><minute>`.
- V19 On-call pages those incidents through the workspace's escalation policy (severity matching as for any
  incident: high and critical by default, so a slow burn pages only when the policy includes medium), escalates them
  and closes the page when the incident closes.
- The incident resolves itself when its signal clears. A failed read never resolves anything. When a person resolves
  one or marks it won't fix while the signal is still on, V19 doesn't open it again for 6 hours.
- These incidents are left out of the guard's own "never deploy into a fire" count, since the signal behind them is
  already counted. They do show on Tickets, in deploy risk and stability warnings like any incident.
- Audit `guard.incident_opened` / `guard.incident_resolved`. Each environment is isolated; 45 s budget, then deferred.
- Alert-noise report: cockpit Watch → Production guard says how the guard's pages in the last 30 days were handled
  (`guardPageNoise`, `pageNoiseLine`): answered, closed on their own before anyone answered, still open, and a plain
  warning when most went unanswered (at least four, half or more unanswered). Unreadable is said, never "no pages".
- No migration.

## Round 5: the guard where people deploy

The guard spoke only once someone pressed Check readiness. Now it is said before that (`lib/guard/guardStanding.ts`,
pure; route `GET /api/desktop/guard` over `guardOverview`, desktop sessions with `pipeline:read`):

- Desktop Deployments → Deploy: each production environment button carries a short tag (Guard on, Guard holding,
  Fixes only, Guard checking) and the selected environment gets one line (`guardStanding`): every rule holds (and each
  deploy still needs its commit to have run below production for the soak time), production is unhealthy so only a
  rollback or a stated fix goes out, the guard holds every deploy and what fixes it, it can't check right now, or it is
  off. Unreadable means no line; Check readiness still gives the full rules.
- Needs you (owners and admins): a guarded environment the guard holds because something is missing, no Watch on it
  or nobody on call (`guardSetupGaps`). A fire is not listed here, it already reaches Needs you through Watch and the
  On-call pages of round 4; an unreadable fact usually clears in a minute. The item's id names what is missing, so it
  alerts once and again only when that changes. It counts on the Deployments badge (amber), sits with production
  problems on Home, alerts from the background, and opens On-call when only a rotation is missing, Deploy otherwise.
- No migration.

## Round 6: the guard in the release evidence pack

An auditor asking "how do you know production was healthy and the release proven when it went out?" now gets the
answer inside the signed pack for that commit, not from someone's memory.

- `runGovernedDeploy` records what the guard decided for every deploy it checks: `guard.release_checked` (decision
  `clear` or `fix_forward`, with the reason) when it lets the deploy through, and its refusals through the existing
  `release.gate_refused` row, now carrying the same detail. The detail (`guardEvidence`, pure) is the commit, the soak
  and the four rules as the guard saw them (rule, status, why; no fix text). Rules are empty when V19 couldn't build
  the report at all.
- The release evidence pack (`v19.release-evidence/v3`, same format version, as with Reach) gains `productionGuard`:
  one record per decision for this repository and commit (`packGuardRecord` reads the audit rows and drops anything
  malformed or for another commit, repository or gate), `summary.guardChecks`, timeline entries `guard.passed`,
  `guard.fix_forward`, `guard.held` (`guardRecordSummary`), and `guard.csv` in the zip. Deployments carry
  `rollbackOf` when they were rollbacks.
- Gap: once the guard decided anything for the commit, a production deployment (not a rollback) the guard never let
  through is named, "the guard was off there, or it was an emergency bypass". Workspaces that don't use the guard
  get no new gap. Switching the guard off is already audited and alerted.
- Honesty: the guard letting a deploy through is not the deploy going out; other gates still apply and the
  deployments list says what happened. Reading the guard records is not best-effort: if they can't be read the export
  fails, so the signed pack never wrongly says "no guard check recorded".
- External deploys (Agent gateway, Azure DevOps, GitLab, Harness, Octopus) are not in the commit's pack: V19 doesn't
  see their commit.
- No migration.


## Round 7: the guard in the regulator evidence pack

The release pack answers for one commit; a regulator or auditor tests a whole period. The regulator evidence pack
(DORA, SOX, SOC 2, PCI DSS, ISO 27001, HIPAA, HITRUST, NIST SP 800-53) now carries `productionGuard` beside its
controls:

- `checks`, `passed`, `fixForward`, `held` and `guardedEnvironments` from the period's `guard.release_checked` and
  guard `release.gate_refused` audit rows on production environments (`regulatorGuardDecision` reads each row and
  drops other gates' refusals and malformed details), with every decision listed (`decisions`).
- `unchecked`: production deployments to an environment the guard was deciding for (from its first decision there
  in the period) with no passed or fix-forward check for that environment, repository and commit made before the
  deployment (one minute of slack, since both happen in the same request). Rollbacks (`rollbackOfExecutionId`) and
  emergency bypasses are never guarded, so they are left out. A guard switched off part-way shows its later deploys
  here; the sentence says "the guard was off then, or the record is missing" rather than guessing.
- It informs the controls (proven below production is testing evidence, a stated fix is a documented emergency)
  without changing their coverage numbers. The pack stays `version: 1`; the guard is part of its digest.
- The CSV adds two comment lines (counts, and the unchecked deployments or "every ... has a guard check"); the
  Auditor Room shows a Production guard section when the guard decided anything in the period.
- Reading the guard rows is not best-effort: an unreadable list fails the pack (503) rather than reporting guarded
  deployments as unchecked. More than 20,000 guard rows marks the pack truncated.

## Round 8: alert noise across every incident source

Round 4 made production problems page a person, and its Production guard line only counts the guard's own pages.
Paging only prevents incidents while people still trust it, so On-call now has a Noise tab (owners and admins, in
the cockpit) over every source:

- `pageNoiseReport` (`lib/onCall/pageNoise.ts`, pure) groups the last 30 days of pages by where the incident came
  from, read from its id: `grdinc_` production guard, `depinc_` failed deployments, `btinc_` V19 Batch (failed or late runs), anything else reported by a person.
- Per source: pages, answered, closed unanswered (resolved before anyone acknowledged), open, escalated, and the
  median minutes to answer. A source is marked mostly unanswered once at least 4 of its pages were decided and half or
  more closed unanswered: the signal cleared by itself, so the alert is too tight or nobody is really on call.
- The same title paged 3 or more times under one source is listed (top 5) as paged again and again.
- `readOnCall(..., { noise: true })` reads at most 2,000 pages and says so in the line when it hit that cap. The read
  is best-effort: on failure the report is `null` and the tab says it couldn't be read, never an empty report.
- It describes only; it never mutes an alert or changes a policy. Desktop is unchanged (setup belongs in the cockpit).
- No migration.

## Round 9: what to do about a noisy source

The noise report said what happened; it now also says where to look. `noiseAdvice` (`lib/onCall/pageNoise.ts`) gives
each source at most two suggestions, each with a cockpit link, built only from its pages:

- Production guard, mostly unanswered: if the unanswered pages are mostly slow error-budget burns, take medium out of
  the severities the production escalation policy pages for; if they are failing Watch checks that recovered, look at
  the check (a longer timeout or a steadier address); otherwise look under Watch for signals that come and go.
- Failed deployments, mostly unanswered: someone likely fixed or re-ran them first, so they may not need to page.
- V19 Batch, mostly unanswered: a later run usually succeeded first; look at flows that fail once and then pass under Batch flows.
- Reported, mostly unanswered: check someone is really on call at those hours (Schedules).
- Any source with 4+ pages where half or more went past the first step: check the first step and its wait; otherwise a
  median answer of 30+ minutes (3+ answered): shorten the first wait or add a second person.
- Shown under "Worth a look" in On-call → Noise; `/control/on-call?tab=escalation|schedules|noise` opens that section.
- Suggestions only: V19 never changes a policy or mutes an alert from them. No migration.


## Round 10: who would be paged over the next two weeks

The guard's "someone is on call" rule only checks that a rotation has a person in it. That passes while a shift
belongs to someone who left the workspace, before a rotation starts, or when no policy pages for high incidents.
`coverageReport` (`lib/onCall/coverage.ts`, pure) walks the escalation policy for critical and high incidents over the
next 14 days at every point the answer can change (shift handoffs and cover starts and ends, each step checked at the
moment it would fire) and returns the stretches where a page would reach nobody (`nobody`, or `no_policy`) or only a
later step reaches someone (`late`, with the wait), and the former members whose shifts cause them.

- On-call → Schedules shows "Next 14 days" with the line and up to six stretches per policy; cockpit Production guard
  shows the same line with "See the gaps" (`/control/on-call?tab=schedules`), from `readCoverage` in `/api/control/guard`.
- A forecast of the setup as it stands now, never a promise that someone answers. Unreadable is `null` and said.
- It never changes a schedule or the guard's rule. Making the guard rule use it would hold deploys and is left for a
  separate decision. No migration.

## Round 11: the gap ahead where people work

The forecast now reaches the desktop app. Tickets → On-call shows "Next 14 days" (the line, up to six stretches in the
first schedule's time zone, rose for nobody, grey for late) from the `coverage` that `/api/desktop/on-call` already
returns. For owners and admins, Needs you adds one item (kind `coverage`) when a critical or high page would reach
nobody (`nobody` or `no_policy`) in the next 14 days: "A critical or high page would reach nobody in 2 days", with an
amber Tickets badge, a background alert "On-call has a gap ahead" and a click that opens On-call. Rules in
`lib/onCall/coverageAttention.ts` (pure, no imports, so the desktop can use it): `late` stretches show on the page but
never interrupt anyone; stretches already over are dropped; the id carries the first stretch and their number, so the
bell alerts again only when the gap changes; unreadable coverage makes no item and the page says it couldn't be worked
out, never that everything is covered. Still a forecast; it changes nothing. No migration.

## Round 12: wait for On-call gaps (opt-in)

An owner or admin can make "Someone is on call" look ahead (cockpit Watch → Production guard → "Wait for On-call
gaps", tag `guard-coverage:on`, off by default so nothing changes for existing workspaces). With it on, the rule also
reads the On-call forecast (`readCoverage`) and breaks when a critical or high page would reach nobody (`nobody`) or no
escalation policy pages them (`no_policy`) at any moment from now to 24 hours ahead (`COVERAGE_HOLD_HOURS`,
`coverageHoldGap` in `lib/guard/guardKernel.ts`). `late` stretches never hold (someone is still reached) and gaps further
out are left to On-call. An unreadable forecast is "unknown" and holds the deploy, as every guard fact does. Because the
rule is one a person fixes (cover the stretch), a fix-forward reason does not get past it, gateway requests are refused
at once (`production_guard_refuses`) and owners and admins see the usual guard Needs you item. Rollbacks and the
audited emergency bypass are never held. Changing the soak keeps the setting; switching the guard off removes it. Audit
`guard.coverage_hold_on|off`; turning it off is security alert `guard_coverage_hold_off` (medium). Why 24 hours: a fresh
release most often pages someone on its first day; a longer window would hold deploys for gaps days away that the
team can still fix. No migration.

## Next rounds

- Rotation gaps: hours in the last 30 days when a guarded production environment had nobody on call.

## Round 13: see what a change would do before making it

Switching the guard on used to be a leap: an admin found out which rules held deploys only after the switch. Cockpit
Watch → Production guard now says, for each production environment, what the next change would do to deploys right
now. Where the guard is off: "If you switch the guard on now, deploys here would be held. Every release is watched: No
V19 Watch service watches this environment." (or "would wait until V19 can check", or "could go out", with the reminder
that each deploy is still checked when it starts, including the soak). Where the guard is on without Wait for On-call
gaps, the same line for that setting, looking only at the On-call rule. The preview runs the same kernel as the real
gate (`reportFor` with the default soak, or the current policy plus the hold) and the line is `guardPreviewLine` /
`guardPreviewVerdict` in `guardKernel.ts`. It is built only for the cockpit (`guardOverview(…, { preview: true })` from
`GET /api/control/guard`), changes nothing and is not audited. A preview that can't be built is `null` and the panel
says so; it is a reading of the current facts, never a promise about a later deploy. No migration.


## Round 18: metric checks count as watching

Rounds 14 to 17 of V19 Watch added metric and log checks that compare each release with the one before it, down to
V19 Hosting checks that need no setup. The guard's first rule still only counted address (HTTPS) checks, so a service
watched only by metric checks held every deploy as "no check switched on". Now `guardServer` also counts the service's
enabled `WatchMetricCheck` rows (`enabledMetricChecks`; before that table exists there are none, any other read failure
makes Watch unknown and holds, as before), and either kind makes a service watched. The rule says what watches the
release ("API is watched by 2 address checks and 1 metric check and will act on a failing release.", `watchedBy`), and
when every unwatched service is linked to a V19 Hosting app the fix is the one press: "In Watch, press Add V19 Hosting
checks: they need no setup." The other rules, the preview, Needs you and evidence packs read the same rule, so they
follow. A metric check only runs while a release is new (a canary, or inside the service's window), so it watches
releases, not the service between them; a failing comparison still makes Watch Failing, which the "never deploy into a
fire" rule already reads. No migration.
