# V19 Homeport (working name): V19 hosts apps on rented cloud servers

Status: built and proven on Docker, December 3, 2026 (cockpit Hosting pages, build from Dockerfile, previews, live logs, metrics, HTTPS checks); operations layer December 5, 2026 (traffic and uptime, scaling, jobs, Git auto-deploy, deploy hooks, app variables). Owner: Samir. Name is a working name ("Homeport"; "Quayside" is the alternative).

## Goal

V19 gets its own hosting layer. A team registers a rented cloud server (Oracle Always Free first; any
Ubuntu VM later), and V19 deploys their apps to it through the same governed environments they already
use (Dev → Staging → Prod): same approvals, freezes, change tickets, promotion and audit. V19 hosts its
own website first; only after that is stable is it offered to customers.

Never home or physical hardware: rented cloud servers only. $0 to run for V19's own site (Oracle Always
Free, Let's Encrypt, GitHub's free runners). No compliance claims (no "SOC 2").

## How it works

1. **Register a server.** In the cockpit (Hosting), an owner or admin adds a server and
   gets a one-time enrollment token (shown once, valid 1 hour).
2. **Install the agent.** One command on the server starts the Homeport agent (a small Node script in a
   container). It trades the enrollment token for its own server credential. V19 stores only a hash.
3. **The agent pulls; V19 never logs in.** The agent asks V19 every 15 seconds what should run. There is
   no inbound SSH and V19 holds no SSH keys or cloud credentials for the server.
4. **Point an environment at the server.** A hosting target says: in environment *staging*, repository
   *owner/app* runs on server *X*, listening on port *3000*, health path */api/status*, domains
   *staging.example.com*.
5. **Deploy as usual.** Deployments → Deploy runs every existing gate. Instead of starting a GitHub
   workflow, V19 records a rollout of the exact image digest CI built for that commit (build-once digest
   is required: hosted deploys always run pinned bytes).
6. **The agent rolls out.** Pull `image@sha256:...`, start the new container next to the old one, wait for
   the health path, switch the HTTPS proxy (Caddy, automatic Let's Encrypt certificates) to it, stop the
   old one. If health fails, the old container keeps serving and the rollout reports failed.
7. **Report back.** Status, the last log lines (bounded, with secret-looking values removed), health and
   server facts (architecture, Docker version, disk, memory). The deployment record in V19 completes from
   that report, so history, DORA metrics, promotion and webhooks work as for any other deploy.
   If the server goes silent mid-deploy (no check-in for 30 minutes and no change to the rollout for an hour),
   the 15-minute pipeline watchdog closes the rollout as failed so its deployment doesn't stay "in progress"
   for ever; release deploys raise the usual failed-deploy alert. Nothing is re-run; deploy again once the
   server is back. A server that keeps checking in keeps its rollouts, however long a build takes.
8. **Roll back.** The existing Rollback action redeploys the previous successful digest to the same slot.

## Apps (the Vercel/Render-style layer)

An **app** is one repository V19 hosts, with how to build and run it: build from the repository's
Dockerfile on the server, or run the image CI pushed; port; health path; which V19 secrets it gets;
whether pull requests get previews. It is placed into environments (environment → server → domains).

- **Connect a repository and deploy.** Hosting → New app, or the link
  `/control/hosting/new?repo=owner/name&ref=branch` (opens the existing app's deploy dialog when the
  repository is already hosted). "Create and deploy" runs a governed deploy straight away.
- **Build from source.** The agent downloads that exact commit as a tarball through V19 (the GitHub token
  never reaches the server), builds it with Docker and reports the image id. A promotion or redeploy of
  a commit that already ran healthy on that server reuses the image without rebuilding.
- **Previews per pull request.** A signed GitHub `pull_request` webhook deploys `<app>-pr-<n>` on the
  preview server with no secrets; closing the pull request removes it. Fork pull requests never build.
- **Live logs.** Build, rollout and app output stream to the cockpit (1.5-second polling, search,
  filter, download). "Follow live output" asks the agent to stream the running app for 2 minutes.
- **Metrics.** Server CPU, memory and disk plus per-app CPU and memory, kept 48 hours.
- **Domains and HTTPS.** Every slot gets a working `<slot>.<ip-dashed>.sslip.io` address before any DNS
  exists. The agent checks each domain's certificate and reports issuer and expiry.
- **Promotion and rollback.** Each environment card offers "Promote to <next>" with the same commit;
  each earlier successful deployment offers Roll back, which reuses its exact image.

## Operations (December 5)

- **Observability.** Caddy writes a JSON access log per slot (`/data/v19-access/<slot>.log`, rolled at
  10 MiB, 2 kept). Every minute the agent tails it by inode and offset and reports per slot: requests by
  status class, p50/p95/p99, bytes out, the 10 busiest `METHOD path` pairs (query dropped, ids → `:id`)
  and a health-path probe. Stored as `HostingSlotSample` (7 days). The cockpit charts requests, latency,
  uptime and busiest paths for 1h / 24h / 7d and shows a 24-hour strip in the app header.
- **Runtime events.** The agent reads each copy's `RestartCount` and `OOMKilled` and reports `crashed` /
  `out_of_memory`; two failed probes in a row report `down`, the next success `up`; scaling reports
  `scaled` / `limits_applied`. Stored as `HostingEvent`; crash, OOM and down also go to the audit trail.
- **Scaling.** `HostingTarget.instances` (1–10), `cpuLimit`, `memoryLimitMb`. The agent names copies
  `<slot base>-<i>-<hash of limits>`, puts all of them in one `reverse_proxy` with round robin, a 5 s retry
  and 30 s fail duration. Its `reconcile` loop starts missing copies (health-checked first), re-routes, then
  removes extras or copies with old limits. A rollout starts and health-checks every copy before switching.
- **Jobs.** `HostingApp.jobs` (≤10, 5-field cron in UTC) run on the one target with `runJobs`. The agent
  starts `v19-job-<slot>-<name>-<ts>` from the live image with the slot's variables and secrets,
  `sh -c <command>`, 15-minute limit, and reports status, exit code and output tail (`HostingJobRun`).
  Manual runs are `HostingJobRun` rows in status `requested` that the desired state hands the agent.
- **Git auto-deploy.** `HostingTarget.autoDeployBranch` + `autoDeployUserId`. A signed `push` webhook (first
  delivery only, after the answer) runs a governed deploy per matching target as that member, with
  idempotency key `hosting-push:<target>:<sha>`; every gate applies and the outcome is audited.
- **Deploy hooks.** `POST /api/hosting/hooks/v19dh_<43 chars>`; only the SHA-256 is stored
  (`deployHookHash`). Same governed path as the member who created it; one deploy per target per minute.
- **App variables.** `HostingApp.variables` = `{ "*": {...}, "<environmentId>": {...} }`. Order at deploy:
  environment variables, then app `*`, then app per environment. Rollbacks reuse the exact variables of the
  deploy they return to.
- Proven on real Docker (December 5): 1 → 3 copies with 0.5 CPU / 256 MB applied live without downtime,
  a deploy rolled out to all 3 copies, a killed copy restarted by Docker and shown as a crash, traffic and
  latency charts from real requests through Caddy, scheduled and manual jobs with output, and push and
  hook deploys reaching the governed gates (stopped there by the missing local GitHub connection, as
  designed).

## Builds, routing and alerts (December 5, second round)

- **Zero-config builds.** `HostingApp.buildMode = "auto"` (plus `rootDirectory`, `installCommand`,
  `buildCommand`, `startCommand`). Targets and rollouts stay `dockerfile` builds with
  `dockerfilePath = ".v19/Dockerfile"`; `sourceArchiveFor` reads the commit's manifests from the tarball,
  runs `detectBuild` (`lib/hosting/zeroConfig.ts`) and appends `.v19/Dockerfile` (and `.v19/Caddyfile` for
  static sites). A Dockerfile in the root directory wins: the context becomes that folder
  (`subdirectoryOf`). The generated file carries `LABEL v19.detected="…"` so the build log names the stack.
  Unknown repositories get a Dockerfile that exits 1 with a clear message. The agent now reports a failed
  step's last output line instead of Docker's "The command … returned a non-zero code".
- **Routing.** `HostingApp.routing` (`{ redirects, headers, protect }`) and `previewPasswordHash` (bcrypt).
  The desired state sends each slot `routing: { redirects, headers, basicAuth }` (`agentRouting`); the agent
  re-validates every value and writes `basic_auth`, `redir` (path_regexp for `/*` prefixes) and
  `header >Name "value"` into the slot's Caddy site. Applied on the next check-in, no redeploy.
- **Alerts.** `HostingApp.alerts` + `HostingAlert`; see `lib/hosting/hostingAlerts.ts` (pure rules) and
  `hostingAlertsStore.ts` (delivery, lifecycle, audit `hosting.alert_*`).
- Proven on real Docker: a Node server, a plain static site (SPA fallback, caching headers), a Python
  server and a subfolder's own Dockerfile deployed with no hand-written Dockerfile; a missing root
  directory failed clearly while the old version kept serving; password (401 without, 200 with),
  308/301 redirects and headers served by Caddy within a minute of saving.

## GitHub feedback, firewall and log drains (December 5, third round)

- **GitHub feedback.** `lib/hosting/hostingGitHub.ts` (pure) and `hostingGitHubStore.ts`: commit status
  `V19 Hosting / <app> (<env|preview>)` on pending/building/healthy/failed, linking to the live URL when
  healthy; one marked pull request comment per app for previews, edited in place. Uses the tenant's
  installation token; bounded to 8 seconds; needs the app's commit-status and pull-request write permissions
  (best-effort without them). Off with `V19_HOSTING_GITHUB_FEEDBACK=off`.
- **Skip unchanged monorepo apps.** `pushTouchesRoot` reads GitHub's file lists in the push; an auto-deploy
  is skipped (`hosting.auto_deploy_skipped`) only when every file is outside the app's root directory and
  outside the repository's top level, and never when the list may be incomplete.
- **Firewall.** `routing.firewall = { blockIps, allowIps }` (IPv4/IPv6, CIDR, 100 each). The agent writes
  `remote_ip` matchers and wraps all routing in one Caddy `route` so the firewall answers before
  `basic_auth` and redirects. Proven on Docker: blocked and not-allowed clients get 403, also on redirect paths.
- **Log drains.** `HostingApp.logDrain` (URL and secret encrypted). `forwardLogs` posts each check-in's
  lines per app as NDJSON with `X-V19-Signature`, to public addresses only, 4-second timeout, no retry; the
  last outcome is stored only when it changes. Settings → Log drain, with Send test line.

## CLI deploys, databases and web analytics (December 5, fourth round)

- **Folder deploys.** `vxl host deploy [folder] --app` packs a deterministic USTAR gzip (skips VCS, deps,
  caches, `.env*`, keys, `.v19ignore`/`.gitignore`) and posts it to `/api/v1/hosting/apps/{app}/deployments`
  (`deploy:request` scope). `HostingUpload` keeps the bytes until the server built them; the rollout has kind
  `upload`, slot `<app>-u-<7>`, runs on the preview server with dev variables, no secrets, and is protected
  like a preview. Newest 5 per app stay. `checkUpload` validates gzip/ustar/size; the agent's source archive
  for an upload is the uploaded tar itself.
- **Databases.** `HostingDatabase` (password encrypted). The agent (0.4.0) runs `v19-db-<slug>` from a pinned
  `postgres:17-alpine` or `redis:7-alpine`, volumes for data and backups, private network only. Backups via
  `pg_dump -Fc` or `BGSAVE` copy, tokens `m<ms>`/`d<YYYYMMDD>` remembered on the server so each runs once,
  pruned to `backupKeep`. Restore via `pg_restore --clean` or replacing `dump.rdb` and restarting. Linked
  release rollouts (`databaseServes`) get the connection URL as an extra secret.
- **Web analytics.** The agent adds per-slot page views/visitors/top pages/referrers/devices/browsers/OS to its
  per-minute traffic read (HTML GETs, 2xx/304, no bots); visitors are a daily-salted hash kept in memory.
  `HostingAnalyticsSample` rows (30 days); `appAnalytics` summarizes 24h/7d/30d against the period before.

## Gradual rollouts (December 5, fifth round)

- **Setting.** Per `HostingTarget`: `canarySteps` (up to 4 rising shares, 1–99; `[]` = all at once),
  `canaryStepMinutes` (1–1440, or null = moved on by hand) and `canaryAutoRollback`. `startHostedRollout` copies
  them onto a release rollout when the slot already has a healthy release and it isn't a rollback; the rollout
  then has `canaryState` running/promoted/rolled_back, `canaryStep`, `canaryStepAt` and `canaryStats` (per-minute
  requests/errors/p95/probe per version, 12 hours).
- **Kernel.** `desiredState` returns `canary` beside `current`; a newer deploy retires it (`retiredCanaries`),
  and a canary with no live version beside it is promoted (`orphanCanary`). `hostingCanary.ts` holds the
  decisions: roll back on 2 failed probes in a row, or with 30+ requests when errors are 5+ and above
  max(2× live, live + 1 point), or p95 1.5× and 100 ms over live; otherwise advance/promote when a step's time
  is up. `tendCanaries` runs them each time the agent asks what to run, with a conditional update so a member's
  action and the timer can't both move a step.
- **Agent 0.5.0.** Starts the canary's copies beside the live ones (same count and limits) and sets Caddy's
  `lb_policy weighted_round_robin` from `canaryWeights`; logs `upstream` so each minute's traffic is split per
  version (`versions` in the report), plus a health probe of the canary. Promote moves all traffic and stops
  the old copies after draining; rollback does the reverse. After a restart it re-adopts a running canary.
- **Actions.** Cockpit `POST /api/control/hosting/apps/<id>/canary` (members who may deploy) and
  `GET/POST /api/v1/hosting/apps/{app}/canary` (`deploy:request`; `vxl host canary [advance|promote|rollback]`).
  Audit kinds `hosting.gradual_rollout_on/off` and `hosting.canary_started/advanced/promoted/rolled_back/replaced`;
  an automatic rollback also sends a `canary_rolled_back` alert (the "deploy fails" rule).
- **Proven on Docker:** a 20% split landed 39 of 200 requests on the new version; a release returning 500s on
  19% of requests (live 0.9%) was rolled back in about a minute; timed 20% → 60% → promoted; manual Next step and
  CLI promote; an agent restart mid-rollout picked it back up at 60%.

## Needs you and live freshness (December 7, upgrade round D)

- **Needs you.** Under the Hosting headline, the few things to act on, most urgent first, each with its one next
  action beside it (pure kernel `lib/hosting/hostingAttention.ts`, UI `components/cockpit/hosting/AttentionStrip.tsx`).
  *Now*: an alert still firing (down, server errors, slow), a server with apps on it that stopped checking in, a
  failed production deploy, a disk 97%+ full. *Waiting on you*: a gradual rollout moved by hand (its next step or
  "Send all traffic" runs right there, with "Moving to 60%…" then "Done" feedback), a server whose install command
  hasn't been run. *Worth a look*: a failed deploy outside production, a 90%+ disk, 5%+ server errors over 24 hours
  (50+ requests) with no error alert already firing. Production before other tiers, oldest first; four shown, the
  rest behind "Show N more". Timed rollouts are not listed: they move and roll back on their own. Links open the
  exact deployment (`?tab=deployments&rollout=`), the Observability tab or the server card (outlined on arrival).
  The headline counts them ("1 thing needs you now, 1 waiting on you").
- **Nothing stale.** Hosting and each app page show "Live · updated 4s ago", turn grey after 45 seconds without
  fresh data and say "Couldn't refresh · showing what V19 saw 2 min ago" with Refresh now when a refresh fails.
  Polling pauses while the tab is hidden and refreshes the moment it is shown (`LiveStatus.tsx`).
- The overview API now carries each app's firing alerts and, per environment, the last rollout id and the gradual
  rollout's steps and whether it is moved by hand.

## Needs you on each app and the release track (December 7, upgrade round E)

- **Needs you on the app page.** The same list as the Hosting overview, for this app only, replaces the red alert
  bar under the traffic strip: firing alerts, the server it runs on stopping, failed deploys, a gradual rollout
  waiting for a person (its next step or "Send all traffic" runs in place) and a high error rate. Its links switch
  this page's own tab instead of reloading (See why opens the exact deployment, See the server opens the Server
  tab). A hand-moved step on an offline server says it takes effect when the server checks in again.
