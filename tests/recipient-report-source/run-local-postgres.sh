#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
BIN=${PG_BIN:-/usr/local/opt/postgresql@17/bin}
if [ ! -x "$BIN/initdb" ]; then BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1); fi
run_as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
DIR=$(mktemp -d /private/tmp/leoflow-report-source-XXXXXX 2>/dev/null || mktemp -d /tmp/leoflow-report-source-XXXXXX)
chmod 777 "$DIR"
stop() { run_as_pg "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap stop EXIT
run_as_pg "$BIN/initdb" -D "$DIR/data" -A trust -U fixture >/dev/null
run_as_pg "$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses='' -p 55480" -l "$DIR/log" -w start >/dev/null
PSQL=("$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$DIR" -p 55480 -U fixture -d postgres)
"${PSQL[@]}" -f "$ROOT/tests/recipient-report-source/fixture.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261116140854_report_recipient_source_reader.sql"
"${PSQL[@]}" -f "$ROOT/tests/recipient-report-source/assertions.sql"
"${PSQL[@]}" -f "$ROOT/tests/recipient-report-source/manual-fixture.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261116142720_recipient_manual_absences.sql"
"${PSQL[@]}" -f "$ROOT/tests/recipient-report-source/manual-assertions.sql"
"${PSQL[@]}" -f "$ROOT/tests/recipient-report-source/cometa-fixture.sql"
"${PSQL[@]}" -f "$ROOT/tests/recipient-report-source/cometa-accounting-fixture.sql"
"${PSQL[@]}" -c 'SET ROLE cometa_reader_owner;' -f "$ROOT/supabase/migrations/20261116150157_recipient_cometa_progress.sql"
"${PSQL[@]}" -f "$ROOT/tests/recipient-report-source/cometa-assertions.sql"
"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261116150157_recipient_cometa_progress.sql"
"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261116142720_recipient_manual_absences.sql"
"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261116140854_report_recipient_source_reader.sql"
printf '%s\n' 'Additive reader rollback passed'
