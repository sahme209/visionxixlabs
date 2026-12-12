#!/bin/sh
# Copy V19 backups off-site, encrypted, and check each copy can be read back. Runs inside the rclone
# image (docker.io/rclone/rclone) beside the backup folder that backup.sh writes.
#
#   sh offsite.sh            push the newest backup not yet off-site, read it back, write a receipt
#   sh offsite.sh list       list the backups held off-site
#   sh offsite.sh fetch v19-20261212T021700Z
#                            bring one back into V19_BACKUP_DIR (then run restore.sh on its .json)
#
# Storage is any S3-compatible bucket (AWS S3, MinIO, Ceph, Wasabi, Backblaze B2, Cloudflare R2...):
#   V19_OFFSITE_BUCKET, V19_OFFSITE_PREFIX (default v19), V19_OFFSITE_ENDPOINT (empty = AWS),
#   V19_OFFSITE_REGION, V19_OFFSITE_PROVIDER (default Other; AWS, Minio, Ceph...),
#   V19_OFFSITE_ACCESS_KEY_ID / V19_OFFSITE_SECRET_ACCESS_KEY (empty = the pod's own role, env_auth).
# Encryption happens here, before anything leaves the machine: rclone crypt (XSalsa20-Poly1305 for
# content, file names encrypted too) with V19_OFFSITE_PASSPHRASE. The bucket never sees a readable
# byte or name. Lose the passphrase and the copies cannot be read by anyone, V19 included.
#
# A copy only counts once it has been read back through the decryption and its SHA-256 matches the
# manifest. Only then is <name>.offsite.json written next to the backup; the metrics endpoint reads it.
# Off-site copies older than V19_OFFSITE_KEEP_DAYS (default 35) are removed after a successful push.
set -eu
: "${V19_OFFSITE_BUCKET:?V19_OFFSITE_BUCKET is required}"
: "${V19_OFFSITE_PASSPHRASE:?V19_OFFSITE_PASSPHRASE is required}"
DIR="${V19_BACKUP_DIR:-/backups}"
PREFIX="${V19_OFFSITE_PREFIX:-v19}"
KEEP_DAYS="${V19_OFFSITE_KEEP_DAYS:-35}"
export HOME="${HOME:-/tmp}" RCLONE_CONFIG=/dev/null RCLONE_CACHE_DIR=/tmp/rclone-cache

export RCLONE_CONFIG_STORE_TYPE=s3
export RCLONE_CONFIG_STORE_PROVIDER="${V19_OFFSITE_PROVIDER:-Other}"
export RCLONE_CONFIG_STORE_REGION="${V19_OFFSITE_REGION:-us-east-1}"
[ -n "${V19_OFFSITE_ENDPOINT:-}" ] && export RCLONE_CONFIG_STORE_ENDPOINT="$V19_OFFSITE_ENDPOINT"
if [ -n "${V19_OFFSITE_ACCESS_KEY_ID:-}" ]; then
  export RCLONE_CONFIG_STORE_ACCESS_KEY_ID="$V19_OFFSITE_ACCESS_KEY_ID"
  export RCLONE_CONFIG_STORE_SECRET_ACCESS_KEY="${V19_OFFSITE_SECRET_ACCESS_KEY:?V19_OFFSITE_SECRET_ACCESS_KEY is required with an access key id}"
else
  export RCLONE_CONFIG_STORE_ENV_AUTH=true
fi
export RCLONE_CONFIG_STORE_NO_CHECK_BUCKET=true
export RCLONE_CONFIG_SEALED_TYPE=crypt
export RCLONE_CONFIG_SEALED_REMOTE="store:$V19_OFFSITE_BUCKET/$PREFIX"
RCLONE_CONFIG_SEALED_PASSWORD=$(rclone obscure "$V19_OFFSITE_PASSPHRASE")
RCLONE_CONFIG_SEALED_PASSWORD2=$(rclone obscure "v19-offsite-salt:$V19_OFFSITE_PASSPHRASE")
export RCLONE_CONFIG_SEALED_PASSWORD RCLONE_CONFIG_SEALED_PASSWORD2

