#!/usr/bin/env bash
# Alertas e acompanhamento em tempo real sobre o ledger WhatsApp já publicado
# (agendamentos + metas + limite COMETA), seguido do rollback guardado.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
BIN=${PG_BIN:-/usr/local/opt/postgresql@17/bin}
if [ ! -x "$BIN/initdb" ]; then BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1); fi
run_as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
DIR=$(mktemp -d /private/tmp/leoflow-whatsapp-realtime-XXXXXX 2>/dev/null || mktemp -d /tmp/leoflow-whatsapp-realtime-XXXXXX)
chmod 777 "$DIR"
stop() { run_as_pg "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap stop EXIT
run_as_pg "$BIN/initdb" -D "$DIR/data" -A trust -U fixture >/dev/null
run_as_pg "$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses='' -p 55481" -l "$DIR/log" -w start >/dev/null
PSQL=("$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$DIR" -p 55481 -U fixture -d postgres)
"${PSQL[@]}" -f "$ROOT/tests/whatsapp-schedules/fixture.sql"
for migration in 20261116141249_whatsapp_report_schedules 20261116142723_whatsapp_schedule_goals 20261116145856_whatsapp_cometa_text_limit; do
  "${PSQL[@]}" -f "$ROOT/supabase/migrations/$migration.sql"
done
"${PSQL[@]}" -c "CREATE TABLE public.realtime_before AS SELECT oid,prosrc,proacl FROM pg_proc WHERE oid IN('public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb)'::regprocedure,'private.whatsapp_next_run(jsonb,timestamptz)'::regprocedure,'public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure);"
"${PSQL[@]}" -f "$ROOT/tests/whatsapp-schedules/realtime-fixture.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261117140000_whatsapp_realtime_alerts_tracking.sql"
"${PSQL[@]}" -f "$ROOT/tests/whatsapp-schedules/realtime-assertions.sql"
if "${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261117140000_whatsapp_realtime_alerts_tracking.sql" >"$DIR/rollback.log" 2>&1; then
  printf '%s\n' 'Rollback should refuse active realtime schedules' >&2; exit 1
fi
grep -Fq 'WHATSAPP_REALTIME_SCHEDULES_EXIST' "$DIR/rollback.log"
"${PSQL[@]}" -c "UPDATE private.whatsapp_report_schedules SET deleted_at=now(),enabled=false WHERE config->>'reportType' IN('system_alerts','item_tracking');"
"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261117140000_whatsapp_realtime_alerts_tracking.sql"
"${PSQL[@]}" -c "DO \$\$ BEGIN IF EXISTS(SELECT 1 FROM public.realtime_before b JOIN pg_proc p ON p.oid=b.oid WHERE p.prosrc IS DISTINCT FROM b.prosrc OR p.proacl IS DISTINCT FROM b.proacl) THEN RAISE EXCEPTION 'realtime rollback changed baseline'; END IF; END \$\$;"
printf '%s\n' 'Realtime WhatsApp database checks and rollback passed'
