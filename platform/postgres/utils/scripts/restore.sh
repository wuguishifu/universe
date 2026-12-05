#!/usr/bin/env bash
# Restores a backup made by backup.sh into a fresh Postgres server.
#
#   PGHOST=... PGUSER=... PGPASSWORD=... restore.sh <backup-dir>
#
# Roles come first, then each database. A database the server already has (such as the one its
# image creates on first start) is restored into as long as it holds no tables; one it lacks is
# created with its original owner and settings. Any database that already holds tables stops the
# restore before anything is written, so pointing this at the old server by mistake does nothing.
# Afterwards it analyzes every database and compares row counts with the backup's.
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$(dirname "$0")/lib.sh"

[ $# -eq 1 ] || die "usage: restore.sh <backup-dir>"
[ -f "$1/databases.txt" ] && [ -f "$1/globals.sql" ] || die "$1 isn't a backup made by backup.sh"
PG_WORKDIR=$(cd "$1" && pwd)

require_connection_env

major=$(server_major)
image=$(client_image "$major")
source_major=$(cat "$PG_WORKDIR/server-version.txt")
[ "$major" -ge "$source_major" ] ||
  die "the backup is from Postgres $source_major but the target runs $major; restore into $source_major or newer"

sql_literal() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/''/g")"
}

# Check every database before touching anything.
existing=""
while IFS= read -r db; do
  [ -f "$PG_WORKDIR/dumps/$db.dump" ] || die "missing dumps/$db.dump"
  found=$(psql_value "$image" postgres "select 1 from pg_database where datname = $(sql_literal "$db")")
  if [ "$found" = "1" ]; then
    tables=$(psql_value "$image" "$db" "select count(*) from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema')
        and n.nspname not like 'pg_toast%'")
    [ "$tables" = "0" ] ||
      die "database '$db' on $PGHOST already has $tables table(s); restore only into a fresh server"
    existing="$existing $db "
  fi
done <"$PG_WORKDIR/databases.txt"

echo "Restoring $PG_WORKDIR"
echo "     into $PGUSER@$PGHOST:${PGPORT:-5432} (Postgres $major) with $image"
echo "databases: $(tr '\n' ' ' <"$PG_WORKDIR/databases.txt")"
if [ -t 0 ]; then
  printf "Type 'restore' to continue: "
  read -r answer
  [ "$answer" = "restore" ] || die "cancelled"
fi

# The server already has the role we connect as, and CREATE ROLE would fail for it. Its ALTER ROLE
# still runs, which carries over its attributes and password hash.
echo "- roles"
me=$(psql_value "$image" postgres "select quote_ident(current_user)")
grep -vxF "CREATE ROLE $me;" "$PG_WORKDIR/globals.sql" >"$PG_WORKDIR/globals.restore.sql"
pg_run "$image" psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname postgres \
  --file /backup/globals.restore.sql >/dev/null

while IFS= read -r db; do
  echo "- $db"
  case "$existing" in
    *" $db "*)
      pg_run "$image" pg_restore --exit-on-error --dbname "$db" "/backup/dumps/$db.dump"
      ;;
    *)
      pg_run "$image" pg_restore --exit-on-error --create --dbname postgres "/backup/dumps/$db.dump"
      ;;
  esac
done <"$PG_WORKDIR/databases.txt"

# pg_restore doesn't carry planner statistics over.
echo "- analyze"
pg_run "$image" vacuumdb --all --analyze-only --quiet

echo
mismatched=0
while IFS= read -r db; do
  if row_counts "$image" "$db" | diff -u "$PG_WORKDIR/counts/$db.tsv" - >"$PG_WORKDIR/counts/$db.diff"; then
    rm "$PG_WORKDIR/counts/$db.diff"
    echo "ok        $db ($(wc -l <"$PG_WORKDIR/counts/$db.tsv" | tr -d ' ') tables, row counts match)"
  else
    mismatched=1
    echo "MISMATCH  $db: see counts/$db.diff"
  fi
done <"$PG_WORKDIR/databases.txt"

[ "$mismatched" = 0 ] || die "row counts differ from the backup's"
echo
echo "Restore complete."
