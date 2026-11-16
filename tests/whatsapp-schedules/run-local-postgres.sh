#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
BIN=${PG_BIN:-/usr/local/opt/postgresql@17/bin}
if [ ! -x "$BIN/initdb" ]; then BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1); fi
run_as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
DIR=$(mktemp -d /private/tmp/leoflow-whatsapp-schedules-XXXXXX 2>/dev/null || mktemp -d /tmp/leoflow-whatsapp-schedules-XXXXXX)
chmod 777 "$DIR"
stop() { run_as_pg "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap stop EXIT
run_as_pg "$BIN/initdb" -D "$DIR/data" -A trust -U fixture >/dev/null
run_as_pg "$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses='' -p 55479" -l "$DIR/log" -w start >/dev/null
PSQL=("$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$DIR" -p 55479 -U fixture -d postgres)
"${PSQL[@]}" -f "$ROOT/tests/whatsapp-schedules/fixture.sql"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261116141249_whatsapp_report_schedules.sql"
"${PSQL[@]}" -c "CREATE TABLE public.goals_functions_before AS SELECT oid,prosrc,proacl FROM pg_proc WHERE oid IN('private.whatsapp_schedule_json(private.whatsapp_report_schedules)'::regprocedure,'public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb)'::regprocedure,'public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure);"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261116142723_whatsapp_schedule_goals.sql"
"${PSQL[@]}" -f "$ROOT/tests/whatsapp-schedules/assertions.sql"
"${PSQL[@]}" -f "$ROOT/tests/whatsapp-schedules/goals-assertions.sql"
"${PSQL[@]}" -c "CREATE TABLE public.cometa_function_before AS SELECT prosrc,proacl FROM pg_proc WHERE oid='public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure;"
"${PSQL[@]}" -f "$ROOT/supabase/migrations/20261116145856_whatsapp_cometa_text_limit.sql"
"${PSQL[@]}" -f "$ROOT/tests/whatsapp-schedules/cometa-text-limits.sql"
"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261116145856_whatsapp_cometa_text_limit.sql"
"${PSQL[@]}" -c "DO \$\$ BEGIN IF EXISTS(SELECT 1 FROM public.cometa_function_before b,pg_proc p WHERE p.oid='public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure AND (p.prosrc IS DISTINCT FROM b.prosrc OR p.proacl IS DISTINCT FROM b.proacl)) THEN RAISE EXCEPTION 'COMETA limit rollback changed existing authorization'; END IF; END \$\$;"
# Coordinate the exact opposing-lock interleaving, without timing assumptions:
# the owner holds the schedule; release holds the parent and waits for owner.
"${PSQL[@]}" -f "$ROOT/tests/whatsapp-schedules/concurrent-pause-setup.sql"
"${PSQL[@]}" -f "$ROOT/tests/whatsapp-schedules/concurrent-pause-owner.sql" >"$DIR/pause-owner.log" 2>&1 &
PAUSE_PID=$!
OWNER_READY=false
for attempt in $(seq 1 100); do
  if [ "$("${PSQL[@]}" -Atc "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='whatsapp-crud-lock-test' AND state='active' AND query LIKE 'DO %pause_after_release%');")" = t ]; then OWNER_READY=true; break; fi
  sleep 0.05
done
if [ "$OWNER_READY" != true ]; then cat "$DIR/pause-owner.log"; printf '%s\n' 'Pause owner did not acquire the schedule' >&2; exit 1; fi
"${PSQL[@]}" -c "SET application_name='whatsapp-release-lock-test'; SET statement_timeout='12s'; SELECT public.whatsapp_report_run_v1('release',(SELECT id FROM public.fixture_state WHERE name='concurrent_parent'),'11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa');" >"$DIR/pause-release.log" 2>&1 &
RELEASE_PID=$!
if ! wait "$PAUSE_PID"; then cat "$DIR/pause-owner.log"; exit 1; fi
if ! wait "$RELEASE_PID"; then cat "$DIR/pause-release.log"; exit 1; fi
"${PSQL[@]}" -f "$ROOT/tests/whatsapp-schedules/concurrent-pause-assertions.sql"
# A separately held row lock must not stall or duplicate the concurrent claim.
"${PSQL[@]}" -c "UPDATE private.whatsapp_report_schedules SET next_run_at=now()-interval '1 minute' WHERE enabled;"
"${PSQL[@]}" -c "BEGIN; SELECT id FROM private.whatsapp_report_schedules WHERE enabled FOR UPDATE; SELECT pg_sleep(2); COMMIT;" >/dev/null &
LOCK_PID=$!
sleep 0.3
"${PSQL[@]}" -c "SET statement_timeout='1s'; DO \$\$ BEGIN IF jsonb_array_length(public.claim_whatsapp_report_runs_v1(gen_random_uuid()))<>0 THEN RAISE EXCEPTION 'locked agenda claimed'; END IF; END \$\$;"
wait "$LOCK_PID"
printf '%s\n' 'Concurrent SKIP LOCKED check passed'
if "${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261116141249_whatsapp_report_schedules.sql" >"$DIR/rollback.log" 2>&1; then
  printf '%s\n' 'Rollback should refuse delivery evidence' >&2; exit 1
fi
grep -Fq 'WHATSAPP_SCHEDULE_DATA_PRESENT' "$DIR/rollback.log"
"${PSQL[@]}" -c "CREATE TABLE public.goals_schedules_before AS SELECT id,to_jsonb(s) payload FROM private.whatsapp_report_schedules s; CREATE TABLE public.goals_runs_before AS SELECT id,to_jsonb(r) payload FROM private.whatsapp_report_runs r; UPDATE private.whatsapp_report_schedules SET config=config||'{\"includeGoals\":true}' WHERE id=(SELECT id FROM private.whatsapp_report_schedules LIMIT 1);"
if "${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261116142723_whatsapp_schedule_goals.sql" >"$DIR/goals-rollback.log" 2>&1; then
  printf '%s\n' 'Goals rollback should refuse accepted goals configuration' >&2; exit 1
fi
grep -Fq 'WHATSAPP_GOALS_DATA_PRESENT' "$DIR/goals-rollback.log"
"${PSQL[@]}" -c "UPDATE private.whatsapp_report_schedules s SET config=b.payload->'config' FROM public.goals_schedules_before b WHERE b.id=s.id;"
"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261116142723_whatsapp_schedule_goals.sql"
"${PSQL[@]}" -c "DO \$\$ BEGIN IF EXISTS(SELECT 1 FROM public.goals_schedules_before b FULL JOIN private.whatsapp_report_schedules s USING(id) WHERE b.payload IS DISTINCT FROM to_jsonb(s)) OR EXISTS(SELECT 1 FROM public.goals_runs_before b FULL JOIN private.whatsapp_report_runs r USING(id) WHERE b.payload IS DISTINCT FROM to_jsonb(r)) OR EXISTS(SELECT 1 FROM public.goals_functions_before b JOIN pg_proc p ON p.oid=b.oid WHERE b.prosrc IS DISTINCT FROM p.prosrc OR b.proacl IS DISTINCT FROM p.proacl) THEN RAISE EXCEPTION 'goals rollback changed existing ledger or baseline guards'; END IF; END \$\$;"
printf '%s\n' 'Goals rollback guard and existing ledger preservation passed'
"${PSQL[@]}" -c 'DELETE FROM private.whatsapp_report_runs; DELETE FROM private.whatsapp_report_schedules;'
"${PSQL[@]}" -f "$ROOT/supabase/rollbacks/20261116141249_whatsapp_report_schedules.sql"
printf '%s\n' 'Guarded empty-fixture rollback passed'
