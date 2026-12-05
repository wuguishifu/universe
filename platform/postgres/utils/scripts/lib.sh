# shellcheck shell=bash
# Shared by backup.sh and restore.sh. Works with the bash 3.2 that ships with macOS.
#
# The Postgres client tools run in Docker, in the official image for the server's major version:
# pg_dump refuses to dump a server newer than itself, and a newer pg_dump can emit settings that an
# older server rejects on restore. Connection settings come from the standard libpq variables.

PG_ENV_VARS="PGHOST PGPORT PGUSER PGPASSWORD PGSSLMODE"

die() {
  echo "error: $*" >&2
  exit 1
}

require_connection_env() {
  [ -n "${PGHOST:-}" ] || die "set PGHOST (and PGUSER, PGPASSWORD, PGPORT as needed)"
  [ -n "${PGUSER:-}" ] || die "set PGUSER"
  # Inside the container localhost is the container itself, so point at the Docker host instead.
  case "$PGHOST" in
    localhost | 127.0.0.1 | ::1) export PGHOST=host.docker.internal ;;
  esac
}

# pg_run <image> <command...>: runs a client tool with PG_WORKDIR mounted at /backup. It runs as
# the calling user so the files it writes are ours, and with stdin closed so it can't swallow the
# input of a surrounding `while read` loop.
pg_run() {
  local image=$1
  shift
  local args var
  args="--rm --user $(id -u):$(id -g) --add-host=host.docker.internal:host-gateway"
  for var in $PG_ENV_VARS; do
    if [ -n "${!var:-}" ]; then args="$args -e $var"; fi
  done
  # HOME must be writable for psql's history and .pgpass lookups under an arbitrary uid.
  # shellcheck disable=SC2086
  docker run $args -e HOME=/tmp -v "$PG_WORKDIR:/backup" -w /backup "$image" "$@" </dev/null
}

# psql_value <image> <database> <sql>: prints a single unaligned result.
psql_value() {
  pg_run "$1" psql --no-psqlrc --quiet --tuples-only --no-align --dbname "$2" --command "$3"
}

# server_major: the connected server's major version (e.g. 17).
server_major() {
  local num
  num=$(psql_value postgres:alpine postgres "show server_version_num") ||
    die "could not connect to $PGUSER@$PGHOST:${PGPORT:-5432}"
  echo $((num / 10000))
}

client_image() {
  echo "postgres:$1-alpine"
}

# Exact row count of every table in a database, one "schema.table<TAB>count" line each, sorted.
# Used to check that a restore brought back everything the backup saw.
ROW_COUNTS_SQL="
select format('%s.%s', table_schema, table_name),
       (xpath('/row/c/text()',
              query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name),
                           false, true, '')))[1]::text::bigint
from information_schema.tables
where table_type = 'BASE TABLE'
  and table_schema not in ('pg_catalog', 'information_schema')
order by 1"

row_counts() {
  pg_run "$1" psql --no-psqlrc --quiet --tuples-only --no-align --field-separator "$(printf '\t')" \
    --dbname "$2" --command "$ROW_COUNTS_SQL"
}
