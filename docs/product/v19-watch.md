# V19 Watch — V19's own release-health signal

Status: built; it runs only for workspaces that add a service. Not promoted: the monitoring integrations
(Datadog, Grafana, Checkly, New Relic, Dynatrace, CloudWatch and the rest) stay the default and keep feeding
release health. Watch is an extra option beside them, for teams that have no monitoring tool yet or want a
deploy-aware signal V19 owns end to end. Kill switch: `V19_WATCH=off` stops the 5-minute run.

## What it is

- **Service**: a repository deployed to an environment (optionally a V19 Hosting app). Up to 50 per workspace.
- **Checks**: HTTPS only, public addresses only (every DNS answer is checked inside the connection, so a
  name that later points at a private address is refused), redirects not followed, GET or HEAD, expected
  status range, optional "page must contain" text (first 64 KB), 1–10 s timeout, every 5, 15 or 60 minutes.
  Up to 10 per service. Sent with `User-Agent: V19-Watch/1.0`.
- **Per release**: each check result stores the deployment that was live then (newest successful
  `DeploymentExecution` for the repository and environment). Cockpit → Watch → By release shows runs,
  failures and p95 for the last five releases. For a V19 Hosting app, real requests, 5xx and p95 from the
  proxy count too (p95 is the p95 of per-minute p95 values: an approximation).
- **Verdict** (pure kernel `lib/watch/watchKernel.ts`, `releaseHealth`):
  - Failing: a check failed its last two runs; or half or more of the runs since the release failed; or real
    traffic has 5% or more 5xx (at least 5) and at least twice the previous release's rate.
  - Degraded: any failed run; a higher 5xx rate; p95 at least 1.5x + 100 ms slower than the release before.
  - Not enough data yet (`unknown`): fewer than two runs and fewer than 30 requests. Never treated as healthy.
- **Acting on a failing release** (once per service and release, `WatchTrigger`, only inside the watch
  window of 10–240 minutes after it went live):
  - `notify`: audit `watch.release_failing` + webhook `deployment.watch_failing`.
  - `rollback`: the same plus the governed rollback (`lib/releaseops/governedRollback.ts`) to the previous
    successful release, acting as the member who turned it on. Their deploy rights are checked again each
    time; approvals, change tickets, freezes and blocked releases still apply; the emergency bypass never.
    Outcomes: rollback_started, rollback_waiting_approval, rollback_refused, no_earlier_release,
    actor_unavailable.
  - Latency alone never rolls back.
- **Signal API** for pipelines and other V19 products (Flags auto-revert, On-call):
  `GET /api/v1/watch/signal?service=&environment=&repository=` with scope `release_gate:read`;
  in-process `readWatchSignals()` / `watchSignalsForCommit()` in `lib/watch/watchStore.ts`.
  SDKs: `getWatchSignal` (TS, Swift), `get_watch_signal` (Python), `GetWatchSignal` (Go).
- **Status pages**: `/watch/<slug>` (and `/watch/<slug>/badge.svg`), built with V19's own `/status`
  engine (`dailyBars`, `windowUptime`, `statusBadgeSvg`): 90 days of bars, hours without a check are "not
  checked", uptime is measured, never promised. Shows service names and status only. Unpublished pages 404.

## Where it lives

- Cockpit: **Build and run → Watch** (`/control/watch`): services, checks, by-release table, failing
  releases Watch acted on, status pages. Hosting app → Observability shows a "Release health (V19 Watch)" card
  that links to Watch (prefilled with `?app=`).
- Desktop: Deployments → release health panel shows a "V19 Watch · <service>" line for the commit; Watch
  verdicts feed the same Healthy / Investigate / Unhealthy verdict as connected tools. Setup stays in the cockpit
  (desktop/cockpit placement rule: daily → desktop, setup → cockpit).
- Agent: `read_release_health` returns the same `watch` field.
- Cron: `/api/cron/watch` every 5 minutes (`vercel.json`; self-hosted runner reads the same list). Samples
  are kept 90 days.
