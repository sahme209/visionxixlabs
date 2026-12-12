# Self-hosted V19 — your own servers, your own network

Last reviewed: 2026-12-09

The V19 service (web app and API, cockpit, the desktop app's server, scheduled jobs) can run inside a
customer's network. Two packages, one image:

| Package | For | Where |
| --- | --- | --- |
| Docker Compose kit | One server, trials, small teams | `deploy/self-hosted/` |
| Helm chart | Kubernetes, production, several replicas | `deploy/helm/v19/` |

Both use the image built from `deploy/self-hosted/Dockerfile` (the same image V19's own server runs).
PostgreSQL 15 or later is the only dependency. Point the desktop app at it with the `serverUrl` managed
setting (`/docs/enterprise-deployment#settings`).

## Upgrades without downtime, and without surprises

A rolling upgrade means the old version keeps serving while the new version's database migrations run.
That is only safe when the migrations add and never remove. V19 checks it instead of hoping:

- **Upgrade plan before anything changes** (`deploy/self-hosted/migrationSafety.mjs`, pure). Every pending
  migration's SQL is read and classed: *online* (new tables, nullable columns, columns with a default,
  concurrent indexes), *locking* (an index without `CONCURRENTLY`, a checked constraint on an existing
  table: allowed, named in the plan) or *breaking* (drop or rename a table or column, change a column type,
  make a column required, add a required column with no default, truncate, delete). Indexes and columns on
  tables made in the same migration are online. `node deploy/self-hosted/migrate.mjs --plan` prints it.
- **Rolling mode (default) refuses breaking migrations**, naming the statement. Such a release goes through
  maintenance mode (`V19_UPGRADE_MODE=maintenance`: the app is stopped, and migrate refuses while any
  other client is connected), or an operator lists the exact migration in
  `V19_ALLOW_BREAKING_MIGRATIONS` after checking it.
- **No downgrades.** A database with migrations the image doesn't have came from a newer V19; migrate
  refuses and says to run the newer image or restore the backup from before that upgrade.
- **A failed migration stops everything**: an unfinished ledger entry is refused with what to do.
- **Backup required first.** With `V19_BACKUP_DIR` set (compose and chart set it), the newest backup must be
  readable, under 2 hours old (`V19_BACKUP_MAX_AGE_MINUTES`), match its SHA-256 and be of exactly the
  database state being upgraded (migration head and count). `V19_REQUIRE_BACKUP=false` accepts the risk.
- **New versions never serve early.** In Kubernetes, migrations run in a Job named per release revision
  (plain manifests, so it works with `helm`, `kubectl apply`, Argo CD and Flux alike); each new app pod
  first waits (`migrate.mjs --wait`) until its own migrations are applied. Readiness
  (`/api/self-hosted/health?probe=ready`) fails while this version's migrations are missing, but **stays
  ready when the database is newer** (the old pods during the rollout), which is what keeps the rollout
  without downtime. `maxUnavailable: 0`, a disruption budget, a 10-second drain before stop.

## Backups you can restore

`backup.sh` / `restore.sh` (run in the `postgres` image, which has the matching tools):

- `pg_dump` custom format, written under a temporary name and renamed only when complete and readable
  (`pg_restore --list`), plus a manifest `v19-<UTC stamp>.json`: SHA-256, size, migration head and count,
  server version. Keeps the newest 14 (`V19_BACKUP_KEEP`).
- Compose: a backup before every `up` (so before every upgrade) and one every 24 hours. Chart: a nightly
  CronJob into a kept volume (`helm.sh/resource-policy: keep`) plus the one before every migrate Job.
- Restore checks the SHA-256, refuses a database that already has tables, restores in one transaction
  and checks the restored ledger count against the manifest. The audit history guards (immutable-row
  triggers) come back with the data.
- With a managed database keep its point-in-time recovery on too; these dumps are the portable copy.

### Encrypted off-site copies

`offsite.sh` (in the `rclone/rclone` image) copies each backup to any S3-compatible bucket (AWS S3, MinIO,
Ceph, Wasabi, Backblaze B2, Cloudflare R2). Off by default.

- Encrypted before it leaves the machine (rclone crypt, XSalsa20-Poly1305; file names encrypted too) with
  `V19_OFFSITE_PASSPHRASE`. The bucket never holds a readable byte or name. Lose the passphrase and nobody,
  V19 included, can read the copies.
- A copy counts only after it is read back through the decryption and its SHA-256 matches the backup's
  manifest; then `v19-<stamp>.offsite.json` is written next to it. Copies older than
  `V19_OFFSITE_KEEP_DAYS` (default 35) are removed after a successful copy.
- `offsite.sh list` lists what is held; `offsite.sh fetch <name>` brings one back, refusing a copy that
  doesn't match its manifest, and `restore.sh` restores it as usual.
- Chart: `backup.offsite.enabled` with `existingSecret` (passphrase and, unless the pod has its own cloud
  role, the bucket keys) and `bucket`; the nightly job backs up first, then copies, and fails unless the copy
  read back. `V19BackupStale` reads the job's last success from kube-state-metrics, so with off-site on it
  also fires when no copy reached the bucket. Compose: `docker compose --profile offsite up -d` (every 15
  minutes it copies the newest backup not yet off-site). `/api/self-hosted/metrics` reports
  `v19_backup_offsite_last_success_timestamp_seconds` where the server can see the backup folder (Compose).

## Air-gapped

- `deploy/self-hosted/airgap/bundle.sh <image>` (connected side): saves every image (a digest-pinned image
  travels under a tag naming its digest), the compose kit and the chart into one tar with `images.txt`
  (reference and content ID) and `SHA256SUMS`.
- `load.sh` (offline side): checks every file against `SHA256SUMS` before loading anything, checks each
  loaded image's content ID, and with `--registry host:port` pushes to your registry; then
  `helm install ... --set global.imageRegistry=host:port` (the chart swaps the registry part of every image).
- **Egress lock**: `V19_EGRESS=locked` makes the server refuse every outgoing `fetch` except loopback,
  cluster services (`*.svc`, `*.svc.cluster.local`) and `V19_EGRESS_ALLOW` (exact hosts or `*.suffix`).
  An unknown value locks. Refusals are counted per host and shown to operators on the health endpoint.
  It covers `fetch` only; database connections and direct `http`/`https` module use are not seen there,
  so the network layer stays the hard boundary: the chart's NetworkPolicy (DNS, the database, V19's own
  pods and listed CIDRs) and the compose overlay's `internal: true` network with no route out.
