#!/bin/sh
# Back up a self-hosted V19 database. Runs inside the postgres image (it has pg_dump and sha256sum).
#
#   DATABASE_URL=postgresql://... V19_BACKUP_DIR=/backups sh backup.sh
#
# Writes v19-<UTC stamp>.dump (pg_dump custom format, compressed) and v19-<stamp>.json, the manifest:
# SHA-256 of the dump, its size, the migration head and count (the exact schema state), the server
# version. migrate.mjs reads the newest manifest before an upgrade and refuses to migrate unless it is
# intact, recent and of this exact database state. Keeps the newest V19_BACKUP_KEEP (default 14).
# The dump is written to a temporary name and renamed only once complete, so a crash never leaves a
# half-written backup that looks finished.
set -eu
: "${DATABASE_URL:?DATABASE_URL is required}"
DIR="${V19_BACKUP_DIR:-/backups}"
KEEP="${V19_BACKUP_KEEP:-14}"
mkdir -p "$DIR"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
NAME="v19-$STAMP"
TMP="$DIR/.$NAME.dump.partial"
trap 'rm -f "$TMP"' EXIT

# The schema state this backup is of. A database without the ledger yet (empty) is recorded as such.
LEDGER=$(psql "$DATABASE_URL" -Atqc "SELECT to_regclass('public.\"_prisma_migrations\"') IS NOT NULL")
if [ "$LEDGER" = "t" ]; then
  HEAD=$(psql "$DATABASE_URL" -Atqc "SELECT coalesce(max(migration_name),'') FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")
  COUNT=$(psql "$DATABASE_URL" -Atqc "SELECT count(*) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")
else
  HEAD=""; COUNT=0
fi
SERVER=$(psql "$DATABASE_URL" -Atqc "SHOW server_version")

pg_dump "$DATABASE_URL" --format=custom --compress=6 --no-owner --no-privileges --file="$TMP"
pg_restore --list "$TMP" > /dev/null   # the archive must be readable before it counts as a backup
SHA=$(sha256sum "$TMP" | cut -d' ' -f1)
SIZE=$(wc -c < "$TMP" | tr -d ' ')
mv "$TMP" "$DIR/$NAME.dump"
trap - EXIT

cat > "$DIR/.$NAME.json.partial" <<JSON
{"format":"v19.backup/1","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","file":"$NAME.dump","sha256":"$SHA","bytes":$SIZE,"migrationHead":"$HEAD","migrationCount":$COUNT,"postgresVersion":"$SERVER"}
JSON
mv "$DIR/.$NAME.json.partial" "$DIR/$NAME.json"
echo "Backup written: $DIR/$NAME.dump ($SIZE bytes, $COUNT migrations, sha256 $SHA)"

# Retention: newest $KEEP backups stay.
ls -1 "$DIR" | grep -E '^v19-[0-9]{8}T[0-9]{6}Z\.json$' | sort -r | tail -n +$((KEEP + 1)) | while read -r old; do
  rm -f "$DIR/$old" "$DIR/${old%.json}.dump"
  echo "Removed old backup ${old%.json}"
done
