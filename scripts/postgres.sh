#!/bin/sh
# Real local PostgreSQL 17 + pgvector, built from source once (about 2 minutes,
# needs Xcode command-line tools on macOS or build-essential on Linux).
# Installs to ~/.local/productlore-pg and runs on 127.0.0.1:54410 with data in
# ./.pgdata. Production should use managed Postgres or the docker-compose
# service instead; this is for running the app locally on the same database
# engine it uses in production.
#
#   sh scripts/postgres.sh start     # install if needed, start, create db + pgvector
#   sh scripts/postgres.sh stop
#   sh scripts/postgres.sh status
set -eu

PG_VERSION=17.6
PGVECTOR_VERSION=0.8.1
PREFIX="${PRODUCTLORE_PG_PREFIX:-$HOME/.local/productlore-pg}"
DATA="${PRODUCTLORE_PG_DATA:-$(pwd)/.pgdata}"
PORT="${PRODUCTLORE_PG_PORT:-54410}"
DB="${PRODUCTLORE_PG_DB:-productlore}"
BIN="$PREFIX/bin"

install() {
  [ -x "$BIN/postgres" ] && [ -f "$PREFIX/share/postgresql/extension/vector.control" ] && return 0
  echo "[postgres] building PostgreSQL $PG_VERSION + pgvector $PGVECTOR_VERSION into $PREFIX (one-time, ~2 min)"
  SRC=$(mktemp -d)
  trap 'rm -rf "$SRC"' EXIT
  curl -fsSL "https://ftp.postgresql.org/pub/source/v$PG_VERSION/postgresql-$PG_VERSION.tar.bz2" | tar xj -C "$SRC"
  curl -fsSL "https://github.com/pgvector/pgvector/archive/refs/tags/v$PGVECTOR_VERSION.tar.gz" | tar xz -C "$SRC"
  JOBS=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)
  (cd "$SRC/postgresql-$PG_VERSION" && ./configure --prefix="$PREFIX" --without-icu --without-readline --without-zlib >/dev/null && make -j"$JOBS" >/dev/null && make install >/dev/null)
  (cd "$SRC/pgvector-$PGVECTOR_VERSION" && make PG_CONFIG="$BIN/pg_config" >/dev/null && make PG_CONFIG="$BIN/pg_config" install >/dev/null)
  echo "[postgres] installed"
}

start() {
  install
  if [ ! -f "$DATA/PG_VERSION" ]; then
    "$BIN/initdb" -D "$DATA" -U postgres --auth=trust >/dev/null
    echo "[postgres] created data directory $DATA"
  fi
  if "$BIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1; then
    echo "[postgres] already running on 127.0.0.1:$PORT"
  else
    "$BIN/pg_ctl" -D "$DATA" -l "$DATA/server.log" -w -o "-p $PORT -c listen_addresses=127.0.0.1 -c max_connections=100 -c timezone=UTC" start >/dev/null
    echo "[postgres] started on 127.0.0.1:$PORT"
  fi
  "$BIN/psql" -h 127.0.0.1 -p "$PORT" -U postgres -tAc "select 1 from pg_database where datname = '$DB'" | grep -q 1 || "$BIN/createdb" -h 127.0.0.1 -p "$PORT" -U postgres "$DB"
  "$BIN/psql" -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" -qc 'create extension if not exists vector' >/dev/null
  echo "[postgres] DATABASE_URL=postgres://postgres@127.0.0.1:$PORT/$DB"
}

case "${1:-start}" in
  install) install ;;
  start) start ;;
  stop) "$BIN/pg_ctl" -D "$DATA" stop -m fast ;;
  status) "$BIN/pg_ctl" -D "$DATA" status ;;
  *) echo "usage: $0 start|stop|status|install" >&2; exit 2 ;;
esac
