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
and `deploy.sh`, writes the slot's settings from Vercel's production settings (with `NEXTAUTH_URL` for
that slot and scheduled jobs off), and logs in to the registry with that run's token only.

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
- Lower the DNS TTL to 5 minutes a day before the cutover so going back to Vercel takes minutes.