- **Release track.** At the top of Deployments, each environment's last 16 releases sit on one line from the
  oldest shown to now: the live one ringed green, earlier ones as small grey dots, failures as red squares,
  rollbacks struck through, a gradual rollout half filled and a deploy in progress blue. Each mark is a button named
  with its commit, branch, outcome and age (shown on hover and focus), so nothing depends on colour alone; pressing
  it opens that deployment's output below, the same as the list. Pure layout `releaseTrack` in
  `lib/hosting/hostingDisplay.ts`, UI `components/cockpit/hosting/ReleaseTrack.tsx`.

## Instant rollback, in place (December 7, upgrade round F)

- **Back to the last good release.** Each environment card offers "↶ Back to <commit>" whenever an earlier release
  of that environment can run again: the newest one whose run finished successfully, that served (healthy or later
  replaced), that a gradual rollout didn't take back, and that is a different commit from what serves now
  (`previousGoodRelease` and `canRollBackTo` in `lib/hosting/hostingDisplay.ts`; the Deployments list uses the same
  rule for "Roll back to this"). It isn't offered while a deploy or a gradual rollout is under way.
- **Confirmed where you pressed.** No browser pop-up: the card (or the list row) opens a short confirmation showing
  what serves now → what will run, with each one's branch and age, and says the exact image runs again with nothing
  rebuilt, the current version keeps serving until the old one passes the health check, and the environment's
  approval and change-ticket rules still apply. "Keep <commit>" closes it.
- **Plain words when refused,** inside that confirmation: no pinned image, already serving, GitHub unreachable,
  blocked release and the other refusals of `lib/releaseops/governedRollback.ts` each have their own sentence.
- While it runs, the card says "Going back to <commit>; <current> serves until it passes the health check."

## Every release on its own address (December 7, upgrade round G)

- **One address per release, forever.** Selecting a deployment that went live shows a strip above its output:
  "Open <commit> on its own address". V19 runs a copy of exactly that release on the app's preview server at
  `<app>-r-<7 characters of the release id>.<server IP>.sslip.io`. The address is derived from the release, so a
  link shared today opens the same release next week (`releaseAddressSlot` in `lib/hosting/hostingReleaseAddress.ts`).
- **The same bytes when possible.** The copy reuses the image the preview server already built, else the release's
  digest-pinned registry image, else a build of the same commit with the same Dockerfile (apps V19 builds on its
  servers). A tag that isn't pinned, or a release that never went live, is refused in plain words
  (`releaseAddressPlan`).
- **Like a preview, never like production.** The copy runs with the first environment's plain variables plus
  `V19_PREVIEW=1` and `V19_RELEASE_COPY_OF=<environment>`, never secrets and never the app's databases; it sits behind
  the preview password when one is set, and it never reports to GitHub.
- **Live and short-lived.** The strip shows Starting (pulsing), the address as a link with Copy address and
  "Stops in 23 h", why it failed with Try again, or Stopped with Open it again (same address). A copy runs for 24
  hours; the newest three per app keep running and opening a fourth stops the oldest. Expiry is applied each time
  the preview server checks in. A live copy shows "own address" on its row in the list.
- Who: members who may deploy (`open_release` on `POST /api/control/hosting/apps/<app>/ops`). Audit
  `hosting.release_opened` names the commit, the environment it was released to and whether the same image ran.
- Kind `snapshot` in `HostingRollout`, served by `readDesiredState` beside previews and folder deploys; no agent change.

## Build cache: faster deploys (December 7, upgrade round H)

- **Unchanged steps are reused.** Builds on a server reuse the Docker layers of earlier builds wherever the inputs
  did not change. Zero-config Node, Next.js and static-site builds copy `package.json` and the lockfile before the
  rest of the source and install dependencies from those alone, so a code-only change never reinstalls them
  (`installFirst` in `lib/hosting/zeroConfig.ts`; monorepo workspaces still install after copying everything).
- **Next.js starts from its own cache.** A zero-config Next.js build starts from the previous build of the same
  environment's `.next/cache`. The server tags each such build `v19-cache/<slot>:latest` (images labelled
  `v19.build-cache`) and passes it to the next build of that slot as the `V19_BUILD_CACHE` build argument; a first
  build starts from the base image with an empty cache. Never another environment's cache, never a pull request's.
- **What each build took, on the deployment.** Above a deployment's output a strip says "Built in 38 s", how many
  steps were reused, whether the Next.js cache was reused or saved, and how it compares with the environment's
  build before ("1 min 12 s faster"), with a bar of the reused share and small bars of that environment's recent
  builds (this one marked, the reused share in green). Wording in `lib/hosting/hostingBuildCache.ts`
  (`buildSummary`, `previousBuild`, `buildHistory`).
- **Clear build cache.** Settings → Build cache (owners and admins, confirmed in place) bumps
  `HostingApp.buildCacheGeneration`; each server's next build of each environment then runs every step (`nocache`)
  and drops that environment's cache image, and the strip says "Clean build". Nothing running changes. Audit
  `hosting.build_cache_cleared`; action `clear_build_cache` on `POST /api/control/hosting/apps/<app>/ops`.
- Agent 0.8.0 reports `buildStats` (`seconds`, `steps`, `cachedSteps`, `frameworkCache`, `fresh`) with the built
  image; V19 checks and stores it on `HostingRollout.buildStats`. Builds from older agents show no strip.
- Migration `20261207220000_hosting_build_cache` must be applied to production with the deploy (without it rollout
  reads fail).

## Why a deploy failed, in plain words (December 7, upgrade round I)

