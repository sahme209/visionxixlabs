# V19 on our own server

How V19's own website and API move off Vercel, one reversible step at a time. The full plan,
costs and reasoning: "Moving V19 off Vercel" (Dec 3 2026).

What runs here: `production` and `staging` (the same Docker image as `deploy/self-hosted`, built by
`.github/workflows/v19-server-image.yml`), `cron` (the jobs from `vercel.json`, via
`deploy/self-hosted/cron.mjs`) and `caddy` (HTTPS). The database stays on Neon.

## One-time server setup (Ubuntu 24.04, Arm or x86, 4+ GB memory, US East near Neon)

1. Open ports 22, 80 and 443 (on Oracle, in both the VCN security list and the instance firewall).
2. Install Docker: `curl -fsSL https://get.docker.com | sh`, then add a `deploy` user to the `docker` group.
3. Copy this folder to `/opt/v19`. Create `.env` from `env.example`, and `production.env` /
   `staging.env` from `production.env.example` with the values from
   `vercel env pull --environment=production` (and `preview` for staging).
4. Log in to the registry once: `docker login ghcr.io` (a read-only package token).
5. Point `next.visionxixlabs.com` and `staging.visionxixlabs.com` at the server. Production
   (`visionxixlabs.com`) is NOT touched until the cutover.

## Deploy and roll back

```bash
./deploy.sh staging <commit>      # waits for /api/status; on failure starts the previous image again
./deploy.sh production <commit>
./deploy.sh rollback production   # the image that ran before
./deploy.sh status
```

## Safety rules

- Scheduled jobs run on exactly one host. `V19_CRON_ENABLED` stays `false` here until the DNS
  cutover; at the cutover it becomes `true` here and Vercel's crons are removed in the same step.
- Production DNS changes only with Samir's explicit yes, after 7 clean days of the hidden copy.
- Lower the DNS TTL to 5 minutes a day before the cutover so going back to Vercel takes minutes.
