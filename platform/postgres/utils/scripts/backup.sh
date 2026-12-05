#!/usr/bin/env bash
# Backs up a whole Postgres server: roles (with their password hashes) and every database.
#
#   PGHOST=... PGUSER=... PGPASSWORD=... backup.sh [out-dir]
#
# out-dir defaults to tmp/postgres-backups/<timestamp> and must be empty. It ends up with:
#   globals.sql          roles and role memberships (pg_dumpall --globals-only)
#   databases.txt        the databases that were dumped, one per line
#   dumps/<db>.dump      each database in pg_dump's custom format
#   counts/<db>.tsv      exact row counts per table, which restore.sh checks against
#   server-version.txt   the source server's major version
#
# Stop the services that write to the database first, or the row counts won't match the dumps.
set -euo pipefail
umask 077 # the backup holds password hashes
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$(dirname "$0")/lib.sh"

require_connection_env

out=${1:-tmp/postgres-backups/$(date +%Y%m%d-%H%M%S)}
mkdir -p "$out"
[ -z "$(ls -A "$out")" ] || die "$out is not empty"
PG_WORKDIR=$(cd "$out" && pwd)
mkdir -p "$PG_WORKDIR/dumps" "$PG_WORKDIR/counts"

major=$(server_major)
image=$(client_image "$major")
echo "Backing up $PGUSER@$PGHOST:${PGPORT:-5432} (Postgres $major) with $image into $PG_WORKDIR"
echo "$major" >"$PG_WORKDIR/server-version.txt"

echo "- roles"
pg_run "$image" pg_dumpall --globals-only --database postgres --file /backup/globals.sql

psql_value "$image" postgres \
  "select datname from pg_database where datallowconn and not datistemplate order by 1" \
  >"$PG_WORKDIR/databases.txt"

while IFS= read -r db; do
  case "$db" in */* | .*) die "can't back up database '$db': its name isn't a safe file name" ;; esac
  echo "- $db"
  row_counts "$image" "$db" >"$PG_WORKDIR/counts/$db.tsv"
  pg_run "$image" pg_dump --format custom --dbname "$db" --file "/backup/dumps/$db.dump"
  # Reading the archive's table of contents proves the file is complete and readable.
  pg_run "$image" pg_restore --list "/backup/dumps/$db.dump" >/dev/null
done <"$PG_WORKDIR/databases.txt"

echo
echo "Backed up $(wc -l <"$PG_WORKDIR/databases.txt" | tr -d ' ') database(s):"
du -sh "$PG_WORKDIR"/dumps/* | sed 's|  *| |; s|'"$PG_WORKDIR"'/dumps/||'
echo
echo "The backup holds password hashes: keep it out of git and somewhere private."