- What stops working offline, by design: connectors to outside services, cloud AI providers, Stripe,
  email delivery. Local AI through your own model server (`AXIOM_OFFLINE_MODE`, Ollama/vLLM) keeps working.

## Locked down

Fixed user 10019 (non-root), read-only root filesystem (writes only to `/tmp` and `/app/.next/cache`),
no capabilities, no privilege escalation, seccomp `RuntimeDefault`, no service-account token. The cron
runner is one pod with `Recreate` so jobs never run twice. The bundled PostgreSQL (trials only) uses
verified TLS with a CA the chart makes once and keeps; the app trusts only that CA.

## Health

`GET /api/self-hosted/health?probe=live|ready`. Unauthenticated: the verdict only. With
`Authorization: Bearer $CRON_SECRET`: version, migration counts (applied, in image, pending, newer than
image, head) and the egress lock with its refusals.

## Metrics and alerts

With `metrics.enabled` (env `V19_METRICS=on`) the server answers `GET /api/self-hosted/metrics` in the
Prometheus text format, behind `Authorization: Bearer` with `V19_METRICS_TOKEN` (else `CRON_SECRET`); off,
it answers 404. Families: `v19_build_info`, `v19_up`, `v19_ready`, process memory and uptime,
`v19_database_up` and latency, migrations applied/pending/newer than the image, `v19_egress_locked` and
`v19_egress_refused_total`, and the newest backup's time and size from `V19_BACKUP_DIR`. Anything the
server could not read is left out, never written as 0, so an "absent" alert catches it.
`metrics.serviceMonitor.enabled` adds a Prometheus Operator ServiceMonitor; `metrics.rules.enabled` adds a
PrometheusRule (not ready, database down, migrations pending, no backup in `backupMaxAgeHours`, egress
refusals). Code: `lib/selfHosted/metrics.ts` (pure), `app/api/self-hosted/metrics/route.ts`.