- Data: `WatchService`, `WatchCheck`, `WatchSample`, `WatchTrigger`, `WatchStatusPage`
  (migration `20261206130000_v19_watch`, must be applied to production before release).
- Audit: `watch.service_created|updated|deleted`, `watch.check_created|updated|deleted`,
  `watch.status_page_created|updated|deleted` (field names only), `watch.release_failing`.

## The board (round 2, 2026-12-07)

- `/control/watch` is a live board: a verdict count line at the top (each count jumps to the first service in it), a freshness note ("Live · read 12 s ago", or "Couldn't refresh" with Refresh), refresh every 30 s and on returning to the tab.
- Services sort failing → degraded → not enough data → healthy (`urgencyRank`).
- One next step per service from the pure `nextAction` kernel: Roll back to <previous commit> (failing/degraded, earlier release, can manage), rollback in progress, Add the first check, Every check is paused.
- **Roll back by hand** (`roll_back` on `/api/control/watch`, `rollBackNow`): the same governed rollback, acting as the person who clicked, two-step confirm. Recorded on the release's WatchTrigger (action `manual_rollback`), so neither a person nor Watch starts a second one. Audit `watch.rollback_by_hand`.
- **Run now** (`run_check`, `runCheckNow`): one run, recorded like a scheduled run against the live release, at most every 30 s per check (`RUN_NOW_COOLDOWN_MS`), claimed like the cron. Never rolls back by itself. Audit `watch.check_run_now`.
- Releases show as tiles (newest first, live marked) with a per-release verdict from their own runs (`releaseRowVerdict`); each check has a 24-run strip (height = latency, red = failed).
- "What Watch did" is a timeline; by-hand rollbacks are marked.
- Hosting card and desktop Release health show the same next step and deep-link to `/control/watch#watch-<service>`.

## Needs you in the desktop app (round 3, 2026-12-07)

- `GET /api/desktop/watch` (desktop session, `pipeline:read`) lists services whose live release is failing or degraded
  (`watchAttention` in `lib/watch/watchStore.ts`): name, environment, first reasons, live and previous commit, and what
  Watch already did for that release. Healthy and "not enough data yet" are left out.
- The desktop reads it with the other "needs you" lists (every minute and on focus): a red Deployments badge, the
  top-bar bell, the Home Gravity picture (beside failed deploys) and an urgent background alert "A live release looks
  unhealthy". The alert id carries the live release, so a new failing release alerts again; the same one never repeats.
- Deployments → Needs you lists unhealthy releases first (before failed deploys and approvals), with the first reason,
  when it went live, Look closer in Watch, and Roll back to <previous commit> → Yes, roll back.
- `POST /api/desktop/watch { action: "roll_back", serviceId }` needs `deploy:execute` and runs `rollBackNow` with the
  desktop's own governed rollback (`runGovernedRollback`, source desktop, the desktop GitHub write guard), as the person
  clicking. Once per live release, shared with the cockpit board and automatic rollback; an approval is still asked for.

## Metric checks during canary and soak (2026-12-09)

From the Harness/Octopus gap audit: V19 itself queries the team's own metrics during a gradual rollout and the soak after a release, compares with before the change and feeds the result into rollback. Before this, release health only read alert states (`lib/integrations/signals/releaseSignals.ts`) and the canary only compared the traffic V19 Hosting's proxy saw.

