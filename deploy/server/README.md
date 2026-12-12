# V19 on our own server

How V19's own website and API move off Vercel, one reversible step at a time. The full plan,
costs and reasoning: "Moving V19 off Vercel" (Dec 3 2026).

What runs here: `production` and `staging` (the same Docker image as `deploy/self-hosted`, built by
`.github/workflows/v19-server-image.yml`), `cron` (the jobs from `vercel.json`, via
`deploy/self-hosted/cron.mjs`) and `caddy` (HTTPS). The database stays on Neon.

## One-time server setup (Ubuntu 24.04, Arm or x86, 4+ GB memory, US East near Neon)

1. Create the instance with `cloud-init.yaml` as its cloud-init script, after putting the deploy
   public key in it. It creates the `deploy` user (key only), installs Docker, opens 80 and 443 in the
   instance firewall, adds 2 GB swap, rotating container logs and nightly security updates, and
   prepares `/opt/v19`. On Oracle, also allow 80 and 443 in the VCN security list (the retry workflow
   does this itself). On AWS (Future Startup, us-east-2), run `deploy/aws/create-website-server.sh`
   once in CloudShell instead: it creates a t4g.small (about $18.30 a month with disk and IP), the
   security group, an Elastic IP and a $20/month budget with email alerts, and prints the host and
   known_hosts values from the server's own boot log.
2. Add the repository secrets `V19_SERVER_HOST`, `V19_SERVER_SSH_KEY` (the deploy private key) and
   `V19_SERVER_KNOWN_HOSTS` (`ssh-keyscan <host>`).
3. Point `next.visionxixlabs.com` and `staging.visionxixlabs.com` at the server. Production
   (`visionxixlabs.com`) is NOT touched until the cutover.

The same retry workflow (`.github/workflows/oracle-free-server-retry.yml`) also asks for a second free
machine, `v19-runner` (3 OCPU / 18 GB Arm, 100 GB disk, `deploy/runner/cloud-init.yaml`): the arm64
build runner for V19 Code. The website server (1 OCPU / 6 GB) is always asked for first, and the two
together use exactly Oracle's Always Free allowance (4 OCPU / 24 GB), so neither costs anything. The
workflow prints each machine's address and host keys when it is created, and stops once both exist.

Each service has a memory cap (production 2 GB, staging 1.25 GB, cron and Caddy 256 MB) so it can share
the 6 GB free machine with V19 Code without starving production, and each deploy removes images that no
stage runs or can roll back to.

Nothing else is copied by hand: every V19 deploy sends the commit's `docker-compose.yml`, `Caddyfile`
and `deploy.sh`, writes the slot's settings (with `NEXTAUTH_URL` for that slot and scheduled jobs off),
and logs in to the registry with that run's token only.

## Where the settings come from (leaving Vercel)

The repository variable `V19_SERVER_SETTINGS_SOURCE` picks the source of the app's settings:

| Value | Settings used | What else happens |
|---|---|---|
| `vercel` (default) | Vercel's production settings, as before | nothing |
| `compare` | still Vercel's | the run summary lists settings **missing in V19**, **only in V19** and with a **different value** (names only) |
| `v19` | the V19 environment's own settings: its configuration variables, and V19 Secrets for any variable set to `secret://v19/<name>` | V19 records which secret version each release received |

Moving over: in cockpit, give each setting a home (plain values as workspace configuration variables,
credentials in **Secrets** with the variable pointing at `secret://v19/<name>`; per-environment overrides
on `server-staging`, `server-preview` and `server-production`). Create an API key with `pipeline:read`
and `secrets:read` and store it as the repository secret `V19_SERVER_SETTINGS_KEY`. Set the variable to
`compare` and release until the summary says V19 holds every setting with the same value, then switch to
`v19`. After that the server needs nothing from Vercel.

`v19` never deploys half a configuration: a missing secret, a value V19 withholds as credential-like, a
conflict between variable sets or an empty environment stops the release. Because V19 is the website
this server runs, a release that can't reach V19 at all keeps the settings the slot already has (with a
warning) instead of failing; the first release of a slot still needs V19 to answer.

## Releasing through V19 (the normal way)