## OpenShift

`openshift.enabled` leaves `runAsUser`, `runAsGroup` and `fsGroup` unset so the restricted-v2 SCC assigns
them (the image needs no fixed user: only `/tmp` and the Next cache are written, both empty volumes);
`openshift.route.enabled` adds a Route (edge TLS by default). CI renders this; it has not run on a real
OpenShift cluster yet.

## Compared with Harness and Octopus

Read from their public documentation on 2026-12-09; they may differ by version.

| | V19 | Harness Self-Managed (SMP) | Octopus Server (self-hosted) |
| --- | --- | --- | --- |
| Install | One image + PostgreSQL; Compose or Helm | Helm, many services; air-gap needs ~150 GB free disk, amd64 images | Windows/Linux server + SQL Server |
| Air-gapped bundle | One tar, checksummed, image IDs checked on load | Per-module bundles; 0.41+ needs a signed manifest from Harness Support whose URLs expire | Offline install supported |
| App-level egress lock | Yes (`V19_EGRESS=locked`), plus NetworkPolicy | Network-level only | Network-level only |
| Upgrade downtime | None for online migrations; breaking ones refused unless maintenance | Per release notes | "Downtime will occur", usually 1–30 minutes; all HA nodes stopped |
| Checks a migration won't break the running version | Yes, statement by statement | No public equivalent found | No |
| Backup required and verified before migrating | Yes (checksum, age, exact schema state) | Velero namespace backups, recommended separately | Recommended, not enforced |
| Downgrade protection | Refused, with what to do | — | Minor upgrades: restore the database to roll back |
| Restore | One transaction into an empty DB, checksum and ledger checked | Velero restore of the namespace (needs CSI snapshots) | Restore SQL Server + master key |

Sources: developer.harness.io self-managed install, air-gapped install and backup/restore pages;
octopus.com/docs/administration/upgrading and the self-hosted high-availability guide.

## What is tested, and what is not yet

- Tested in the automated suite: the migration classifier (including every real V19 migration), upgrade
  plans, the backup check, the egress lock and readiness rules (`lib/selfHosted/__tests__`).
- Tested against a real PostgreSQL 17 (by hand while building, and in CI `.github/workflows/self-hosted.yml`):
  fresh install, breaking migration refused, missing and tampered backup refused, downgrade refused,
  maintenance mode refused while connected, backup → restore into an empty database with audit guards intact.
- CI also runs the compose kit end to end, the air-gapped bundle loaded and run on a network with no
  route out, and the chart on a kind cluster: install with the bundled TLS PostgreSQL, a Helm upgrade with
  a load generator calling the service every 0.2 s (must see zero failures), the scheduled backup and a
  restore inside the cluster, the egress lock and the NetworkPolicy.
- CI copies a backup off-site to a local S3 server (rclone serve s3), checks the bucket holds no readable name or dump, checks a wrong
  passphrase brings nothing back, deletes the local copy, fetches it and restores it.
- Not yet: a real customer installation, a managed database (RDS/Cloud SQL/Azure) with its CA through
  `NODE_EXTRA_CA_CERTS` and `V19_DATABASE_CA_FILE`, an upgrade between two real V19 versions with a schema
  change on a large database, multi-node clusters, a real OpenShift cluster (the chart's OpenShift settings are only rendered in CI),
  the metrics scraped by a real Prometheus, off-site copies to a real cloud bucket (only a local S3 server in CI). Database high
  availability is the customer's PostgreSQL (managed service or an operator); the chart does not make one.

## Keep in sync

`/docs/enterprise-deployment#self-hosted`, demo step `8p` and `lib/selfHosted/__tests__` (plus
`lib/__tests__/selfHostedMigrate.test.ts`, `selfHostedCron.test.ts`). The chart's `files/backup.sh` and
`files/restore.sh` must equal `deploy/self-hosted/` (a test checks).