- **Where**: cockpit Watch, under each service, "Add metric check" (`components/cockpit/watch/MetricChecks.tsx`); `POST /api/control/watch` `save_metric_check` / `delete_metric_check`; audit `watch.metric_check_created|updated|deleted`. Up to 5 per service.
- **Providers**: the workspace's existing release-signal connections, read-only. Prometheus or Grafana: `GET /api/v1/query_range` (`PrometheusReadClient.queryRange`, one point a minute, ~250 points max). Datadog: `GET /api/v1/query` (`DatadogReadClient.querySeries`; app key needs `timeseries_query`). CloudWatch: `GetMetricData` with a Metrics Insights `SELECT` expression through the keyless role (`readCloudWatchMetric`; role needs `cloudwatch:GetMetricData`). New Relic (round 19, December 12): NRQL through NerdGraph `POST /graphql` (`NewRelicReadClient.nrqlSeries`, User API key); the check is an optional `<accountId> |` then one `SELECT` (`parseNrqlCheck`), V19 appends `SINCE <from> UNTIL <to> TIMESERIES 1 minute`, so `SINCE`, `UNTIL`, `TIMESERIES`, `FACET`, `COMPARE WITH`, `LIMIT` and `SLIDE BY` are refused; without an account ID the key must see exactly one account (`newrelic_account_required`); a bucket must hold one value (percentile objects with one number are unwrapped), empty buckets are dropped (`parseNrqlSeries`), GraphQL errors are `newrelic_query_failed`. Dynatrace (same round): `GET /api/v2/metrics/query` with `resolution=1m` (`DynatraceReadClient.metricSeries`, token needs `metrics.read`), one metric and one dimension set (`parseMetricSeries`). A query must return exactly one series (`metric_series_count:<n>` otherwise).
- **Rules** (`lib/watch/metricVerification.ts`, pure): windows `compareWindows` (since the change, at most the last hour, at least 5 minutes old; baseline the same length before the change, at least 30 minutes); `compareMetric` averages each window, needs 3 points in each, counts only the worse direction, ignores changes up to `minChange`, degraded at `warnPercent` (default 20), failing at `failPercent` (default 50). A 0 baseline has no percentage: failing only past a set `minChange`, else at most degraded. Unreadable or too few points is `unknown`, with the reason, never a pass and never a rollback.
- **When**: the Watch cron (`runMetricChecks` in `lib/watch/watchMetricsServer.ts`, every 5 minutes, 45 s budget, claimed by `lastRunAt`, `V19_WATCH_METRICS=off`) runs a check only while a V19 Hosting canary of the service's app is running (subject `canaryRolloutId`, window from the canary's first minute) or the live release is inside the service's window (`executionId`). Results are `WatchMetricResult` rows (90 days).
- **Into rollback**: `releaseHealth` takes the newest line per check for the live release: failing → Failing (Watch notifies or starts the governed rollback, as before), degraded → Degraded, unknown listed as a reason. `tendCanaries` reads `canaryMetricRollbackReason`; `canaryDecision` rolls back on it when automatic rollback is on and otherwise holds (never advances or promotes past a failing metric). First failure per check audited `watch.metric_failing`.
- **Log checks** (same day, round 15): providers `datadog_logs` and `aws_cloudwatch_logs` read through the Datadog and CloudWatch connections (`METRIC_CONNECTION`). Datadog: `POST /api/v2/logs/analytics/aggregate`, count with `interval: "1m"` (`DatadogReadClient.countLogs`, `parseLogCounts`; app key needs `logs_read_data`; `meta.status` other than `done` is `datadog_logs_incomplete`). CloudWatch: query `"<group>[, …] | <commands>"` (`parseLogsInsightsCheck`: up to 5 groups, no `stats`/`limit`/`dedup`), V19 appends `| stats count(*) as v19_count by bin(1m)`, `StartQuery` + `GetQueryResults` polled up to 20 s then `StopQuery` (`readCloudWatchLogCounts`; role needs `logs:StartQuery`, `logs:GetQueryResults`, `logs:StopQuery`). `minuteCounts` turns buckets into one count per whole minute, quiet minutes 0, the newest `LOG_INGEST_LAG_MINUTES` (2) left out; the reason says "a minute". A search matching nothing reads as 0 (said in the form). Elastic is not offered: the connection is a Kibana alerting key, not a search one.
- **Evidence** (round 16): each `WatchMetricResult` keeps `checkName`, `provider`, `query`, `direction` and the measured windows (`currentFrom|To`, `baselineFrom|To`; `measuredWindows`: log checks end 2 minutes early) via `saveMetricResult` (saves without them while migration `20261209120000_watch_metric_evidence` is missing). The release evidence pack (still `v3`) gains `watchVerification` (`lib/releaseops/watchVerification.ts` pure, `watchVerificationRead.ts` IO): comparisons of the commit's deployments and V19 Hosting canaries (newest 500), `WatchTrigger` actions, timeline entries for the first comparison and each verdict change, gaps for a release whose latest comparison was failing (with what Watch did) or unknown, `summary.metricComparisons`, VERIFY.md "Why it stayed live or was rolled back", `metric-checks.csv`, `watch-actions.csv`. Unreadable is a gap, never "none". Older rows say their windows were not kept.
- **V19 Hosting checks, no setup** (round 17, 2026-12-12): provider `v19_hosting` (`METRIC_CONNECTION` null, no connection) with query `5xx_share` (percent of requests answered 5xx) or `p95_ms`. `readHostingSeries` reads `HostingSlotSample` for every `HostingTarget` of the service's `hostingAppId` in its environment; `hostingMinuteSeries` (pure) adds slots of the same minute together, takes the highest slot p95, and leaves out minutes under `HOSTING_MIN_REQUESTS_PER_MINUTE` (5) or without a p95, so no traffic is unknown, never 0. `HOSTING_CHECK_PRESETS`: Server errors (warn 50, fail 100, `minChange` 1 percentage point) and Slow responses (warn 25, fail 50, `minChange` 100 ms). Cockpit offers "Add V19 Hosting checks" on services linked to an app (`add_hosting_checks` → `addHostingChecks`: only the missing ones, within the 5 limit, audited `watch.metric_check_created` with `oneClick`); saving a `v19_hosting` check, or reading one, needs the link (`hosting_app_not_linked`, unknown when lost). Values read with their unit ("4%, was 1%", "300 ms"). During a canary both versions share the slot, so it judges the whole app, never the canary alone; the canary's own per-version comparison stays. No migration.
- **Honest limits**: a whole-service metric dilutes a small canary unless the query selects the new version; averages hide short spikes; one comparison per 5 minutes; live calls to each provider not yet observed from production (tested with mocked providers). Migration `20261209100000_watch_metric_checks` must be applied to production with the deploy.

