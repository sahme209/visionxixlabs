# V19 self-hosted (Docker Compose)

One server. Full guide: `docs/product/self-hosted.md`. Kubernetes: `deploy/helm/v19`.

```sh
cp .env.example .env        # fill it in
docker compose up -d --build
```

Every `up` takes a verified backup (`backup.sh`, volume `v19-backups`), then `migrate.mjs` checks the
upgrade (no downgrades, no migration that breaks the running app, backup present and intact), then the
app and the scheduled jobs runner start. Backups also run every 24 hours.

- Upgrade plan only: `docker compose run --rm migrate node deploy/self-hosted/migrate.mjs --plan`
- Breaking release: `docker compose stop app cron` then `V19_UPGRADE_MODE=maintenance docker compose up -d`
- Restore: create an empty database, then
  `docker compose run --rm -e DATABASE_URL=postgresql://v19:PW@127.0.0.1:5432/NEWDB --entrypoint sh backup /scripts/restore.sh /backups/v19-<stamp>.json`
- Air-gapped: `sh airgap/bundle.sh <image>` on a connected machine, `sh load.sh` on the other side, then
  `docker compose -f docker-compose.yml -f docker-compose.airgap.yml up -d`.
- Health: `curl localhost:3000/api/self-hosted/health?probe=ready`