Releases start from the V19 desktop app, like V19's own desktop releases: **Deployments → Deploy**,
repository `sahme209/visionxixlabs`, source = a commit on `main`. V19 applies the environment's rules
and starts `.github/workflows/v19-server-release.yml`.

| V19 environment | What it does |
|---|---|
| `server-image` | Builds the commit's image (Arm + x86) on GitHub's free runners and publishes it. Deploys nothing. |
| `server-staging` | Builds the image if it isn't published yet, then runs it as staging on the server. |
| `server-production` | Runs the image staging already runs. Never rebuilds; refuses an image whose digest differs from the one V19 sent. Until the DNS cutover this is the hidden copy at `next.visionxixlabs.com`. |
| `server-preview` | Same production slot and the same rules as `server-production`, without its second approver, for the hidden copy only. Refuses once the slot could be live: `V19_SERVER_CRON_ENABLED` is `true`, or `visionxixlabs.com` (variable `V19_SERVER_LIVE_DOMAIN`) resolves to the server or can't be resolved. After the cutover only `server-production` deploys there. |

All four point at the workflow target `v19-server-release.yml`. Give `server-production` V19's
pre-deploy approval. The workflow reaches the server over SSH with the repository secrets
`V19_SERVER_HOST`, `V19_SERVER_SSH_KEY` (the `deploy` user's key) and `V19_SERVER_KNOWN_HOSTS`;
until they exist the deploy environments refuse and `server-image` still works.

**Build machines.** Builds run on GitHub's free runners while the repository is public ($0). The
repository variables `V19_RUNNER_ARM64` and `V19_RUNNER_AMD64` switch each architecture to a
self-hosted runner label with no workflow change. The last step is V19's own runner agent, with no
GitHub Actions in the path (same plan as the desktop release, step 2).

## Deploy and roll back by hand (fallback)

```bash
./deploy.sh staging <commit>      # waits for /api/status; on failure starts the previous image again
./deploy.sh production <commit>
./deploy.sh rollback production   # the image that ran before
./deploy.sh current staging         # the commit staging runs
./deploy.sh status
```

A third argument `sha256:...` makes `deploy.sh` refuse any image with a different digest.

## Safety rules

- Scheduled jobs run on exactly one host. `V19_CRON_ENABLED` stays `false` here until the DNS
  cutover; at the cutover it becomes `true` here and Vercel's crons are removed in the same step.
- Production DNS changes only with Samir's explicit yes, after 7 clean days of the hidden copy.
- The web addresses each slot answers on are the repository variables `V19_SERVER_PRODUCTION_HOSTS`
  and `V19_SERVER_STAGING_HOSTS` (defaults `next.` and `staging.`); every release writes them to the
  server's `.env` and restarts Caddy only when they changed. `V19_SERVER_REDIRECT_HOSTS` (empty by
  default) lists addresses that answer a 308 to the first production host (`www.` → apex, as Vercel
  does), written to `sites/redirects.caddy`. The whole switch is in [CUTOVER.md](CUTOVER.md).
- Lower the DNS TTL to 5 minutes a day before the cutover so going back to Vercel takes minutes.

## V19 AI on this server (our own model, $0)

The cockpit's "Ask V19 AI" helper and V19 Support use V19's own model when `V19_AI_URL` is set, and
fall back to docs answers otherwise. To run it here (needs about 3.5 GB free memory, so the Oracle VM,
not the 2 GB AWS website box):

1. Add `COMPOSE_PROFILES=v19-ai` to `.env`, then `docker compose up -d v19-ai v19-ai-pull`
   (the pull runs once: it downloads `hf.co/visionxixlabs19/v19-ai-4b-gguf:Q4_K_M` and names it `v19-ai`).
2. Set `V19_AI_URL=http://v19-ai:11434` in `production.env` (and `staging.env`), then redeploy.
3. Check: `docker compose exec production node -e "fetch('http://v19-ai:11434/api/tags').then(r=>r.text()).then(console.log)"`
   lists `v19-ai:latest`.

It has no public port; only the app containers reach it. Pin `V19_AI_OLLAMA_IMAGE` to the tested
version once installed.