field() { sed -n "s/.*\"$2\":\"\([^\"]*\)\".*/\1/p" "$1"; }
valid_name() { echo "$1" | grep -Eq '^v19-[0-9]{8}T[0-9]{6}Z$'; }

case "${1:-push}" in
  list)
    rclone lsf sealed: | grep -E '^v19-[0-9]{8}T[0-9]{6}Z\.json$' | sed 's/\.json$//' | sort
    ;;
  fetch)
    NAME="${2:?name of the backup to fetch, e.g. v19-20261212T021700Z}"
    valid_name "$NAME" || { echo "Not a backup name: $NAME" >&2; exit 2; }
    rclone copyto "sealed:$NAME.json" "$DIR/.$NAME.json.partial"
    rclone copyto "sealed:$NAME.dump" "$DIR/.$NAME.dump.partial"
    WANT=$(field "$DIR/.$NAME.json.partial" sha256)
    GOT=$(sha256sum "$DIR/.$NAME.dump.partial" | cut -d' ' -f1)
    if [ -z "$WANT" ] || [ "$WANT" != "$GOT" ]; then
      rm -f "$DIR/.$NAME.json.partial" "$DIR/.$NAME.dump.partial"
      echo "Fetched copy of $NAME does not match its manifest; nothing kept" >&2; exit 1
    fi
    mv "$DIR/.$NAME.dump.partial" "$DIR/$NAME.dump"
    mv "$DIR/.$NAME.json.partial" "$DIR/$NAME.json"
    echo "Fetched $NAME (sha256 $GOT). Restore with: sh restore.sh $DIR/$NAME.json"
    ;;
  push)
    NEWEST=$(ls -1 "$DIR" | grep -E '^v19-[0-9]{8}T[0-9]{6}Z\.json$' | sort | tail -1 || true)
    [ -n "$NEWEST" ] || { echo "No backup to copy off-site in $DIR" >&2; exit 1; }
    NAME="${NEWEST%.json}"
    if [ -f "$DIR/$NAME.offsite.json" ]; then echo "Already off-site: $NAME"; exit 0; fi
    WANT=$(field "$DIR/$NEWEST" sha256)
    [ -n "$WANT" ] || { echo "Manifest $NEWEST has no sha256" >&2; exit 1; }
    LOCAL=$(sha256sum "$DIR/$NAME.dump" | cut -d' ' -f1)
    [ "$LOCAL" = "$WANT" ] || { echo "Local backup $NAME does not match its manifest; not copied" >&2; exit 1; }
    rclone copyto "$DIR/$NAME.dump" "sealed:$NAME.dump"
    rclone copyto "$DIR/$NEWEST" "sealed:$NAME.json"
    # Read it back through the decryption: what counts is what can come back, not what was sent.
    BACK=$(rclone cat "sealed:$NAME.dump" | sha256sum | cut -d' ' -f1)
    if [ "$BACK" != "$WANT" ]; then echo "Off-site copy of $NAME reads back wrong ($BACK); not counted" >&2; exit 1; fi
    rclone cat "sealed:$NAME.json" | cmp -s - "$DIR/$NEWEST" || { echo "Off-site manifest of $NAME reads back wrong; not counted" >&2; exit 1; }
    cat > "$DIR/.$NAME.offsite.partial" <<JSON
{"format":"v19.offsite/1","file":"$NAME.dump","sha256":"$WANT","verifiedAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","bucket":"$V19_OFFSITE_BUCKET","prefix":"$PREFIX","encrypted":"rclone-crypt"}
JSON
    mv "$DIR/.$NAME.offsite.partial" "$DIR/$NAME.offsite.json"
    echo "Off-site and read back: $NAME (sha256 $WANT)"
    rclone delete sealed: --min-age "${KEEP_DAYS}d" --include 'v19-*' && echo "Removed off-site copies older than $KEEP_DAYS days"
    # Receipts of backups backup.sh has since removed.
    for r in $(ls -1 "$DIR" | grep -E '^v19-[0-9]{8}T[0-9]{6}Z\.offsite\.json$' || true); do
      [ -f "$DIR/${r%.offsite.json}.json" ] || rm -f "$DIR/$r"
    done
    ;;
  *)
    echo "Usage: offsite.sh [push|list|fetch <name>]" >&2; exit 2 ;;
esac