## Deeper checks (last phase, 2026-12-12)

Optional rules per HTTP check, stored in `WatchCheckRule` (own table, so checks keep running before the migration; pure rules `lib/watch/watchCheckRules.ts`, IO `watchCheckRulesStore.ts`):

- **Request headers**: up to 5, sealed together with `encryptSecretValue` (context `watch_check_headers:<ws>:<check>`); only names are read back (`headerNames`). Host, Content-Length, Connection, Transfer-Encoding and other connection headers refused; no line breaks. Saving without `headers` keeps them, `[]` removes them. Headers that can't be opened record the run as failed `headers_unreadable` and send nothing.
- **Response-time limit** `maxLatencyMs` (100–10,000, below the timeout) → `too_slow`.
- **Must not contain** → `forbidden_text`; **JSON value** (`jsonPath` dotted, up to 8 parts, array indexes allowed; `jsonExpect` compared as text) → `json_mismatch` (not JSON or path missing also fails). Not on HEAD.
- **Certificate days left** `certMinDays` (1–90) → `certificate_expiring`, read from the TLS connection (`certValidTo`); kept as `certExpiresAt` for the board. Unreadable never fails a run.
- Order: status range and text first, then certificate, forbidden text, JSON, response time. The board shows "Also checks: …" and "certificate expires in N days".
- When the rules of due checks can't be read (anything but a missing table), no check runs that tick rather than run without its rules; Run now says so (`rules_unreadable`). Saving rules that can't be stored refuses `rules_not_saved` and never leaves a half-saved check.
- Migration `20261212110000_v19_watch_check_rules` should be applied to production with the deploy; without it checks run without deeper rules and saving a check with them is refused.

## Outages and alerts (last phase, 2026-12-12)

A check that is down tells people at any time, not only after a release.

