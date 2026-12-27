#!/usr/bin/env bash
# Testa 20261203160000_ws_ownership_orphans_v1.sql (e a reversão) num Postgres
# temporário. Precisa de root (initdb/pg_ctl rodam como o usuário postgres e o
# pg_cron FALSO é copiado para a pasta de extensões e removido ao final).
#   SCALE=0.01 tests/ws-ownership-orphans/run.sh          # funcional (~1 min)
#   SCALE=1 SKIP_TESTS=1 tests/ws-ownership-orphans/run.sh # só carga em escala de produção
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
BIN=${PG_BIN:-/usr/lib/postgresql/16/bin}
PORT=${PORT:-55491}
SCALE=${SCALE:-0.01}
SHARE=$("$BIN/pg_config" --sharedir)/extension
DIR=$(mktemp -d /var/lib/postgresql/wsorph-test-XXXXXX)
chown postgres "$DIR"; chmod 755 "$DIR"
INSTALLED_FAKE=0
cleanup() {
  runuser -u postgres -- "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$DIR"
  if [ "$INSTALLED_FAKE" = 1 ]; then rm -f "$SHARE/pg_cron.control" "$SHARE/pg_cron--1.6.sql"; fi
}
trap cleanup EXIT
if [ ! -e "$SHARE/pg_cron.control" ]; then
  cp "$HERE/fake_pg_cron/pg_cron.control" "$HERE/fake_pg_cron/pg_cron--1.6.sql" "$SHARE/"; INSTALLED_FAKE=1
fi
runuser -u postgres -- "$BIN/initdb" -D "$DIR/data" -A trust -U postgres >/dev/null
runuser -u postgres -- "$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses='' -p $PORT -c fsync=off" -l "$DIR/log" -w start >/dev/null
export PGOPTIONS='-c client_min_messages=warning'
P=("$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$DIR" -p "$PORT" -U postgres -d postgres)
"${P[@]}" -f "$HERE/schema.sql"
"${P[@]}" -v "scale=$SCALE" -f "$HERE/load.sql" >/dev/null
MIG="$ROOT/supabase/migrations/20261203160000_ws_ownership_orphans_v1.sql"
ROLL="$ROOT/supabase/rollbacks/20261203160000_ws_ownership_orphans_v1.sql"
"${P[@]}" -1 -f "$MIG" >/dev/null
if [ "${SKIP_TESTS:-0}" = 1 ]; then echo "carga pronta em $DIR (SKIP_TESTS=1)"; exit 0; fi
"${P[@]}" -v "migration=$MIG" -v "rollback=$ROLL" -f "$HERE/test.sql" 2>&1 | grep -v '^$'
# Script de manutenção (REINDEX CONCURRENTLY, fora de transação): precisa rodar sem erro e sem deixar índice inválido.
"${P[@]}" -f "$ROOT/supabase/maintenance/ws_ownership_reindex_v1.sql" >/dev/null
INVALID=$("${P[@]}" -At -c "select count(*) from pg_index where indrelid = 'private.ws_ownership'::regclass and not indisvalid")
echo "reindex: índices inválidos depois = $INVALID"
[ "$INVALID" = 0 ]