- **The cause, not the exit code.** A failed deployment opens with a card above its output: where it failed
  (building, downloading the image, starting, health check), the cause in one sentence ("package.json has no "build"
  script", "The app listens on port 3000, but V19 sends traffic to 8080", "The app needs DATABASE_URL, which this
  environment doesn't set"), what to do about it, and the one output line that shows it. It also says which version
  kept serving.
- **One next step, one press.** When the cause has a fix in V19 the card has a button for it: the setting opens with
  that field in view and focused (build command, Dockerfile path, root directory, image, port, health check path),
  Environment for a missing variable, Scaling for memory, or the deploy dialog for another try when a registry didn't
  answer or the server ran out of memory while building. Settings, variables and Scaling are offered to owners and
  admins only. Code problems (a type error, an import that isn't installed, a lockfile out of sync) say what to change
  and offer no button.
- **Everywhere the failure shows.** The same sentence replaces the raw reason in the deployment list, sits on the
  environment's card (press it to open that deployment) and leads the "Needs you" item for the failed deploy.
- **Honest by design.** It names a cause only when a line of output says so; otherwise it says what is known ("The
  build command failed (exit code 2)") and quotes the build's last error line. It never guesses at a fix it can't
  point to. Rules in `lib/hosting/hostingFailure.ts` (`explainFailure`, `announcedPort`), read from the server's
  reason, the app's last output and the newest 200 build and app log lines of the 8 newest failed deploys. No
  migration and no agent change.

## Custom domains set up like Vercel (December 7, upgrade round J)

- **The exact record, not a hint.** Each custom domain on the Domains tab says where it stands in one line ("Needs a
  DNS record", "Points elsewhere", "Stray IPv6 record", "Issuing HTTPS", "Ready") and, while it needs a change, shows
  the record as a table: what to do (add, change to, remove), type, the name to type ("@" for the bare domain, "app"
  for app.example.com), the value, and what the domain answers today. Name and value have copy buttons. The zone is
  named, so people know which DNS settings to open.
- **The mistakes that block HTTPS, named.** A domain that points at another address (often a previous host or a
  proxy such as Cloudflare left on), one that points at this server and another address at once (visitors land on
  either), and an IPv6 (AAAA) record left behind (browsers and the certificate check may use it and never reach the
  server) each get their own sentence. Once DNS is right it moves to HTTPS: issuing, the server's own error if the
  certificate failed, or ready with the certificate's end date.
- **Never a guess.** When the DNS lookup doesn't answer in time it says so ("Couldn't look this domain up just now")
  instead of saying no record exists. "Check again" looks every domain up at once and the tab says when it last did.
- **The right address.** An environment's "Visit" link uses a custom domain only once it is ready over HTTPS;
  until then it uses the default address, so the link always reaches the app.
- **The partner domain.** A bare domain offers "Add www.example.com too", and www.example.com offers the bare domain,
  when the environment doesn't have it yet (owners and admins, up to 5 domains per environment).
- **Needs you.** A domain that needs a DNS change shows on the app page's "Needs you" with a link to its records.
  The Hosting overview doesn't look DNS up, so it isn't listed there. Rules in `lib/hosting/hostingDomainSetup.ts`
  (`domainSetup`, `recordName`, `domainNeedsYou`); A and AAAA are looked up on each read of the app page. No migration
  and no agent change.

## What each environment gets, like Vercel's variables view (December 8, upgrade round K)

- **One table instead of one list per environment.** The Environment tab opens with "What each environment gets":
  one row per variable and one column per environment, holding exactly what a deploy hands the app, in deploy order:
  the environment's variables, then app variables for all environments, then app variables for that environment, then
  V19 secrets. Each cell names where its value comes from and, when it replaces a lower layer, which one it wins over.
  Secrets show "Secret · value hidden"; their values never leave the server side.
- **Gaps first.** A variable set in some environments but not others is a gap. Production gaps come first, then other
  environments, each with a sentence ("Production doesn't have STRIPE_KEY, which Staging has."). A secret only counts
  where it has a value for that environment (or for all).
- **What the next deploy changes.** Each rollout keeps the plain variables it ran with, so the table marks what the
  next deploy adds, changes or removes compared with the version running now, and says how many. Secrets are never
  marked changed (their running values aren't kept), and nothing is marked when nothing runs or the running version
  predates recording them ("Running version unknown"). PORT and V19_* are set by V19 and left out.
- **From a failed deploy to the row.** "Add DATABASE_URL" on a failed deploy's explanation opens this tab with that
  row highlighted, or says it isn't set in any environment yet. Saving app variables refreshes the table at once.
  Rule in `lib/hosting/hostingVariableMatrix.ts` (`variableMatrix`), returned as `variableMatrix` with the app. No
  migration and no agent change.

## Close a gap or apply changes in one press (December 8, upgrade round L)

- **Use the nearest environment's value.** A cell that is "Not set" while another environment has a plain value offers
  "Use Staging's value" (the button names the environment it copies from, and its tooltip shows the value). It saves an
  app variable for that environment only; the table refreshes at once. It copies from the nearest environment by tier
  (a gap in Development takes Staging's value before Production's) and never copies a secret. Owners and admins only.
- **Deploy to apply.** Each sentence saying "The next deploy to Staging changes 2 variables" carries a "Deploy to apply"
  button that opens the deploy dialog for that environment with the branch it runs now; the deploy itself goes through
  the usual checks and approvals. `copySource`, `gapNotes` and `pendingNotes` in `lib/hosting/hostingVariableMatrix.ts`.
  No migration and no agent change.

## Settings and secrets

- Plain configuration variables of the environment are sent with the rollout (as today for workflows).
- Secrets: the app lists which V19 secrets (Services → Secrets) it receives. They are decrypted only for
  the agent of the server running that environment and become environment variables
  (`db-password` → `DB_PASSWORD`). Previews get none. A file on the server
  (`/opt/v19-hosting/env/<slot>.env`) still works for values kept outside V19.

## Domains and TLS

The cockpit shows the DNS record to create (A record to the server's public IP) and checks whether the
domain already points there. Caddy obtains and renews certificates automatically.

## V19 on V19 (dogfooding) and the Vercel move

The "Move off Vercel gradually" thread owns the Oracle server and today deploys over SSH
(`v19-server-release.yml`, `deploy/server`). Homeport does not change that path. Once Homeport passes its
own tests on the server, V19's staging slot moves to a Homeport target, then the hidden production copy.
Production DNS still changes only with Samir's explicit yes.

## Steps

1. Done (PR 668): this plan; data model, agent API and governed-deploy integration; agent script;
   cockpit page; docs; demo scenario.
1b. Done (December 3): apps, build from Dockerfile, previews per pull request, live logs, metrics,
   HTTPS checks, encrypted secret delivery, cockpit app pages and new-app wizard. Proven end to end on
   real Docker with Caddy (local TLS): build and serve, promote without rebuild, preview open/close,
   failed health check keeps the old version, rollback in about 2 seconds, agent restart adopts
   running containers.
2. Desktop: Settings → Environments shows each environment's hosted apps (server, online state,
   domains, last rollout) read-only, with a link to the cockpit. Deploy and Rollback already work from
   Deployments. Adding servers stays in the cockpit because the install token is shown once.
3. Run the agent on the Oracle server next to the current setup; move V19 staging to it.
4. Custom build commands without a Dockerfile (buildpacks); autoscaling across servers; alerts by email or
   Slack on crash or downtime.
5. Offer to customers (only after V19's own site has run on it stably).

## Paste a .env file (December 8, upgrade round M)

- **Paste .env** in App variables (Environment tab) takes the lines of a `.env` file and a target (all environments or
  one). Nothing is saved until the person presses Save; before that V19 shows one sentence on what saving does ("Saving
  adds 3 variables and changes 1 for Staging") and marks each line New, Changes (with the old value) or Already set.
- It reads blank lines and `#` comments, `export NAME=value`, `"double quotes"` with `\n`, `\t`, `\"` and `\\`,
  `'single quotes'` as written, and an unquoted value up to ` #`. When a name appears twice, the last line wins and V19
  says so. At most 500 lines are read.
- Lines it can't use are listed by line number and skipped: no `NAME=value`, an invalid name, `PORT` or `V19_*` (V19
  sets those), a value over 4,096 characters, or a quote that is never closed.
- A line that looks like a credential, by its name (password, secret, token, private, API key, `*_KEY`,
  `DATABASE_URL`, `*_DSN`) or its value (known key shapes, a URL with a password), is held back with its value hidden,
  because app variables are stored and shown as plain text. The person adds it as a V19 secret under Variables &
  secrets, or ticks "Save as plain text anyway" on purpose.
- Saving can't push one target past 100 variables; V19 says so instead of saving. The save goes through the same
  variables save as editing by hand (owners and admins), and the "What each environment gets" table shows the change
  on the next deploy. Kernel `lib/hosting/hostingEnvPaste.ts`. No migration.

## Find any deployment fast (December 8, upgrade round N)

- The Deployments tab has a finder above the list: a search box (press `/` to jump to it, Escape clears it), outcome
  chips (All, Live, In progress, Failed, Replaced) and, when there is more than one, an environment and a branch menu.
- Search matches the start of a commit, the branch, who started the deploy, the environment name and the failure
  reason (for example "memory"). Every word must match, and case does not matter.
- The outcome is what a deployment is now: Live includes a version rolling out gradually; Failed includes a gradual
  rollout that was rolled back; Replaced is a deploy that ran and was replaced by a newer one.
- Each chip and menu entry shows how many deployments it holds under the other filters, and chips with none are dimmed,
  so no choice leads to an empty list by surprise. One sentence says what is shown ("Showing 2 of 37: failed
  deployments in Production"), with Clear filters. The newest match opens on the right.
- Filters are part of the address (`env`, `outcome`, `branch`, `find`), so a filtered list can be shared. The finder
  covers the app's newest 150 deployments, the same ones the list shows. Kernel `lib/hosting/hostingDeployFinder.ts`.
  No migration.

## Commit titles on deployments (December 8, upgrade round O)

- Each deployment in the list and the running commit on each environment card show the commit's title (the first
  line of its message, cut at 100 characters, full title on hover), read from GitHub with the workspace's GitHub App.
  The finder also matches words in the title and the commit's author.
- Read-only and best-effort: V19 lists up to 3 branches (100 commits each) and then asks for up to 8 single commits
  per page load, and the page never waits more than 2.5 seconds for them. Titles are kept in server memory (a commit's
  message never changes); a commit GitHub couldn't answer for is asked again after 10 minutes. The message body is never
  stored. When GitHub can't be asked, deployments show without titles; nothing is guessed.
- Switch off with `V19_HOSTING_COMMIT_INFO=off`. Kernel `lib/hosting/hostingCommitInfo.ts`, reader
  `lib/hosting/hostingCommitInfoStore.ts`. No migration.

## Speed Insights (December 8, upgrade round P)

- The app page has a Speed tab: Core Web Vitals measured in real visitors' browsers. LCP, INP, CLS, FCP and TTFB are
  each shown as the 75th percentile (the value 3 in 4 visits beat), rated with Google's thresholds (LCP good ≤ 2.5 s,
  poor > 4 s; INP ≤ 200 ms / > 500 ms; CLS ≤ 0.1 / > 0.25; FCP ≤ 1.8 s / > 3 s; TTFB ≤ 0.8 s / > 1.8 s). One sentence
  names the metric that most needs work, or says all is well. Pages are listed slowest first (top 10), with desktop
  beside mobile. Ranges 24 hours, 7 days and 30 days; one environment at a time (the most production-like first) or all.
- A number needs at least 5 measurements; fewer says "not enough visits yet", never a number.
- The person adds one line to the app's pages (shown with Copy on the tab):
  `<script defer src="https://<V19 address>/v19/speed.js" data-app="<app id>"></script>`. The script sends one small
  beacon when the page is hidden. Nothing about the visitor is kept: no IP, cookie, user agent or id, only the path,
  device class (desktop or mobile) and the numbers. Paths keep no query or fragment, and segments that look like ids
  (numbers, UUIDs, long hex or tokens) become `:id`.
- A measurement counts only when the page's own address (Origin, else Referer) is one of the app's environment
  addresses: its custom domains or its default address. Anything else is dropped. Each app takes at most 1,200
  measurements a minute per V19 instance; measurements are kept 30 days.
- Intake `POST /api/hosting/vitals` (public, always 204), reader `/api/control/hosting/apps/<id>/speed` (workspace
  members). Kernel `lib/hosting/hostingVitals.ts`, store `lib/hosting/hostingVitalsStore.ts`, script `public/v19/speed.js`.
  Switch the intake off with `V19_HOSTING_SPEED=off`.
- Migration `20261208050000_hosting_speed_insights` (table `HostingVitalSample`) must be applied to production with the
  deploy. Without it the intake drops measurements and the Speed tab cannot load.

## Wait for checks before Git auto-deploy (December 8, upgrade round Q)

- Each environment with Git auto-deploy has a "Wait for checks to pass" switch on the app's Settings → Git and deploy
  hooks card (owners and admins; off by default). With it on, a push is not deployed at once: its commit waits until
  every GitHub check run and commit status on it has passed, then deploys through every rule of the environment, as
  the member who turned auto-deploy on, exactly like an ordinary auto-deploy.
- A failed check (failure, cancelled, timed out, error) means the commit is not deployed; the card and the audit trail
  name the check ("Not deployed: Tests failed on abc1234"). Neutral and skipped count as passed. V19's own statuses
  (`v19/*` and `V19 Hosting / …`) never count, so V19 never waits on itself.
- A newer push replaces a waiting commit. When the checks pass V19 reads the branch again; if it moved on, the newer
  commit waits for its own checks instead of the older one being deployed.
- A commit with no checks at all deploys after 3 minutes and says so ("GitHub reported no checks"), never "passed".
  Checks still running after 2 hours, or 2 hours of GitHub not answering, give up without deploying.
- The card shows one line for the newest push: waiting with a count ("Waiting for checks on abc1234: 3 of 5 done"),
  deploy started, not deployed and why, or refused by the environment's rules.
- GitHub's check suite, check run and status webhooks trigger the look at once; `/api/cron/hosting-checks` runs every
  5 minutes as a fallback. A commit is claimed before it is deployed and the deploy is keyed by commit, so a webhook
  and the sweep together deploy it once. Turning the switch off drops a waiting commit (push again or deploy by hand).
- Audit `hosting.auto_deploy_waiting`, `hosting.auto_deploy_held`, `hosting.auto_deploy_wait_checks_on|off`, plus the
  existing `hosting.auto_deploy_started|refused`. Kernel `lib/hosting/hostingCheckGate.ts`, store
  `lib/hosting/hostingCheckGateStore.ts`. Switch off with `V19_HOSTING_WAIT_CHECKS=off`.
- Migration `20261208060000_hosting_wait_for_checks` (new `HostingTarget` columns) must be applied to production with
  the deploy. Without it hosting environment reads fail.

## Usage (December 8, upgrade round R)

- Each app has a Usage tab, like Vercel's Usage page, over 7, 30 or 90 days by UTC day: one sentence (requests and
  data sent, the change on the period before when that period was fully counted, the busiest day), tiles for
  requests, data sent, the server error rate (5xx share, 4xx shown beside it), deploys (failed ones counted) and build
  time on your servers (Dockerfile builds only, from each build's own timing), a bar per day with server errors in
  red, and a table by environment (most production-like first) with every preview, folder upload and release address
  together as "Previews".
- Days still inside the 7 days of per-minute traffic samples are summed from those samples, so they are exact and
  cover days before daily totals were kept. Older days come from `HostingUsageDay`: every minute's traffic report adds
  to its slot's UTC day total (kept 400 days, pruned daily). Each day is read from exactly one source, never both.
- Honest gaps: a day with nothing recorded counts as zero only after counting began; before that the tab says "Counted
  from <date>" instead of showing zeros as if measured. No price is ever shown: V19 runs on the workspace's own
  servers and does not bill for traffic or build time.
- Kernel `lib/hosting/hostingUsage.ts`, store `lib/hosting/hostingUsageStore.ts`, route
  `GET /api/control/hosting/apps/<id>/usage?range=7d|30d|90d` (workspace members; refreshes every minute).
- Migration `20261208080000_hosting_usage_days` (new `HostingUsageDay` table) must be applied to production with the
  deploy. Without it the daily totals are not kept (traffic samples still are) and the Usage tab fails to load.

## Activity (December 8, upgrade round S)

- Each app has an Activity tab, like a Vercel project's Activity feed: every release and folder upload of the app and
  every audited change to it (settings, build cache, redirects and access, environments and servers, variables,
  copies and limits, gradual rollouts and their steps, scheduled jobs, Git auto-deploy and wait-for-checks, deploy
  hooks, alerts and log drains, crashes and outages, previews), newest first and grouped by the reader's day.
- Each line has a plain title, who did it ("V19" when it acted on its own, "A former member" when the person has
  left), the audit summary or the failure reason, the time, and an Open button that goes to the tab the line is about;
  a deploy opens its own logs.
- Chips per kind (Deploys, Settings, Variables, Scaling and jobs, Git, Health and alerts, Previews) show counts of
  what is loaded ("100+" while older activity exists); the search box matches every word typed against title, detail
  and person. Back-to-back identical changes by the same person on one day fold into one line with "N times".
- The newest page refreshes every 30 seconds (paused in a hidden tab); "Show older activity" loads 100 more at a time.
  Only entries about this app or its environments are read, and variable values are never part of a summary.
- Kernel `lib/hosting/hostingActivity.ts`, store `lib/hosting/hostingActivityStore.ts`, route
  `GET /api/control/hosting/apps/<id>/activity?before=<time>` (workspace members), UI
  `components/cockpit/hosting/ActivityTab.tsx`. No migration.

## Request logs (December 8, upgrade round T)

- Logs now opens on **Requests**, like Vercel's request logs: each line has the time, environment, method and path,
  status, duration and size, newest first. "Build and app output" (the earlier live logs) is the other segment.
- Agent 0.9.0 reads each minute of the proxy's access log and sends, per environment, every server error (up to 30 a
  minute), client errors (up to 10), slow requests of 1 second or more (up to 10) and a fair random sample of 10 of the
  rest, marked "sampled". The line above the table says what is held against the requests served ("Holds all 12
  server errors, ... plus a sample of 40 other requests out of 9,000 served"), and says when only some were kept.
- Filters: environment, All / Server errors / Client errors / Slow, 1 hour / 24 hours / 3 days, and a search box that
  understands a status (502), a status class (5xx), a method (POST) and a path. Pressing a path searches for it. The
  newest page refreshes every 15 seconds (paused in a hidden tab); "Show older requests" loads 200 more at a time.
- Privacy: paths have ids replaced and no query string; no visitor address, header, cookie or body is sent or stored.
  Lines are kept 3 days (`HostingRequestSample`, pruned by `storeTraffic`), and are removed with the workspace.
- Kernel `lib/hosting/hostingRequestLog.ts`, store `lib/hosting/hostingRequestLogStore.ts`, route
  `GET /api/control/hosting/apps/<id>/requests?range=&status=&environment=&find=&before=` (workspace members), UI
  `components/cockpit/hosting/RequestLogView.tsx`. Servers must update to agent 0.9.0 to send request lines; older
  agents keep working and the tab says no lines were logged. Migration `20261208093000_hosting_request_logs` must be
  applied to production with the deploy.

## Runtime logs (December 8, upgrade round U)

- Logs has a **Runtime** segment, like Vercel's runtime logs: what each live app printed, always on (no "watch"
  needed), newest first. Each line shows the time, level (Error, Warning, Info), the text, the environment, the
  release commit that printed it and, with more than one copy running, which copy.
- Agent 0.10.0 reads each running container's output every minute (Docker log timestamps, stdout and stderr) and
  sends up to 60 lines per environment, errors first. The level comes from the text (error, exception, fatal, JSON
  logger levels 50/60 are errors; warn/40 are warnings; stderr lines like "timeout" or "refused" are warnings). The
  app's own secret values are masked on the server before sending, and V19 masks anything that still looks like a
  password, token, bearer header or connection-string password before storing. When a minute had more, one "left
  out" line says how many, and it stays visible under every filter.
- Filters: environment, All / Errors / Warnings and errors, 1 hour / 24 hours / 3 days, and a search that needs every
  word (case-insensitive). The sentence above says how much is held and how much was left out. The newest page
  refreshes every 15 seconds (paused in a hidden tab); "Show older lines" loads 200 more at a time.
- **App output** on any request in Requests opens the lines that environment printed within 30 seconds of that
  request, oldest first, with the line closest in time marked.
- Lines are kept 3 days (`HostingRuntimeLog`, pruned by `storeTraffic`) and removed with the workspace. Kernel
  `lib/hosting/hostingRuntimeLog.ts`, store `lib/hosting/hostingRuntimeLogStore.ts`, route
  `GET /api/control/hosting/apps/<id>/runtime-logs?range=&level=&environment=&find=&before=&around=&slot=`
  (workspace members), UI `components/cockpit/hosting/RuntimeLogView.tsx`. Servers must update to agent 0.10.0;
  older agents keep working and the view says nothing was printed. Migration `20261208100000_hosting_runtime_logs`
  must be applied to production with the deploy.

## Errors grouped into issues (December 8, upgrade round V)

- Logs has an **Errors** segment, like Vercel's and Sentry's issue lists: every error line an app printed is
  grouped with the others that differ only in ids, numbers, times, quoted values, emails or addresses (so
  `order 18233 failed for user 3f2a…` and `order 9 failed for user 7d2a…` are one issue). JSON logs are grouped by
  their message and error name. Stack-frame lines (`at foo (file.js:1:2)`, `File "…"`, `Traceback`) never start an
  issue of their own.
- Each issue shows its first line, the environment, how many times (all time and the last 24 hours), when it was
  first and last seen and in which release, and a **New** (first seen in the last 24 hours) or **Came back** pill.
  Filters: Open / Resolved / Ignored / All with counts, environment, a search that needs every word, and sort by
  last seen, most often or newest. It refreshes every 30 seconds (paused in a hidden tab).
- **Show lines** opens Runtime filtered to that issue in its environment over the 3 days kept, with "left out"
  lines still shown. **Resolve** marks it fixed: if the app prints it again it reopens as "Came back" and alerts.
  **Ignore** keeps counting it but never alerts. **Reopen** undoes either. Owners, admins, operators and security
  reviewers can triage; every change is in the Activity tab (`hosting.issue_status`).
- **Alerts:** a new alert rule, "A new kind of error appears" (on by default, also for settings saved earlier),
  tells email, Slack and the signed webhook (`kind: "new_error"`) when an environment prints an error it never
  printed before or a resolved one comes back, naming the release. At most one such alert per environment every 10
  minutes; the message says how many more appeared that minute. Previews never alert. The first minute after this
  release, environments that were already printing errors have them recorded quietly instead of alerting.
- Counts are honest floors: issues come from the runtime log (at most 60 lines a minute per environment, errors
  first), and the sentence says so. Issues nobody has seen for 30 days are forgotten; lines go after 3 days.
- Kernel `lib/hosting/hostingErrorGroups.ts` (fingerprint, title, grouping, sentences), store
  `lib/hosting/hostingErrorGroupStore.ts` (called from `storeTraffic` on each agent report), routes
  `GET|POST /api/control/hosting/apps/<id>/issues`, runtime filter `&issue=<fingerprint>`, UI
  `components/cockpit/hosting/ErrorIssuesView.tsx`. No agent update needed (works with agent 0.10.0). Migration
  `20261208110000_hosting_error_groups` (new `HostingErrorGroup` table, `fingerprint` column on
  `HostingRuntimeLog`) must be applied to production with the deploy.

## Release health on Deployments (December 8, upgrade round W)

Like Vercel's and Sentry's release comparison, each release now says whether it made things worse, without opening
Logs.

- **In the list:** a release that served an environment on its own gets a short flag when kinds of error first
  appeared in it ("2 new errors") or when its error lines or 5xx share are clearly up against the release before
  ("errors up 18×", "5xx up 6×"). Clearly means at least twice as many and a real margin (6 more error lines an
  hour, or half a percentage point more 5xx), so noise stays quiet.
- **In the detail:** the Release health card gives error lines an hour and the share of requests answered 5xx for
  this release and the one before (press its commit to select it), a sentence saying worse, better or about the
  same, and up to five errors first seen in it with **Show lines** (Logs → Runtime with only that error's lines)
  and **Open Errors**.
- A release is compared over the time it served alone: from going live (or from the end of its gradual rollout)
  until the next release took over. Failed releases, ones replaced before they started and rolled-back gradual
  rollouts get no numbers. Under 15 minutes live it says it's too new; once the logs (3 days) or traffic (7 days)
  are gone it says not known, never zero. Error lines are at least this many (60 a minute are kept per
  environment, errors first); 5xx counts are the environment's while the release served it.
- Kernel `lib/hosting/hostingReleaseHealth.ts`, store `lib/hosting/hostingReleaseHealthStore.ts` (newest 12
  releases per app), route `GET /api/control/hosting/apps/<id>/release-health` (read once when releases change and
  every minute while the tab is visible), UI `components/cockpit/hosting/ReleaseHealth.tsx`. No migration, no agent
  update.

## A worse release tells you, and goes back from its card (December 8, upgrade round X)

- **Alert:** half an hour after a release takes over an environment (30 to 60 minutes, checked every 5 minutes
  from agent reports), V19 compares it with the release before it using the Release health numbers. If its error
  lines or 5xx share are clearly up, it sends one notice (`kind: "release_worse"`, "release looks worse than the one
  before") by email, Slack and the signed webhook, naming both commits and linking to that release on Deployments.
  It is told once per release: any such notice for the environment since the release went live means it already
  was. New alert rule "A release looks worse than the one before" (on by default, also for settings saved earlier;
  `rules.releaseWorse`). Previews never alert, and environments the alert settings leave out stay quiet.
- **Roll back from the card:** on a live release that is worse, the Release health card offers **Roll back to
  <previous commit>** when that release can run again. It asks to confirm in place and runs the same governed
  rollback as the environment card and the list.
- Store `checkReleaseRegressions` in `lib/hosting/hostingReleaseHealthStore.ts` (called from `applyAgentReport`),
  `alertOnWorseRelease` in `lib/hosting/hostingAlertsStore.ts`, kernel `releaseCheckDue` / `worseReleaseSummary` in
  `lib/hosting/hostingReleaseHealth.ts`. No migration, no agent update.

## Monthly usage limits (December 8, upgrade round Y)

- **Like Vercel's spend notifications, without a price:** Settings → Alerts → **Monthly limits** takes how many
  requests and how many GB of data sent the whole app may serve in a calendar month (UTC), all environments and
  previews together. Empty means no limit (the default). A limit is a heads-up only: nothing is ever stopped or
  slowed, and V19 never shows a price because the app runs on the workspace's own servers.
- **Alert:** every 15 minutes, from agent reports, V19 adds up the month so far (per-minute samples for the last
  7 days, daily totals before that, the same numbers as the Usage tab) and sends one notice (`kind: "usage_limit"`)
  at 50%, 75% and 100% of each limit, once per step per month. A jump past several steps says only the highest
  one, and a step below one already told is never said. Requests and data that reach a step together go in one
  message, which names the numbers and, from the third day of the month, where the month is heading at this pace.
  It links to the Usage tab and is kept on the app's most production-like environment; the environments setting
  does not silence it, since usage is the whole app's.
- **Usage → This month:** a card above the daily chart shows requests and data sent this month against each limit,
  with marks at 50% and 75%, a striped part for the rest of the month at this pace, and one line such as "78% of
  the limit. At this pace about 289k by the end of December, over the limit." Without a limit it still shows the
  month and its pace, with **Set a monthly limit**, which opens Settings at the two fields.
- Kernel `lib/hosting/hostingUsageLimits.ts` (`usageLimitSummary`, `stepsToldIn`, `monthMeters`, `paceToMonthEnd`),
  store `lib/hosting/hostingUsageLimitsStore.ts` (`checkUsageLimits`, called from `applyAgentReport`),
  `appMonthTotals` in `lib/hosting/hostingUsageStore.ts`, `alertOnUsageLimit` in `lib/hosting/hostingAlertsStore.ts`.
  Rules `monthlyRequests` / `monthlyGb` live in the app's alert settings. No migration, no agent update.

## What changed in a release (December 8, upgrade round Z)

- **Like the commit list on a Vercel deployment, but between releases:** selecting a release on Deployments shows
  **What changed**: the commits it has that the release before it in the same environment didn't (newest first,
  first line of each message and its author, at most 20 with GitHub's own total for the rest), the files with the
  most changed lines (8, with GitHub's 300-file cap said as "300+ files"), and a link to the full comparison on
  GitHub. A rollback or another line of history also lists the commits the release before had that this one
  doesn't.
- **Rollback confirmations name what leaves:** every "Roll back" confirmation (environment card, release list,
  release health card) says "Takes out 3 commits" (and "brings back N" when histories differ) with up to three
  of the leaving commits by name.
- **Honest answers:** the release before is the newest one in the same environment that finished and served, never
  a rolled-back gradual rollout. The first release says there is nothing to compare with; releases built from
  different repositories are never compared; the same commit is "no code changed" without asking GitHub. When the
  workspace's GitHub access can't read the repository, or GitHub doesn't answer within 4 seconds, what changed is
  "not known", never "nothing".
- Read-only, through the workspace's own GitHub access (`compareCommits` in
  `lib/connectors/github/githubWriteClient.ts`, 6 MB bound, patches dropped at once: only file names and line
  counts are kept, never code). Answers for two commits are kept in memory. Switch off with
  `V19_HOSTING_RELEASE_CHANGES=off`.
- Kernel `lib/hosting/hostingReleaseChanges.ts` (`summarizeChanges`, `rollbackLine`, `compareUrl`), store
  `lib/hosting/hostingReleaseChangesStore.ts` (`releaseChanges`), route
  `GET /api/control/hosting/apps/<app>/release-changes?release=<id>[&against=<id>]`, UI
  `components/cockpit/hosting/ReleaseChanges.tsx`. No migration, no agent update.

## Hosting from the terminal (December 8, upgrade round AA)

- **Like `vercel ls`, `vercel inspect` and `vercel logs`:** the `vxl` command line can now read V19 Hosting with an
  API key that has the new `hosting:read` scope.
  - `vxl host apps` lists the workspace's apps with each environment's live release, address and when it went live.
  - `vxl host ls <app> [--env production] [--limit 20]` lists releases newest first, each with one word for where it
    stands (live, rolling out, building, failed, replaced, removed), its commit and title, who started it and its
    health against the release before.
  - `vxl host inspect <app> <release>` shows one release: address (only while it serves), health, what changed since
    the release before (commits and files from round Z) and, for a failed release, the same plain-words cause and
    fix as the cockpit's failure card.
  - `vxl host logs <app> [--env production|previews] [--requests] [--errors] [--find "words"] [--lines 100] [--follow]`
    prints runtime lines (or request lines with `--requests`) and keeps printing new ones with `--follow`.
- **Following never skips a late minute:** the server gives each answer a cursor that is the line's own number, not its
  time, so lines from a minute that arrives late are still printed once. The first read looks back 24 hours.
- **Read only, on purpose:** nothing here deploys, promotes or rolls back. Rollbacks stay in the desktop app and the
  cockpit, where approvals and change tickets apply. Answers never include a variable value, a secret, an email
  address or a server address beyond the app's own public URL; people appear by name only.
- API: `GET /api/v1/hosting/apps`, `GET /api/v1/hosting/apps/<app>/releases[?environment=&limit=]`,
  `GET /api/v1/hosting/apps/<app>/releases/<id>`, `GET /api/v1/hosting/apps/<app>/logs?kind=runtime|requests&environment=&level=&status=&find=&after=&lines=`
  (`<app>` is the slug or id). SDK methods in TypeScript, Python, Go and Swift (`listHostingApps`,
  `listHostingReleases`, `getHostingRelease`, `readHostingLogs`).
- Kernel `lib/hosting/hostingApi.ts`, store `lib/hosting/hostingApiStore.ts`. No migration, no agent update.

## Variables from the terminal (December 8, upgrade round AB)

- **Like `vercel env ls` and `vercel env pull`:** `vxl host env ls <app> [--env]` lists what each environment starts
  with, variable by variable: the plain value and where it comes from (the environment, the app for all
  environments, the app for that environment), and "missing here" where another environment has it.
  `vxl host env pull <app> [--env] [--file .env.local] [--yes]` writes one environment's plain variables to a local
  .env file (the first environment, development before production, unless named), quoting values that need it.
- **Secrets never leave V19 this way:** a V19 secret is listed by name with "(secret, not shown)", and `env pull`
  writes it as a comment (`# KEY=`) to fill in locally. An existing file is never replaced without `--yes`.
- Same answer as the Environment tab's "What each environment gets" matrix (`variableMatrix`), so the terminal and the
  cockpit agree. Read-only, API key scope `hosting:read`, `GET /api/v1/hosting/apps/<app>/env`
  (`hostingEnvVariables` in `lib/hosting/hostingApiStore.ts`). SDK `listHostingEnv` in TypeScript, Python, Go and
  Swift. Adding or removing variables came in round AC. No migration, no agent update.

## Change variables from the terminal (December 8, upgrade round AC)

- **Like `vercel env add` and `vercel env rm`:** `vxl host env add <app> KEY [value] --env <environment> | --all`
  adds or changes one app variable, and `vxl host env rm <app> KEY --env <environment> | --all` removes one. Where is
  always said: one environment, or `--all` for the value every environment gets. With no value on the command line,
  it is typed or piped in, so it stays out of shell history.
- **Who:** a new API key scope, `hosting:variables`, that only keys owned by a current workspace owner or admin can use
  (`hosting_admin_only` otherwise), the same people who can change App variables in the cockpit. `hosting:read` keys
  still only read.
- **Credentials stay in V19 Secrets:** app variables are plain text, so a name or value that looks like a credential
  (the same check as Paste .env) is refused with `looks_like_secret` unless `--plain` is given.
- **Same rules as the cockpit:** names, reserved names (`PORT`, `V19_*`), 4,096-character values and 100 per scope
  (`validateVariables`). A change applies from the next deploy; nothing running restarts. The write only lands if
  nobody saved the app's variables meanwhile (`changed_meanwhile` otherwise), so two people never silently overwrite
  each other.
- **Audited without the value:** `hosting.variables_updated` with the name, where, `via: "api_key"` and the key id,
  acted by the key's owner. The value is never echoed back. It shows on the app's Activity tab like a cockpit change.
- Kernel `lib/hosting/hostingVariableEdit.ts` (`planVariableEdit`, `variableEditSentence`), store
  `changeHostingVariable` in `lib/hosting/hostingApiStore.ts`, `POST` and `DELETE /api/v1/hosting/apps/<app>/env`.
  SDK `setHostingVariable` / `removeHostingVariable` in TypeScript, Python, Go and Swift. No migration, no agent
  update. Deploying, promoting and rolling back stay in the desktop app and cockpit, where approvals apply.

## Promote and redeploy from the terminal (December 8, upgrade round AD)

- **Like `vercel promote` and `vercel redeploy`:** `vxl host promote <app> --to <environment> [--from <environment>]`
  runs what is live in one environment in another, the same commit and the same built image when the server has it.
  With no `--from`, the source is the nearest environment below the target that has a live release (dev, test, qa,
  uat, stage, preprod, prod). `vxl host redeploy <app> --env <environment> [--ref <branch>]` runs the live branch (or
  another) again, so changed variables apply.
- **Governed, never a shortcut:** both hand exactly the fields the cockpit's Deploy and Promote buttons send to the
  shared governed deploy, acting as the API key's owner (`deploy:request` scope). Approvals for exactly this commit,
  change windows, freezes, change tickets, branch policies, checks and the production guard all apply. A key never
  gets the emergency bypass or the guard's fix forward, and its owner can't approve their own key's deploy.
  Rollbacks stay in the desktop app and cockpit, where a person sees what they undo.
- **Waits like a person would:** when approvals are needed, approvers are asked in V19 → Deployments → Approvals in the
  owner's name ("from the terminal (vxl host promote)"), the command says so once, and the same Idempotency-Key picks
  the deploy up once they approve. Then it follows the release until it is live or fails.
- **Plain refusals:** the branch moved on since the source went live, outside the change window, frozen, change ticket
  needed, nothing live below, already live there: each is one sentence with what to do next.
- Kernel `lib/hosting/hostingPromote.ts` (`planRelease`, `planRefusalSentence`, `gateRefusalSentence`), store
  `startHostingRelease` in `lib/hosting/hostingPromoteStore.ts`, `POST /api/v1/hosting/apps/<app>/releases`. Shared
  approval request `lib/releaseops/apiKeyDeployApproval.ts` (also used by `POST /api/v1/deployments`). SDK
  `promoteHostingRelease` / `redeployHostingApp` in TypeScript, Python, Go and Swift. No migration, no new scope, no
  agent update.

## Build settings in the repository: v19.json (December 8, upgrade round AE)

- **Like `vercel.json` for builds:** an optional `v19.json` in the app's root directory sets `installCommand`,
  `buildCommand` and `startCommand` for that commit. The file wins over the app's Settings, so the commands travel
  with the code, get reviewed in the pull request, and a preview of a branch builds the way that branch says.
  `null` means "the detected command", even when Settings names one. `$schema` is accepted and ignored.
- **Never silently wrong:** anything else in the file is refused by name and the build stops at once with one sentence
  ("v19.json has a setting V19 doesn't know: "buildComand". It can set installCommand, buildCommand and
  startCommand."). The failure card explains it as "v19.json in the repository isn't valid". Bad JSON, an empty or
  multi-line command and commands over 500 characters are refused the same way.
- **What stays in Settings:** redirects, headers, variables, secrets, jobs and the root directory. Those apply to
  every environment and have approvals and audit, so a file on a branch never changes production's routing or
  variables. The file says where each lives when someone tries to set one there.
- **The build log says it:** the detected line reads e.g. "Next.js 15 · npm · Node 22 · build command from v19.json".
  Commands from the file move the build off a Dockerfile in the folder, exactly like commands in Settings; only
  Automatic builds read the file.
- Kernel `lib/hosting/hostingRepoConfig.ts` (`parseRepoConfig`, `applyRepoConfig`, `fromFileLabel`), read in
  `detectBuild` (`lib/hosting/zeroConfig.ts`); failure cause `repo_config_invalid` in `hostingFailure.ts`; a line in
  Settings → Build. No migration, no agent update.

## Custom domains from the terminal (December 8, upgrade round AF)

- **Like `vercel domains inspect`:** `vxl host domains <app> [--env <environment>]` prints each environment's default
  address and every custom domain with where it stands and the exact records to type at the DNS provider ("Add  A
  app  203.0.113.7", "Change to  A  @  203.0.113.7 (now 198.51.100.9)", "Remove  AAAA ..."), the zone they go in, the
  www or bare partner worth adding, and when HTTPS is valid until. One closing sentence: "1 of 3 custom domains ready.
  1 needs a DNS change at your provider."
- **Wait for it:** `--wait <minutes>` checks again every 15 seconds until every domain is ready, then prints the result;
  exit code 2 if the time runs out, so scripts can wait for a domain before running smoke tests.
- **Same words as the cockpit:** the answer comes from the same `domainSetup` the Domains card uses, with DNS looked up
  when asked (2 s per lookup; a lookup that doesn't answer is "couldn't check", never "no record") and HTTPS as the
  server last reported it.
- **Read-only:** scope `hosting:read`. Adding or removing a domain stays in the cockpit, because it changes production
  routing.
- Store `hostingAppDomains` in `lib/hosting/hostingApiStore.ts` (wording `countDomains`, `domainsSentence`,
  `httpsErrorLine` in `hostingApi.ts`), `GET /api/v1/hosting/apps/<app>/domains`, SDK `listHostingDomains` in
  TypeScript, Python, Go and Swift. No migration, no new scope, no agent update.

## Variables only previews get, per branch too (December 9, upgrade round AG)

- **Like Vercel's Preview environment variables:** App variables now have two more places they can apply: **All
  previews** and **Previews of a branch** (cockpit Hosting → the app → Environment → App variables → "Applies to", Paste
  .env and "Let the Agent set this up" too). Stored in `HostingApp.variables` under `preview` and `preview:<branch>`.
- **What a preview runs with, later layers winning:** the first environment's own plain values (dev before staging
  before production), the app's variables for all environments, the app's for that environment, the app's for all
  previews, then, for a pull-request preview, the app's for its branch (`previewConfig` in `hostingOps.ts`, used by
  `devVariables` in `hostingApps.ts`). Folder uploads and release addresses get every layer but the branch one. Before
  this round previews got only the first environment's own values, without the app's variables; they now get them.
- **Never secrets, never production:** previews still get no V19 secrets, and `mergeConfig` (environment deploys) never
  reads the preview layers, so a preview value can't reach staging or production.
- **Limits:** branch names must be ones Git accepts; at most 20 branches with their own variables
  (`too_many_branches`); the usual 100 per place, reserved names and credential check.
- **Terminal:** `vxl host env add|rm <app> KEY [value] --preview [--branch B]`, `vxl host env ls` ends with a Previews
  block, `vxl host env pull <app> --preview [--branch B]` writes what that preview starts with. API: `preview: true` and
  `branch` on POST/DELETE `/api/v1/hosting/apps/<app>/env`; GET adds `previews`. SDK `setHostingPreviewVariable` /
  `removeHostingPreviewVariable` in TypeScript, Python, Go and Swift. No migration, no new scope, no agent update.

## Shared variables: one value, many apps (December 9, upgrade round AH)

- **Like Vercel's shared environment variables:** cockpit Hosting → Shared variables keeps a plain value once for the
  workspace and links it to many apps (`HostingSharedVariable`: key, value, scope `*` / environment id / `preview`,
  `appIds`; unique per name and scope). Owners and admins add, edit (compare-and-swap on `updatedAt`) and remove them;
  every member can read them. At most 200 per workspace and 100 apps each.
- **Layering, later winning:** the environment's own variables, the shared variables linked to the app (all
  environments, then that environment), then the app's own variables (`withShared` in `hostingSharedVariables.ts`). An
  app's own value always wins: a shared value scoped to one environment is left out where the app sets the same name
  for all environments. Previews also get shared variables scoped `preview`. Used by every deploy
  (`startHostedRollout`), previews (`devVariables`), the Environment matrix (new source "Shared variable") and
  `vxl host env ls|pull`. Rollbacks still run with exactly the variables the earlier release ran with.
- **Never secrets:** a credential-looking name or value is refused (`looks_like_secret`) unless "It isn't secret" /
  `plain: true`. Audited `hosting.shared_variable_added|updated|removed` with name, scope and apps, never the value.
- **Where it shows:** the app's App variables panel says which shared variables it also gets; the list says which
  linked apps' own value wins ("Its own value wins in …").
- **Terminal and API:** `vxl host shared ls|add|rm` (`--apps`, `--env`, `--preview`, `--plain`); GET/POST/DELETE
  `/api/v1/hosting/shared-variables` (`hosting:read` / `hosting:variables` with an owner or admin key); SDK
  `listHostingSharedVariables` / `setHostingSharedVariable` / `removeHostingSharedVariable` in all four languages.
- **Migration `20261209030000_hosting_shared_variables` must be applied to production with the deploy.** Without it
  deploys read no shared variables (none can exist without the table) and the Shared variables list can't be read or
  saved. Any other failed read refuses the deploy rather than sending it without them. No new scope, no agent update.


## Rewrites: serve another path or site under your address (December 9, upgrade round AI)

- **Like Vercel's rewrites:** Settings → Routing and protection → Rewrites (up to 20 per app,
  `RoutingRules.rewrites`, `rewriteOk` in `lib/hosting/hostingRouting.ts`). From an exact path or a path ending in
  `*`, serve another path of the same app (`/about` → `/about-us`) or a page of an outside site
  (`/docs/*` → `https://docs.example.com/*`). The visitor's address bar never changes; the query string is kept.
- **Outside sites are safe to reach:** https only, a lower-case DNS name with a real top-level domain (upper case is
  lowered on save), no port, no IP address, no credentials and no local names (`.local`, `.internal`, `.localhost`,
  `.lan`, `.home.arpa`, `.intranet`, `.corp`, `.test`, `.invalid`, `.example`), so a rewrite can never reach the
  server's own containers, the local network or a raw address. The agent checks every rule again before writing Caddy
  configuration. When the slot is behind the preview password, the visitor's `Authorization` header is not sent on.
- **Order:** firewall, password, redirects, response headers (they apply to rewritten answers too), then rewrites.
  An in-app rewrite changes the request and continues to the app; an outside site is answered by the server. Like the
  rest of routing it applies within a minute, without a redeploy.
- **Agent 0.11.0** writes the rewrites (`routingLines` in `deploy/hosting/agent.mjs`); older agents ignore them, so
  servers must update. Checked on real Caddy 2 in Docker: in-app rewrites with `*` and query strings, an outside https
  site with its own Host header, redirects and headers alongside, and the preview password not forwarded. Not yet run
  on a customer server.
- `v19.json` still refuses a `rewrites` key and points to this panel (a branch never changes routing). Setup assist
  ("Let the Agent set this up") can propose rewrite rows. Audit `hosting.routing_changed` now counts rewrites. No
  migration, no new scope.

## Domain redirects: send www (or an old domain) to your main domain (December 9, upgrade round AJ)

- **Like Vercel's "Redirect to another domain":** Settings → Routing and protection → Domain redirects (up to 10 per
  app, `RoutingRules.domainRedirects`, `domainRedirectOk` in `lib/hosting/hostingRouting.ts`). Every visit to one of
  the app's custom domains goes to the same path and query on another of its domains, with 308, 301, 307 or 302.
  When both `www.example.com` and `example.com` are on the app, one press adds "Redirect www.example.com to
  example.com".
- **Rules:** both ends must be custom domains of this app in some environment (`domain_redirect_not_app_domain`, so a
  redirect never captures someone else's address); a domain redirects once and can't be another redirect's
  destination (no chains, `domain_redirect_invalid`); host names are lowered and a trailing dot dropped. The redirecting
  domain stays on the app so its server keeps routing it and keeps its HTTPS certificate. Saved rules that no longer
  pass are dropped, never sent to a server.
- **Each server gets only its own:** `agentRouting` sends a slot only the redirects away from domains that release
  serves. The agent (0.12.0) re-checks each one and writes a `host` matcher and `redir https://<to>{uri}` right after
  the firewall, before the password, path redirects, headers and rewrites. Checked on real Caddy 2 in Docker: 308 and
  301 with path and query kept, the main domain still served with its path redirects and headers, invalid rules
  dropped. Not yet run on a customer server.
- **Where it shows:** the Domains tab marks the domain "redirects to …", "Visit" prefers a ready domain that doesn't
  redirect, and `GET /api/v1/hosting/apps/{app}/domains` (and `vxl host domains`) adds `redirectsTo` per domain (all
  four SDK types). Audit `hosting.routing_changed` counts domain redirects. No migration, no new scope; changing them
  stays in the cockpit.

## Maintenance mode: take an environment offline for visitors without stopping it (December 9, upgrade round AK)

- **What it does:** Settings → Routing and protection → Maintenance mode. Tick the environments to take offline, write
  one sentence for the page, and optionally list addresses or ranges that still see the app (up to 20, so the team can
  check its work). Visitors get a plain page "Down for maintenance" with that sentence, status 503, `Retry-After: 600`
  and `Cache-Control: no-store`; search engines are told to come back rather than drop the pages. The app keeps
  running and V19's health checks still reach it directly. Previews, folder deployments and release copies are never
  affected; only the environment's own release is (`inMaintenance` in `lib/hosting/hostingRouting.ts`).
- **Rules:** stored as `RoutingRules.maintenance` (`environmentIds`, `message`, `allowIps`) in the app's routing JSON;
  missing means off, so old apps need nothing. The message is printable ASCII up to 200 characters without quotes,
  braces, backslashes, backquotes or `< > &` (`maintenanceMessageOk`), so it can't break out of the page or the server's
  configuration; empty means the default sentence. Only environments the app runs in can be ticked
  (`maintenance_not_app_environment`); anything else invalid is `maintenance_invalid`. Saved values that no longer pass
  are dropped, never sent to a server.
- **On the server:** the agent (0.13.0) re-checks the message and addresses and writes, right after the firewall and
  before domain redirects and the password, a matcher for everyone not on the list (`@v19maint`), `log_skip` (so the
  page never counts as errors, traffic, release health or a gradual rollout's 5xx), the three headers and
  `respond … 503`. Checked on real Caddy 2.11 in Docker: 503 with the page and headers for everyone, the app and its
  redirects for an allowed range, 503 again for an address outside it, and no access-log line for maintenance answers.
  Not yet run on a customer server.
- **Where it shows:** the app page marks the environment "Maintenance mode"; turning it on or off in any environment
  is audited as `hosting.maintenance_changed` (environment ids and how many addresses are let in, never the addresses)
  and shows in the Activity tab, beside the usual `hosting.routing_changed`. No migration, no API change.

## Automation access: tests and monitors get past the preview password (December 9, upgrade round AL)

- **What it does:** Settings → Routing and protection → Automation access. "Make a token" creates one token per app
  for end-to-end tests, uptime monitors and link checkers. They sign in with user `automation` and the token
  wherever the people's password applies (`curl -u automation:$TOKEN`, Playwright `httpCredentials`, Checkly or any
  tool that does Basic auth), so nobody has to share the people's password with a CI system, and the token can be
  replaced or removed without changing the password for everyone.
- **Storage:** the token (`v19pa_` + 24 random bytes) is shown once and never stored; only its bcrypt hash is kept in
  the app's routing JSON under `automation` (`hash`, `createdAt`, `createdBy`), read by `automationAccessOf` in
  `lib/hosting/hostingRouting.ts`. It is never part of `RoutingRules`, so the cockpit only ever receives
  `automation.createdAt`. Making, replacing and removing use compare-and-swap on the app's `updatedAt`, and saving the
  routing rules now does too (`routing_changed`), so neither can undo the other. Audited as
  `hosting.automation_token_created` (with `replaced`) and `hosting.automation_token_removed`, never the token.
- **Where it applies:** only where the password applies (`protectedSlot`): a token alone never protects or opens
  anything. `agentRouting` adds `basicAuth.automation` beside the people's account; older agents ignore it, so only the
  people's password works there.
- **On the server:** the agent (0.14.0) re-checks both accounts (user name and bcrypt shape, and the two names must
  differ) and writes the automation account as a second line in the same `basic_auth` block. Checked on real Caddy 2
  in Docker: no sign-in 401, the people's password 200, the token 200, a wrong token 401, and neither secret works
  under the other user name. Not yet run on a customer server.
- **API:** cockpit only, `POST /api/control/hosting/apps/<app>/ops` actions `automation_token_create` (returns the
  token once) and `automation_token_remove`, owners and admins. No `/api/v1` change, no migration.

## Sign in with V19: workspace members instead of a shared password (December 9, upgrade round AM)

- **What it does:** Settings → Routing and protection → Sign in with V19. With it on, previews (or every address,
  following the same "What is protected" choice as the password) ask visitors to sign in with V19. Only members of
  the app's workspace get in, with every workspace sign-in rule applied (SSO, two-step, allowed email domains,
  network policy), because V19 checks the session through the ordinary `currentContext`. Nobody shares a password,
  and someone who leaves the workspace loses access at their next sign-in.
- **Setting:** `HostingApp.routing.memberSignIn` (`on`, `version`, `changedAt`, `changedBy`), read by
  `memberSignInOf` in `lib/hosting/hostingMemberAccess.ts`. "Turn on" and "Sign everyone out" raise the version;
  "Turn off" keeps it, so turning it back on never revives an old cookie. Owners and admins only,
  `POST /api/control/hosting/apps/<app>/ops` action `member_sign_in` with `mode` `on|off|sign_out_everyone`,
  compare-and-swap on `updatedAt` (`routing_changed`). Audited as `hosting.member_sign_in_on|off|reset`.
- **Keys:** nothing secret is stored. Each app and version gets its own key,
  HMAC-SHA256 of `HOSTING_ACCESS_SECRET` (else `NEXTAUTH_SECRET`) over the app id and version, sent to the agent
  with the routing. Without a secret the key is empty and the agent answers 503 "sign-in is not available" rather
  than letting anyone in; the cockpit says so.
- **The flow:** a visitor without a valid cookie is sent (302) to `/api/hosting/access?app&slot&host&next`. V19
  checks the session, membership, that the setting is on and that the address belongs to that app's slot, audits
  `hosting.member_access_granted`, and sends them back with a 120-second hand-off token to `/.v19/access`. The agent
  checks it and sets `__Host-v19access` (12 hours, Secure, HttpOnly, SameSite=Lax, only for that host). POST and
  other non-GET requests without a cookie get 401, never a redirect. A different app, a different slot, an old
  version or a cookie used as a hand-off are refused. `next` only ever goes to a path on the same host. Wrong app
  and not a member get the same answer, so nothing leaks about which apps exist.
- **With the password and the automation token:** requests that send `Authorization: Basic …` go to the password
  (and the automation token); everything else signs in with V19. With only Sign in with V19 on, the automation token
  still works on its own, so tests and monitors keep a way in. External rewrites drop the `Cookie` header too.
- **On the server:** agent 0.15.0 runs a small check server on port 7419 inside the hosting network, used by Caddy
  `forward_auth` and the hand-off path. Checked on real Caddy 2 in Docker: no cookie 302 to V19, POST 401, hand-off
  303 with the cookie, the cookie 200, another slot's cookie 302, expired or wrong-kind tokens 403, an old version
  or wrong key 302, the automation token 200 and a wrong one 401, a locked slot 503, `next=//evil.com` back to `/`,
  and a spoofed `X-Forwarded-Host` ignored. Not yet run on a customer server. Older agents ignore the setting, so
  servers need agent 0.15.0.
- **No migration, no `/api/v1` change.**

## Firewall rules: refuse or count requests by path, method, User-Agent or header (December 9, upgrade round AN)

- **What it does:** Settings → Routing and protection → Firewall → Rules. Beside the IP lists, an owner or admin adds
  up to 20 rules per app. Each has a name, an action and any of: a path (exact, or ending in `*` for everything under
  it), methods (none ticked means any), text the User-Agent contains, and one other header containing some text.
  Every condition filled in must hold. **Refuse** answers 403 before the password, sign-in, redirects and the app.
  **Count only** lets the request through and counts it, so a rule can be watched before it blocks anyone; a new rule
  starts as Count only.
- **Counts:** each rule shows one line, "Refused 1,320 requests in the last 24 hours, last 4 min ago", from
  `HostingFirewallHit` (per app, slot, rule and minute; counts only, never an address, path or header; kept 7 days).
  Unreadable counts are said, never shown as nothing.
- **Rules of the rules** (`lib/hosting/hostingFirewallRules.ts`, pure; checked again by the agent): ids `r` + up to
  10 lower-case letters or digits, unique; names up to 60 plain characters; text up to 80 letters, digits and simple
  punctuation, never `*`, quotes, braces or backslashes; Authorization, Cookie, Proxy-Authorization and Host are never
  matched (rules must not depend on a secret), and User-Agent has its own field. Paths ignore case; User-Agent and
  header text is case-sensitive (Caddy's header matcher). Saved with the routing rules (`firewall.rules`), same
  compare-and-swap and audit (`hosting.routing_changed`, "N firewall rules").
- **On the server:** agent 0.16.0 writes one Caddy named matcher per rule (`path`, `method`, `header … "*text*"`),
  then `log_append @rule v19_rule <id>` and, for Refuse, `respond @rule "Forbidden" 403`, right after the IP lists.
  The agent reads `v19_rule` back from the access log and reports `firewallHits` per slot each minute. Checked on real
  Caddy 2 in Docker: a path rule refused `/wp-admin/x` (and `/WP-ADMIN/x`), a Count only rule let a `curl` POST through
  and tagged it, a rule needing path, method and header refused only the request with all three, and invalid rules
  (a quote in the text, a Cookie header, a bad id, no condition) never reached the configuration. Not yet run on a
  customer server. Older agents ignore rules.
- **No `/api/v1` change.** Migration `20261209060000_hosting_firewall_rules` (table `HostingFirewallHit`) must be
  applied to production with the deploy; without it the rules still work and counts read as "can't be read".


## Protection sets: attack probes and scanner bots (December 9, upgrade round AO)

Firewall → Protection sets adds two ready-made lists V19 keeps, like Vercel's managed rulesets. **Attack probes** matches the addresses bots try on every site (`/.env`, `/.env.*`, `/.git`, `/.aws/*`, `/wp-admin/*`, `/xmlrpc.php`, `/phpmyadmin*`, `/actuator/*` and more, 23 in all; paths ignore case). **Scanner bots** matches User-Agents of well-known vulnerability scanners (sqlmap, Nikto, Nmap, Nuclei, WPScan, gobuster, Acunetix and more, 19 spellings; case-sensitive). Each set is Off, Count only or Refuse and is checked after the IP lists and before custom rules, the password and the app. Matches are counted like rules (ids `rmprobes`, `rmscanners`, which custom rules can never take) and each set shows how many requests it caught in the last 24 hours.

The lists are fixed and identical in V19 (`MANAGED_PROBE_PATHS`, `MANAGED_SCANNER_AGENTS` in `lib/hosting/hostingFirewallRules.ts`) and in the agent; a test keeps them equal, and only the mode travels from V19. The agent (0.17.0) writes one path matcher for probes and a block of one `header User-Agent` line per scanner name, because Caddy ORs lines for the same header but does not treat several values on one line that way (checked on real Caddy 2 in Docker: `/.env`, `/.ENV`, `/.env.local`, `/.git/config`, `/wp-admin/x` refused and tagged; `/.github/x`, `/.well-known/acme` and ordinary browsers untouched; sqlmap, Nmap and ffuf tagged). The routing audit records each set's mode. Leave Attack probes off or counting for apps that really serve these paths, such as WordPress. No migration.

## Rate limits: cap requests per visitor address (December 9, upgrade round AP)

Firewall → Rate limits caps how many requests one visitor address may send to a path in a fixed window of 10 seconds, a minute or 10 minutes, optionally only for some methods, like Vercel's WAF rate limiting. **Refuse** answers the rest with 429 `Too many requests` and `Retry-After` (seconds until the window starts again); **Count only** lets them through and counts them, so a limit can be watched before it refuses anyone. Up to 10 limits (`firewall.rateLimits`: id, name, action, path, methods, limit 1–10,000, `windowSeconds` 10/60/600). Pure rules in `lib/hosting/hostingRateLimits.ts`; limits share the firewall's id space, so a limit can never reuse a rule's id or the protection sets' ids, and their counts travel and are stored with the firewall's hits (`HostingFirewallHit`).

Caddy's standard build has no rate limiter, so the agent (0.18.0) counts: each limit becomes a path/method matcher with `forward_auth` to the agent's private check server (`/v19/limit?slot=…&rule=…`, the client address passed as `X-V19-Client {remote_host}`), placed after the custom firewall rules and before maintenance mode, redirects and the password. The agent keeps a fixed window per environment, limit and address in memory (`countRequest`, the same as V19's; a test keeps them equal), at most 100,000 addresses (when full and nothing has expired, new addresses go through uncounted rather than being refused), and reports requests over the limit each minute. A restart starts every window again, and while the agent restarts those paths answer 502; say so, never claim more. Checked on real Caddy 2 in Docker: three POSTs to `/api/login` pass, the fourth and fifth get 429 with `Retry-After: 10`, GET and other paths are untouched, a counting limit lets everything through and reports it, and allowed requests reach the app with their method and body. The routing audit records the number of limits. No migration.

## URL style: trailing slashes and clean URLs (December 9, upgrade round AQ)

Vercel's `trailingSlash` and `cleanUrls`, as one setting per app in Settings → Routing and protection → URL style (`routing.urls = { trailingSlash: "keep" | "remove" | "add", cleanUrls }`, `urlStyleOf`, `describeUrlStyle` in `lib/hosting/hostingRouting.ts`; invalid input refuses with `urls_invalid`; the routing audit records `trailingSlash` and `cleanUrls`).

- **Remove**: `/about/` → `/about`. **Add**: `/about` → `/about/`, only for a last segment without a dot, so files are never touched. **Clean URLs**: `/about.html` → `/about` (or `/about/` with Add), `/docs/index.html` → `/docs`, `/index.html` → `/`.
- Every redirect is 308 and keeps the query (`{?query}`). The agent (0.19.0) writes them after the owner's redirects and before headers and rewrites, so an owner's redirect always wins; rewrite and redirect sources should use the chosen style.
- Verified on real Caddy 2 in Docker for all three modes, including the query, the root, files and an owner redirect going first.
- Not done: serving `/about` from `about.html` without a redirect (an app's own server does that today). No migration.

## Branch previews: every branch at its own address (December 9, upgrade round AR)

Like Vercel's branch URLs: a push to a chosen branch builds it on the preview server at an address that follows the branch across pushes, without a pull request. The Previews tab lists them under **Branches**, and owners and admins choose the branches there (one per line, `*` stands for anything, so `feature/*` or `*`; up to 10 patterns). Stored as `routing.branchPreviews = { branches }`, kept when the routing rules are saved, set through `POST /api/control/hosting/apps/<app>/ops` `{ action: "branch_previews", branches }` (owners and admins, compare-and-swap on `updatedAt`, audit `hosting.branch_previews_changed` with before/after). Errors `branch_previews_invalid`, `too_many_branch_patterns`.

- **What builds.** A branch preview is a `kind: "preview"` rollout without a pull request number, in slot `branchPreviewSlot(app, branch)` (`<app>-b-<branch>-<hash>`, at most 48 characters, stable per branch). It shares everything with pull-request previews: the preview server, the preview password, request logs, usage and the GitHub commit status (no pull request comment). Configuration is the same plain layering as previews (`devVariables(app, branch)`, so `preview:<branch>` variables apply) plus `V19_PREVIEW=1` and `V19_BRANCH`; never V19 secrets.
- **What is skipped** (`branchPreviewSkip`): a branch not chosen, a branch an environment auto-deploys from (it gets that deploy), a branch with an open pull request preview (that preview stands; starting a pull request preview removes the branch's own), the same commit already built, and a push that changed nothing in the app's root folder while a preview is live. Previews off or a Docker-image app build nothing.
- **What removes one.** Deleting the branch, taking it out of the list (at once on save), an eleventh live branch (the one pushed to longest ago goes, `branchSlotsToRetire`), and two weeks without a push (`idleBranchSlots`, checked when the preview server reads its desired state). Audit `hosting.branch_preview_started|branch_preview_removed`.
- Pure rules `lib/hosting/hostingBranchPreviews.ts` (`branchPushDecision` reads the GitHub push webhook), IO in `handleHostingBranchPreviewDelivery` (`lib/hosting/hostingApps.ts`, after the auto-deploy handler in the GitHub webhook). Tested with unit tests; not yet run against a real GitHub push on a customer server. No migration, no agent change, no `/api/v1` change.

## Share links for protected previews (December 9, upgrade round AS)

Like Vercel's shareable links: **Share…** on a running preview (pull request or branch) makes a link that opens that one protected address for 1 hour, 1 day or 7 days, for someone without a V19 account or the preview password. `POST /api/control/hosting/apps/<app>/ops` `{ action: "share_link", rolloutId, hours: 1 | 24 | 168, path? }`, members who may deploy (`resolveCockpitDeployActor`), audited `hosting.share_link_created` with the address, length and end, never the link.

- **How it works.** A share link is a sign-in-with-V19 token of kind `"s"` (`hostingMemberAccess.ts`), signed with the app's key for the current version and bound to app, slot, address and end: `https://<address>/.v19/access?t=…&next=…`. The agent (0.20.0) accepts it where it accepted V19's 2-minute hand-off, refuses one claiming more than 7 days, and sets its usual cookie for at most 12 hours and never past the link (`shareCookieSeconds`).
- **Limits, said plainly.** Nothing is stored, so one link can't be stopped on its own; "Sign everyone out" stops every link and visit. Links need sign in with V19 on (it is what lets the server check them) and refuse addresses that aren't protected: previews, folder deployments and release copies, and non-production environments only when the app protects them (`shareableSlot`). Errors `share_hours_invalid`, `share_address_not_found`, `share_not_protected`, `member_sign_in_off`, `member_sign_in_unavailable`.
- Pure rules `lib/hosting/hostingShareLinks.ts`, IO `hostingShareLinkStore.ts`, UI `components/cockpit/hosting/ShareLink.tsx`. A test runs the agent's own token functions against V19's signer. Not yet run on a customer server. No migration, no `/api/v1` change.

## A custom domain for a branch (December 9, upgrade round AT)

Like Vercel's "assign a domain to a Git branch": a branch that gets a branch preview can also answer on its own custom domain, such as `staging.example.com`, and keeps it across pushes. Previews tab → Branches → "Branches with their own domain", one `branch domain` per line; `POST /api/control/hosting/apps/<app>/ops` `{ action: "branch_previews", branches, domains?: [{ branch, domain }] }` (owners and admins; leaving `domains` out keeps the ones already saved for branches still covered).

- **Rules** (`validateBranchPreviews` in `lib/hosting/hostingBranchPreviews.ts`). Up to 5, an exact branch name (not a pattern) that the branch patterns cover, each branch and each domain once; errors `branch_domain_invalid`, `too_many_branch_domains`, `branch_domain_not_previewed`, `branch_domain_repeated`. `setBranchPreviews` also refuses `domain_in_use` when an environment of the workspace, a live rollout of another app (or this app's environments or pull-request previews), or another app's branch has it. Stored as `routing.branchPreviews.domains`, kept by every routing save (`keepAutomation`).
- **Serving.** A push sets the domain on the new preview rollout (`handleHostingBranchPreviewDelivery`); saving moves it onto, or takes it off, the branch's running preview at once, and servers apply it at their next check-in. The agent already serves rollout domains, with the app's protection and sign in with V19, so there is no agent change.
- **Setup shown where it's needed.** Each branch preview row carries `ownDomain: { domain, setup }` from the same `domainSetup` as environment domains (preview server address, strict DNS lookup, HTTPS from the server's route status): until ready the row shows the exact record to add; once ready the preview's link is the domain. Audit `hosting.branch_previews_changed` now also records `domainsBefore`/`domainsAfter` (domains are not secret). No migration, no `/api/v1` change. Not yet run on a customer server.


## Build filters and skip-deploy commits (December 9, upgrade round AU)

Like Render's build filters and Vercel's ignored build step: owners and admins choose which pushes build.

- **Rules** (`lib/hosting/hostingBuildFilters.ts`, pure). `routing.buildFilters = { include, ignore }`, up to 20 each, repository paths with `*` (inside one folder) and `**` (any folders); a plain path also covers everything under it. Errors `build_filter_invalid`, `too_many_build_filters`, `build_filter_ignores_everything` (an ignore such as `**` would stop every deploy). `buildSkip` decides: a skip word in the head commit message (`[skip deploy]`, `[deploy skip]`, `[v19 skip]`, `[skip v19]`, any case) always skips; otherwise an unknown file list (`pushFiles`: forced, new branch, no commits, 20+ commits, a missing list) builds; ignored files are removed; watched paths, when set, replace the root-directory rule; else the existing root-directory rule applies to what's left (top-level files count for every app).
- **Where it applies.** Git auto-deploy (`handleHostingPushDelivery`, audit `hosting.auto_deploy_skipped` with the reason, outcome `skipped_by_commit` or `unchanged`) and branch previews (a skip word always skips; other filters only when a preview is already running). Pull request previews always build (the pull_request event has no file list); deploy hooks, deploys a person starts and promotions are never filtered.
- **Saving.** Settings → Git and deploy hooks → Which pushes build (`BuildFiltersForm` in `OpsTabs.tsx`), ops action `build_filters` → `setBuildFilters` (compare-and-swap on `updatedAt`, `routing_changed`), audit `hosting.build_filters_changed` with before/after; other routing saves keep the setting.
- No migration, no agent change. Demo step `19z26`. Tests `lib/hosting/__tests__/hostingBuildFilters.test.ts`.

## A deploy goes live (December 9, upgrade round AV)

Like Vercel's and Render's deploy notifications: teams can have every release announced in the same places as alerts.

- **Rule** `rules.deploySucceeded` (off by default, also for settings saved earlier), alert kind `deploy_succeeded`, a notice. Message from `deployLiveSummary` (`lib/hosting/hostingAlerts.ts`, pure): commit and branch, "is live again after a rollback" when the rollout's execution has `rollbackOfExecutionId`, "finished its gradual rollout" when promoted. Never a person's name or email, never a value. Subject "<app>: <env> deployed"; Slack uses a green tick; webhook `kind: "deploy_succeeded"`.
- **When** (`alertOnLiveDeploy` in `hostingAlertsStore.ts`): a release rollout moves to healthy without a gradual rollout running (`applyAgentReport`, once per rollout because only one report can make the status move); a gradual rollout when it is promoted, automatically or by hand (`move` in `hostingCanaryStore.ts`), or when it had no live version beside it (`promoteOrphan`). Not kept quiet by earlier notices: each release is its own event. Previews, folder deploys and release addresses never send it; the environments setting applies.
- Cockpit Settings → Alerts switch "A deploy goes live"; Recent alerts shows them green as Live. Setup assist field `deploySucceeded`.
- No migration, no agent change. Demo step `19z27`. Tests in `lib/hosting/__tests__/hostingAlerts.test.ts`.

## Custom events in Analytics (December 9, upgrade round AW)

Like Vercel Web Analytics custom events: an app's own pages count what visitors do with `window.v19?.track(name, props)`.

- **Script.** `public/v19/speed.js` (the Speed Insights tag) now defines `window.v19.track` even where PerformanceObserver is missing, sends each call with `navigator.sendBeacon` to `POST /api/hosting/events` (text/plain, always 204, no body), at most 50 per page load, and sends calls queued earlier in `window.v19.q`.
- **Rules** (`lib/hosting/hostingEvents.ts`, pure). `parseEventBeacon`: name 1–64 letters, numbers, spaces, `_ . : / -` (any language); up to 8 properties, key a letter then letters, digits or `_` (40), value a trimmed string (100), finite number or boolean. `propProblem` drops values that look like an email, a long run of digits (phone, card) or a credential (`looksSecret`), and keys named like one. Path grouped like Speed Insights. `summarizeEvents`: per name count, change against the period before, top 5 pages, per property top 5 values plus "other", at most 20 names, a one-sentence headline.
- **Intake** (`lib/hosting/hostingEventsStore.ts`). Same host check as Speed Insights (`appHosts`, now exported from `hostingVitalsStore.ts`): only the app's own default address and custom domains, never previews. 600 events a minute per app per instance; `HostingEventSample` pruned after 30 days. `V19_HOSTING_EVENTS=off` stops the intake.
- **Cockpit.** Analytics tab → Custom events (`EventsSection` in `DataTabs.tsx`, `GET /api/control/hosting/apps/<appId>/events?range=&environmentId=`, any member): the list with Details per event (pages, property values), and how to send one.
- **Migration `20261209100000_hosting_custom_events` must be applied to production with the deploy** (without it the intake drops events and the panel says Hosting is unavailable). No agent change, no `/api/v1` change. Demo step `19z28`. Tests `lib/hosting/__tests__/hostingEvents.test.ts`.

## A job fails (December 9, upgrade round AX)

Like Render's cron job failure notifications and Vercel's cron monitoring: a failing job no longer goes unnoticed.

- **Rule** `rules.jobFailed` (on by default, also for settings saved earlier), alert kind `job_failed`, a condition alert (firing, then resolved). Message `jobFailedSummary` (`lib/hosting/hostingAlerts.ts`, pure): job name, exit code, scheduled or by hand, never the job's output. Resolved when `failingJobs` (pure: names whose latest finished run failed) over the environment's runs of the last 14 days is empty.
- **When** (`alertOnJobRun` in `hostingAlertsStore.ts`, called from `storeJobResults` in `hostingStore.ts` only by the report that moves a run to its end, so each run counts once). One open alert per environment; later failures while it is open add nothing. Previews never alert; the environments setting applies. Links open the Jobs tab.
- Cockpit Settings → Alerts switch "A job fails"; Recent alerts title "Job failed". Setup assist field `jobFailed`.
- No migration, no agent change. Missed runs are detected from round AY. Demo step `19z29`. Tests in `lib/hosting/__tests__/hostingAlerts.test.ts`.

## A job does not start (December 9, upgrade round AY)

Like Vercel's cron monitoring and Render's missed-run notices: a job that never ran is no longer silent.

- **Rule** `rules.jobMissed` (on by default, also for settings saved earlier), alert kind `job_missed`, a condition alert (firing, then resolved). Pure `missedJobs` (`lib/hosting/hostingAlerts.ts`): for each job, the latest due minute at least `JOB_MISSED_GRACE_MS` (10 minutes) ago (`previousCronRun` in `hostingOps.ts`, 8-day look-back) is missed when no scheduled run started at or after it (one minute of clock slack). A due time at or before the app's last save (`HostingApp.updatedAt`) is never judged, so new or changed schedules only count from their next run. Message `jobMissedSummary`: job, time in UTC, how many more, and how long the server has been silent when 5+ minutes.
- **When** `checkMissedJobs` (`hostingAlertsStore.ts`) runs from `/api/cron/hosting-checks` every 5 minutes, after the waiting-checks sweep; `V19_HOSTING_MISSED_JOBS=off` pauses it (`V19_HOSTING_WAIT_CHECKS=off` now pauses only the sweep). Only the environment that runs jobs; previews never alert; the environments setting applies. One app's failure never stops the others.
- Jobs tab: a job's row shows "Did not start at …" (same rule, `missedAt` in the operations view). Settings → Alerts switch "A job does not start"; Recent alerts title "Job did not start". Setup assist field `jobMissed`.
- No migration, no agent change, no `/api/v1` change. Demo step `19z30`. Tests in `lib/hosting/__tests__/hostingAlerts.test.ts` and `hostingOps.test.ts`.

## Cancel a deploy in progress (December 9, upgrade round AZ)

Like Vercel's "Cancel Deployment": a deploy that is queued, building, downloading its image or starting can be cancelled, and the version serving now keeps serving.

- **Status** `cancelled` (`RolloutStatus` in `lib/hosting/hostingKernel.ts`) is terminal: `canMove` refuses any move out of it (a late "healthy" report from an older agent can't move it on), `desiredState` never sends it to a server again, and the execution finishes as completed / cancelled. Agents can't report it. Pure rules in `lib/hosting/hostingCancel.ts` (`cancelRefusal`, `cancelReason`: "Cancelled by <name>[: note]", never an email address, note up to 200 characters; `cancelEffect`, `cancelledAmong`, `parseCheckList`).
- **Store** `cancelRollout` (`hostingStore.ts`): only pending/building/pulling/starting (`not_in_progress` otherwise), compare-and-swap on the old status (`rollout_changed`), a line in the deploy log, the execution finished as cancelled, audit `hosting.deploy_cancelled` (Activity: "Cancelled a deploy in progress").
- **Agent 0.21.0** (`deploy/hosting/agent.mjs`): the report endpoint takes `check: [rolloutId]` and answers `cancelled` (the reported or checked rollouts V19 has cancelled). The agent asks at each step: before the build, after it, after the image download, and after the health check before any traffic moves (started copies are removed). A build already running finishes first; nothing it built starts. Older agents finish the rollout, then reconcile puts the serving version back.
- **Cockpit** Deployments: "Cancel deploy" on rows in progress, confirmed in place, for members who may deploy (`/api/control/hosting/apps/<id>/cancel`); the cancelled row shows who and why.
- **API / CLI**: `POST /api/v1/hosting/apps/{app}/releases/{id}/cancel` (`deploy:request` explicit, owner must be able to deploy; never starts, approves or rolls back anything), release state `cancelled` with its reason; `vxl host cancel <app> <release> [--note]`; SDKs `cancelHostingRelease` / `cancel_hosting_release` / `CancelHostingRelease`. `vxl host promote|redeploy` stop following when a release is cancelled.
- No migration. Servers need agent 0.21.0 for cancelling to stop work mid-way. Demo step `19z31`. Tests in `lib/hosting/__tests__/hostingCancel.test.ts`, `hostingKernel.test.ts`, `hostingApi.test.ts` and the CLI suite.

## Pre-deploy command (December 12, upgrade round BA)

Like Render's pre-deploy command and Heroku's release phase: one command that runs before each release takes traffic, for database migrations and similar one-time steps.

- **Setting** (cockpit app → Settings → Pre-deploy command, owners and admins): a command of up to 1,000 characters (no control characters) and a time limit of 1–30 minutes (default 10). An empty command switches it off. Stored in the app's routing JSON as `preDeploy` (`lib/hosting/hostingPreDeploy.ts`, pure; `setPreDeploy` in `hostingRoutingStore.ts` with compare-and-swap on `updatedAt` → `routing_changed`; every other routing writer keeps it). Audit `hosting.pre_deploy_changed` with before/after (Activity: "Changed the pre-deploy command").
- **Who runs it**: only releases (environments, rollbacks, gradual rollouts). Pull request and branch previews, folder uploads and release addresses never receive it (`preDeployFor`), because they get no secrets and a migration must not run from a preview. The desired state sends `preDeploy: { command, timeoutSeconds }` only with the release about to start (`next`), read from the app's current setting.
- **Agent 0.22.0** (`runPreDeploy` in `deploy/hosting/agent.mjs`): after the build or image download and the "starting" report, it runs `sh -c <command>` once in a throwaway container of the new image with the same variables, secrets, private network and per-copy limits as the app, writes its output to the deploy log as app output, and removes it. Exit 0 continues (then a cancel check); another exit code, a start failure or the time limit fails the deploy with `pre-deploy command failed (exit code N)` / `ran past N minutes` / `could not start: …`, and the live version keeps serving. What the command changed before it stopped stays changed. A server restart during it retries the release, so the command runs again; it must be safe to repeat. Verified on real Docker (pass, failure with output, time limit, no containers left behind).
- **Failure explanation** (`hostingFailure.ts`): new stage `pre_deploy` ("Failed in the pre-deploy command") with causes `pre_deploy_failed` and `pre_deploy_timeout`, the command's last error line as evidence and one press to the setting; a variable the command needs (including Prisma's "Environment variable not found: X") is named with one press to add it.
- No migration. Not yet in `v19.json`, the API or the CLI. Demo step `19z32`. Tests in `lib/hosting/__tests__/hostingPreDeploy.test.ts`.

## Persistent disk (December 12, upgrade round BB)

Like Render's persistent disks and Railway's volumes: a folder whose files survive deploys, restarts and rollbacks (uploads, a SQLite database, caches).

- **Setting** (cockpit app → Settings → Persistent disk, owners and admins): one absolute folder (`/data`), plain folder names, up to 120 characters, never the root or a system folder (`/etc`, `/usr`, `/proc` …; `checkMountPath`). An empty path switches it off and keeps the files. Stored in the app's routing JSON as `disk` (`lib/hosting/hostingDisk.ts`, pure; `setDisk` in `hostingRoutingStore.ts`, compare-and-swap → `routing_changed`; every other routing writer keeps it). Audit `hosting.disk_changed` (Activity: "Changed the persistent disk").
- **One copy at a time**: turning it on is refused while an environment runs more than one copy (`disk_needs_one_copy`), has gradual rollouts on (`disk_no_gradual_rollouts`) or one under way (`disk_canary_running`); with a disk, `updateScale` refuses more copies and `setGradualRollout` refuses steps. The desired state caps such releases at one copy and never sends a share of traffic.
- **Where it mounts**: each environment slot gets its own Docker volume `v19-disk-<slot>` (labelled `v19.hosting.disk`), so production and staging never share files. Releases, the pre-deploy command and jobs mount it; pull request and branch previews, folder uploads and release addresses never do (`diskFor`).
- **Agent 0.23.0** (`deploy/hosting/agent.mjs`): checks the volume belongs to the slot and the folder again, creates the volume if needed and mounts it. A deploy stops (not removes) the live copy before the new one starts, so two versions never write at once (a few seconds without service, said in the deploy log); if the new version fails to start or its health check, or the deploy is cancelled, the previous version starts again on the same disk. Reconcile removes the old copy before starting a replacement. Verified on real Docker: files kept from one version to the next, a failing version rolled back to the old one on the same files, volume removal refused while in use and done after.
- **Deleting the files**: a separate action, only with the disk off, typing the app's name (`deleteDiskData`, `disk_still_on` / `disk_confirm_mismatch`, audit `hosting.disk_deleted`). For 7 days the desired state lists `removeDisks`; each server removes the volume once no copy uses it (after the environment's next deploy without the disk). Turning the disk on again withdraws the request.
- The files live on the server's own disk with no size cap of their own (backed up from round BC, below). No migration, no `/api/v1` change. Demo step `19z33`. Tests in `lib/hosting/__tests__/hostingDisk.test.ts`.

## Persistent disk backups (December 12, upgrade round BC)

Like Render's daily disk snapshots: each environment's persistent disk is copied daily and on request, and can be put back.

- **Setting** (cockpit app → Settings → Persistent disk → Edit, owners and admins): daily backups on or off, the UTC hour (0–23) and how many to keep (1–30). Default on at 03:00, keeping 7, also for disks made in round BB. Stored with the disk in the routing JSON as `disk.backups` (`diskBackupsOf`, `validateDisk` keeps the saved settings when the form leaves them out; `disk_backup_hour_invalid`, `disk_backup_keep_invalid`).
- **State**: new model `HostingDiskState` (per server and slot: reported backups, last backup and error, a requested backup, a waiting restore and its outcome), made when the desired state first sends the environment's disk. Pure rules in `lib/hosting/hostingDiskBackups.ts` (`diskBackupToken` reuses the database scheme: `d<YYYYMMDD>` once the hour passed, `m<ms>` for Back up now; `diskRestoreOf` `r<ms>`; `parseDiskReports`, `applyDiskReport`); IO in `hostingDiskBackupStore.ts`. The desired state adds `diskBackups: [{ slot, backup: { token, keep }, restore }]`; the report endpoint takes `disks`.
- **Agent 0.24.0** (`deploy/hosting/agent.mjs`): a throwaway container of the HTTPS proxy's own image (it has `sh` and `tar`, nothing is pulled), no network, the disk read-only, writes `<slot>-<YYYYMMDD-HHMMSS>.tar.gz` to the volume `v19-disk-<slot>-backups` (via `.part`, then renamed) and keeps the newest `keep`. A restore waits for any deploy on the slot, stops the live copies (not jobs), checks the backup reads in full, copies the current files to `…-before-restore.tar.gz`, replaces the disk's files and starts the copies again; a damaged backup or a failed first copy changes nothing. Tokens done are kept in `/data/disk-tokens.json`; the backups on disk are listed every 10 minutes (an unreadable list is not reported as none). A disk with no files yet fails its backup with that reason. Verified on real Docker: no-volume refusal, three backups keeping two, no repeat of a token, restore skipped while a deploy runs, restore with the app stopped and started again (files and owners back, the newer file gone, before-restore copy kept), damaged backup refused with nothing changed, both volumes removed after deletion.
- **Cockpit**: under the disk, each environment shows its last backup (or why there is none), Back up now, and a table of backups with size, time and Restore (confirmed). Ops actions `disk_backup { targetId }` and `disk_restore { targetId, file }` (owners and admins; `disk_off`, `disk_not_on_server_yet`, `backup_not_found`, `restore_in_progress`). Audit `hosting.disk_backup_requested|disk_backup_failed|disk_restore_requested|disk_restored|disk_restore_failed` in Activity.
- **Honest limits**: backups are taken while the app runs (keep a SQLite database's own backup, e.g. from a job) and stay on the same server, so they don't survive losing the server. Deleting the disk's files deletes its backups (`removeDisks` lists both volumes; the state rows go).
- Migration `20261212100000_hosting_disk_backups` must be applied to production with the deploy (without it no backups are sent and the cockpit shows none; deploys and the disk itself keep working). No `/api/v1` change. Demo step `19z34`. Tests in `lib/hosting/__tests__/hostingDiskBackups.test.ts` and `hostingDisk.test.ts`.

## Deploy settings in v19.json (December 12, upgrade round BD)

- **What**: an Automatic build's `v19.json` can set `preDeployCommand` (string, or `null` for none in that commit), `preDeployTimeoutMinutes` (1–30, default 10, only beside a command) and `healthCheckPath` (same path rule as Settings), like Render's blueprint. Rules in `lib/hosting/hostingRepoConfig.ts` (`parseRepoConfig` → `config.deploy`, `deployKeys`, `deployLabelValue` / `deployFromLabel`, `fromFileLabel` now also names "pre-deploy command" and "health check path").
- **How it travels**: `zeroConfig.ts` appends `LABEL v19.deploy="<base64 JSON>"` as the last line of the generated Dockerfile (`withDeployLabel`, also on an app's own Dockerfile found by Automatic mode), so the setting belongs to the exact build: a rollback to that image uses that commit's values.
- **Server**: `readDesiredState` sends `repoConfig: true` only for Automatic builds (`dockerfilePath === AUTO_DOCKERFILE`), so a pulled CI image's own labels never steer a deploy. A rollout report may carry `healthPath` (validated in `parseAgentReport`); the store saves it on the rollout before it finishes, so probes after a restart and failure explanations use the file's path.
- **Agent 0.25.0**: after the build or pull, `withFileSettings` reads the label; a damaged label is ignored as a whole and said in the log. `preDeploy` from the file applies to releases only (previews never run one); `healthCheckPath` replaces the path waited for. The log says "From v19.json in this commit: …".
- **Kept in Settings, said by name**: `disk`, `instances`/`scaling`, `domains` (and `releaseCommand`/`preDeploy`/`healthPath` point at the right key). A disk changes what the server keeps and deleting it can't be undone, so it stays reviewed and audited.
- No migration. Demo step 19z35. Tests in `lib/hosting/__tests__/hostingRepoConfig.test.ts`; the agent's reader was checked against the TypeScript writer, and the label against a real `docker build`.

## Server disk space and a low-space alert (December 12, upgrade round BE)

- **Agent 0.26.0**: `readStorage` asks Docker's `GET /system/df` every 10 minutes (120 s limit) and sends `facts.storage = { at, volumes: [{ name, sizeMb }], imagesMb (LayersSize), imagesUnusedMb (own layers of images no container uses), buildCacheMb (not shared) }`. Only volumes named `v19-disk-…` / `v19-db-…` (and their `-backups`) are listed. An unreadable count keeps the last one, which carries its own time.
- **Rules** (`lib/hosting/hostingStorage.ts`, pure): `parseStorage` (also used by `cleanFacts`), `volumeOwner`, `storageTotals`, `biggestUses`, `slotDiskUsage`, `diskLevel` (low at ≥90% or <2 GB free, ok under 85% with ≥3 GB free, in between keeps the state).
- **Alert**: new kind `disk_low`, rule `diskLow` (on by default, Settings → Alerts). `alertOnServerDisk` runs after each metrics report: one firing alert per app, on its first environment on that server its alerts watch; resolves on every app when the disk is back to ok. Summary names the biggest uses. Nothing is deleted.
- **Cockpit**: the server card lists what uses the disk and when it was counted, with a plain warning when it is low; Needs you's disk item names the biggest uses.
- No migration. Demo step 19z36. Tests in `lib/hosting/__tests__/hostingStorage.test.ts`; the agent's count was checked against real Docker (a 5 MB file in a `v19-disk-…` volume read as 5 MB, a foreign volume left out).

## Background workers (December 12, upgrade round BF)

Apps that serve no web traffic (queue consumers, bots, long-lived schedulers), like Render's background workers.

- **Setting**: `routing.worker = { since, by }` (`lib/hosting/hostingWorker.ts`, pure: `workerOf`, `validateWorker`, `workerJson`, `isWorkerRelease`). Saved by `setWorker` (`hostingRoutingStore.ts`, compare-and-swap on `updatedAt`, audit `hosting.worker_changed`), ops action `worker { on }` (owners and admins). Turning it on is refused while an environment has a custom domain (`worker_has_domains`), pull request previews are on (`worker_previews_on`), branch previews are set (`worker_branch_previews_on`), an environment rolls out gradually (`worker_no_gradual_rollouts`) or a canary runs (`worker_canary_running`). Saving routing rules keeps the setting.
- **While on**: `placeApp` refuses custom domains, `setGradualRollout` and `setBranchPreviews` refuse, pull request and branch preview deliveries are skipped (`worker_no_previews`), folder deploys and release copies are refused (`worker_no_address`).
- **Desired state**: a worker release gets `worker: true`, no domains (not even the server address), empty routing and never a canary share.
- **Agent 0.27.0**: `workerHealthy` waits 15 s, then requires the container to be running with `RestartCount` 0 (a crashing container under `unless-stopped` shows as running between restarts, so the restart count is what catches it; checked against real Docker). The minute probe of a worker slot checks that every copy runs instead of requesting a path. No proxy route is written for a slot without domains.
- **Cockpit**: Settings → Background worker panel; refusals explained in plain words.
- No migration. Demo step 19z37. Tests in `lib/hosting/__tests__/hostingWorker.test.ts`.

## Private networking (December 12, upgrade round BG)

Like Render's private network and Railway's `*.railway.internal`, with environment isolation.

- **Rules** (`lib/hosting/hostingNetwork.ts`, pure): `envNetwork` (`v19-env-<16 hex>`, FNV-1a of the environment id, stable across servers), `PREVIEW_NETWORK` (`v19-previews`), `networkFor(kind, environmentId)`, `privateHost` (`<app slug>.internal`), `privateUrl`, `databaseNetworks`, `serverNetworks`.
- **Desired state**: each rollout view gets `network` and, for releases, `privateHost`; each database gets `networks` (the environments it serves on that server); the response lists the server's `networks`.
- **Agent 0.28.0**: `ensureNetwork` creates a labelled bridge network and connects Caddy and the agent to it (so routing and health checks keep working); app copies join their network with the private name as an alias (`NetworkingConfig`), pre-deploy commands and jobs join without the alias; `V19_PRIVATE_HOST` is set for releases. `syncDbNetworks` connects a database to its environments, removes it from others, and takes it off the old shared `v19-hosting` network once no app container is left there. Every 5 minutes `tendNetworks` re-checks Caddy's and the agent's connections and removes networks no app uses. Without `network` (an older V19) everything stays on `v19-hosting`.
- **Before this round** every container on a server shared `v19-hosting`, so a preview could resolve a production database by name (it still needed the password). Now that path is closed from each environment's next deploy.
- **Checked on real Docker** (the agent's own functions): same-environment app reached `api.internal` across two copies; another environment and a preview could not resolve it or the app's container name; Caddy and the agent reached it; the database was reachable only from its environment and left the shared network once empty; an unused environment network was removed.
- **Cockpit**: Settings → Private network shows the address. Only apps on the same server share a network.
- No migration. Demo step 19z38. Tests in `lib/hosting/__tests__/hostingNetwork.test.ts`.

## Autoscaling (December 12, upgrade round BH)

- **What**: per environment, `HostingTarget.autoscale` `{min, max, cpuPercent, memoryPercent, p95Ms, requestsPerCopy}` (at least one target; memory needs a memory limit; a worker can't use traffic targets; never with a persistent disk). Cockpit Scaling → Autoscaling; ops action `autoscale`, audit `hosting.autoscale_changed`.
- **Rules** (`lib/hosting/hostingAutoscale.ts`, pure): clamp into range first; up when a signal is over target in each of the last 3 minutes, to `ceil(copies × worst ratio)` (at least one more, at most max), 3-minute cooldown; down one copy when every signal stayed under 60% of target for 10 minutes judged with one copy fewer, 10-minute cooldown; minutes without numbers never count as quiet; nothing during a deploy or gradual rollout.
- **Where**: `autoscaleServer` (`hostingAutoscaleStore.ts`) runs in `readDesiredState` when the server checks in (each environment at most once a minute), from `HostingMetricSample.apps` (CPU and memory per environment) and `HostingSlotSample` (requests, p95); it updates `instances` with compare-and-swap and audits `hosting.autoscaled` with the reason. A manual scale stays inside the range. No agent change (the agent already follows `instances`).
- Like Render's autoscaling (CPU/memory) and Heroku's (response time). Not claimed: scale to zero, scaling across servers.
- Migration `20261212110000_hosting_autoscale` must be applied to production with the deploy. Demo step 19z39. Tests in `lib/hosting/__tests__/hostingAutoscale.test.ts`.

## One-off commands (December 12, upgrade round BI)

- **What**: Jobs → "Run a command once" runs a command once in a fresh container of the live version of one environment (its image, variables, network and disk mounts), like Render one-off jobs or `heroku run` without a shell. Not claimed: an interactive shell.
- **Rules** (`lib/hosting/hostingOneOff.ts`, pure): command required, at most 2,000 characters, no null bytes; name `one-off-<id>`; the label is the first line, at most 120 characters.
- **Where**: `requestOneOff` (`hostingOpsStore.ts`, ops action `run_one_off`, members who may deploy) stores a `HostingJobRun` with trigger `one_off` and `command`; refused `nothing_running` without a healthy release and `too_many_one_offs` past 3 waiting per environment. `readDesiredState` sends it as a job request carrying its command; agent 0.29.0 runs it once with the job runner (same timeout and log tail). Audit `hosting.one_off_requested`.
- Migration `20261212120000_hosting_one_off` must be applied to production with the deploy. Demo step 19z40. Tests in `lib/hosting/__tests__/hostingOneOff.test.ts`.

## Backups off the servers (December 12, upgrade round BJ)

Owners and admins add their own S3 bucket (cockpit Hosting → Overview → Backups off the servers, `/api/control/hosting/offsite-backups`). V19 stores no AWS key: it assumes the customer's role with an OIDC token (subject `org:<ws>:hosting-backups`), checks it once on save, and presigns a 15-minute PUT for each newest disk and database backup a server reports (`lib/hosting/hostingOffsite.ts` pure, `hostingOffsiteStore.ts`). Agent 0.30.0 streams the file from Docker's archive endpoint straight to the bucket (https on amazonaws.com only, 5 GB limit); only the newest backup is owed, so switching it on never uploads history. Retries up to 3, then `hosting.offsite_copy_failed`. Migration `20261212130500_hosting_offsite_backups` must be applied to production with the deploy.