- **Outage**: opens when a check fails `afterFailures` runs in a row (1 to 5, default 2), dated from the first failed run of the streak; closes at the first good run (`closedBy` `recovered`). One open outage per check, enforced by a partial unique index, so overlapping runs never open two. A deleted or paused check's open outage is closed by the cron (`check_removed`), without an alert. Pure rules `lib/watch/watchOutages.ts` (`outageStep`, `renderOutage`, `validateAlertSettings`, `uptimePercent`), IO `lib/watch/watchOutageStore.ts` (`trackOutage` after every stored run, from the cron and Run now; never throws).
- **Alerts**: workspace settings `WatchAlertSettings` (cockpit Watch → Alerts and outages): email to verified owners and admins (on by default), a Slack incoming webhook, and a signed webhook (`X-V19-Timestamp`, `X-V19-Signature: sha256=HMAC(secret, timestamp.body)`, User-Agent `V19-Watch-Alerts`; the secret is shown once). Addresses are sealed with V19 Secrets encryption (your own key when set), context `watch_alerts:<workspace>:<setting>`, and only hints are shown. Delivery reuses `deliverAlert` from V19 Hosting alerts. Each outage records who was told when it opened and when it recovered (`delivered`, `resolved:` prefix); email on with nobody verified says so (`email:0`). Send a test. Audit `watch.alerts_updated` (field names only), `watch.alert_test_sent`, `watch.check_down`, `watch.check_recovered`.
- **Webhooks**: `watch.check_down` and `watch.check_recovered` (data: service, environment, check, host only, never the full address, failure, status, failed runs, started/resolved, commit live then, link).
- **Mute** a service for planned work (1 hour, 4 hours, 1 day, or back on; `WatchAlertMute`, audit `watch.alerts_muted`). Outages are still recorded, marked as muted; each end alerts by the mute at that moment.
- **Board**: each check shows "Down for …" while open and "N% of runs passed in 30 days"; an outage timeline (newest first, 30 days) says how long each lasted, why, and who was told. Unreadable outage data says so, never "no outages".
- Migration `20261212100000_v19_watch_outages` must be applied to production with the deploy. Without it checks, verdicts and rollbacks keep working; outages are not recorded and the board says alerts could not be loaded.

## Status page incidents and subscribers (last phase, 2026-12-12)

- **Incidents**: `WatchPageIncident` (pure rules `lib/watch/watchPageIncidents.ts`, IO `watchPageIncidentStore.ts`). Cockpit Watch → Status pages → Post an incident / Add update (`components/cockpit/watch/PageIncidents.tsx`, `POST /api/control/watch` `post_incident|update_incident`, roles that may apply changes). Title, impact minor|major, the page's own services, timeline of updates (investigating, identified, monitoring, resolved; resolved is final; at most 40 updates, 10 open per page; updates guarded on `updatedAt` so two at once never drop one, `changed_meanwhile`). Written by a person only; V19 never posts one from an outage.
- **Public page**: open incidents on top, past ones (14 days) below. An open incident caps the headline (`headlineWithIncidents`): minor → degraded, major → down; never "All systems operational" under an open incident. Unreadable incidents are said, never shown as none. Atom feed `/watch/<slug>/feed.xml`.
- **Subscribers**: `WatchPageSubscriber`, double opt-in (`POST /api/watch/subscription` `{ slug, email }`, same answer whether or not already subscribed, rate limited, one confirm per 10 minutes), signed page-bound tokens (`issuePageToken`/`verifyPageToken`, confirm 7 days), one-click unsubscribe (`List-Unsubscribe` + `List-Unsubscribe-Post`, RFC 8058). Incident emails go to confirmed subscribers of published pages only, through V19 Support's sender, within a 40 s budget, at most 5,000 per page. Removing a page removes its incidents and subscribers.
- Audit `watch.incident_posted|incident_updated|incident_resolved|incident_emailed`.
- Migration `20261212140000_v19_watch_page_incidents` must be applied to production with the deploy. Without it pages show no incidents (missing table reads as none), and posting answers `incidents_not_installed`.

