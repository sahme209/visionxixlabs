#!/bin/sh
# Restore a self-hosted V19 database from a backup made by backup.sh. Runs inside the postgres image.
#
#   DATABASE_URL=postgresql://... sh restore.sh /backups/v19-20261209T101500Z.json
#
# Checks the dump against the SHA-256 in its manifest, then restores into an EMPTY database in one
# transaction (all or nothing). It refuses a database that already has tables: restore into a fresh
# database (or drop and recreate it yourself) so nothing is silently merged or overwritten. The
# integrity guards (triggers that keep audit history immutable) are part of the dump and come back
# after the data. Afterwards start the app as usual: migrate.mjs applies any newer migrations, and
# refuses if the backup came from a newer V19 than the image.
set -eu
: "${DATABASE_URL:?DATABASE_URL is required}"
MANIFEST="${1:?usage: restore.sh <backup manifest .json>}"
DIR=$(dirname "$MANIFEST")
field() { sed -n "s/.*\"$1\":\"\{0,1\}\([^\",}]*\)\"\{0,1\}.*/\1/p" "$MANIFEST"; }

[ "$(field format)" = "v19.backup/1" ] || { echo "Not a V19 backup manifest: $MANIFEST" >&2; exit 2; }
FILE="$DIR/$(field file)"
WANT=$(field sha256)
[ -f "$FILE" ] || { echo "Backup file missing: $FILE" >&2; exit 2; }
GOT=$(sha256sum "$FILE" | cut -d' ' -f1)
[ "$GOT" = "$WANT" ] || { echo "Backup file does not match its manifest (sha256 $GOT, expected $WANT). Not restoring." >&2; exit 3; }

TABLES=$(psql "$DATABASE_URL" -Atqc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
[ "$TABLES" = "0" ] || { echo "The target database already has $TABLES tables. Restore into an empty database." >&2; exit 4; }

pg_restore --dbname="$DATABASE_URL" --no-owner --no-privileges --single-transaction --exit-on-error "$FILE"

COUNT=$(psql "$DATABASE_URL" -Atqc "SELECT count(*) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL" 2>/dev/null || echo 0)
[ "$COUNT" = "$(field migrationCount)" ] || { echo "Restored ledger has $COUNT migrations, manifest says $(field migrationCount)." >&2; exit 5; }
echo "Restored $(field file): $COUNT migrations, head $(field migrationHead)."
