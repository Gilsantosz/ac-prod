#!/usr/bin/env bash
# Valida get_shift_center_summary_v1 em um PostgreSQL local descartável, com as
# visões do setor reduzidas ao essencial. Nenhum banco remoto.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
AS=(); [ "$(id -u)" = 0 ] && AS=(runuser -u postgres --)
DIR=$(mktemp -d /tmp/leoflow-shift-center-XXXX); chmod 777 "$DIR"
stop() { "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap stop EXIT
"${AS[@]}" "$BIN/initdb" -D "$DIR/data" -A trust -U fixture >/dev/null
"${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses='' -p 55472" -l "$DIR/log" -w start >/dev/null
PSQL=("$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$DIR" -p 55472 -U fixture -d postgres)
{
  cat "$ROOT/tests/shift-center/fixture.sql"
  cat "$ROOT/supabase/migrations/20261109030000_shift_center_summary_v1.sql"
  cat "$ROOT/tests/shift-center/assertions.sql"
} | "${PSQL[@]}" -P pager=off
echo "--- rollback"
"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261109030000_shift_center_summary_v1.sql"
"${PSQL[@]}" -A -t -c "SELECT count(*) FROM pg_proc WHERE proname = 'get_shift_center_summary_v1'" | grep -qx 0 && echo "rollback ok"