## Heartbeat checks for scheduled jobs (last phase, 2026-12-12)

- `WatchHeartbeat` + `WatchHeartbeatPing` (pure rules `lib/watch/watchHeartbeats.ts`, IO `watchHeartbeatStore.ts`). Up to 10 per service; schedule 1 min–30 days, grace 1–1,440 min. Cockpit Watch → service → Scheduled jobs (`components/cockpit/watch/Heartbeats.tsx`, `POST /api/control/watch` `save_heartbeat|rotate_heartbeat|delete_heartbeat`).
- Jobs call `GET|POST|HEAD /api/watch/heartbeat/<token>` (`?status=ok|fail|start`), no sign-in. Only the token's SHA-256 is stored; the address is shown once (and on New address, which stops the old one). Unknown tokens answer 404 and store nothing; pings within 5 s of the last are answered but not stored.
- States: waiting (no ping yet, still in time), up, late (no good ping within schedule + grace), failed (failure reported after the last good ping). One alert per bad stretch (late → failed is the same stretch) and one on recovery, through the workspace's Watch alert destinations (`deliverWatchMessage`, respects the service mute). The state moves with compare-and-swap so a ping and the sweep never alert twice.
- The Watch cron sweeps every 5 minutes (`sweepHeartbeats`), so a late alert can arrive up to 5 minutes after the deadline. Pings kept 30 days. Unreadable heartbeats are said, never shown as none.
- Audit `watch.heartbeat_created|updated|rotated|deleted|late|failed|recovered`.
- Migration `20261212150000_v19_watch_heartbeats` must be applied to production with the deploy. Without it the board says heartbeats couldn't be loaded, adding one answers `heartbeats_not_installed`, pings answer 503, and everything else in Watch keeps working.

## Manage Watch from code (last phase, 2026-12-12)

- `GET /api/v1/watch` (scope `watch:read`): the same board as cockpit Watch: services with their verdict, checks, history, status pages, page incidents and heartbeats. Never a heartbeat address or an alert destination.
- `POST /api/v1/watch` (scope `watch:manage`) `{ action, ...fields }` as the key's owner, who must still be a member allowed to apply changes (`api_key_owner_not_member`, `forbidden_role`): `save_service`, `delete_service`, `save_check`, `delete_check`, `save_heartbeat`, `rotate_heartbeat`, `delete_heartbeat`, `save_status_page`, `delete_status_page`, `post_incident`, `update_incident`, `mute_service`, `run_check`. Same fields, limits, audit and refusal statuses as the cockpit (`watchApiStatus` in `lib/watch/watchApi.ts`).
- Left in the cockpit on purpose: alert destinations (secret URLs), a rollback by hand, and switching a service to automatic rollback (`rollback_mode_in_cockpit`), because those act as a person with deploy rights.
- SDKs `getWatch` / `manageWatch` (TS), `get_watch` / `manage_watch` (Python), `GetWatch` / `ManageWatch` (Go), `getWatch` / `manageWatch` (Swift). CLI `vxl watch status|run|mute|incident` (`status` exits 1 when a service is failing; `run` exits 1 when the check fails).
- No migration.

## Honest limits

- Checks run from V19's own servers in one US region; a regional network problem can look like an outage.
- No browser checks and no multi-region quorum.
- Uptime is the share of check runs that passed, not a time-weighted measurement.
- **V19 Flags auto-revert**: every 5 minutes `/api/cron/v19-flags` judges each flag change with automatic revert on the Watch
  services in its environment, on data since the flag change's first step (`lib/flags/v19/watchBridge.ts`); a failing
  service turns the flag back off. Deployments that went live after the flag change, and services already failing
  before it, are not blamed on the flag. See `docs/product/v19-flags.md`.

## Later

V19 On-call pages on `deployment.watch_failing`; multi-region
check locations.

See also [Live truth](live-truth.md): a service's version address, read every five minutes, says which commit it really serves next to the commit V19 deployed.
